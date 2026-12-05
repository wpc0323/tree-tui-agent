import { describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { resolveInside, SandboxError } from "../src/agent/sandbox"

const IS_WINDOWS = process.platform === "win32"

async function tempRoot(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), "tta-sandbox-"))
}

async function expectRejected(root: string, input: string): Promise<string> {
  let message = ""
  try {
    await resolveInside(root, input)
  } catch (error) {
    expect(error).toBeInstanceOf(SandboxError)
    message = error instanceof Error ? error.message : String(error)
  }
  expect(message).not.toBe("")
  return message
}

async function cleanup(root: string): Promise<void> {
  await fs.rm(root, { recursive: true, force: true })
}

describe("语法规避", () => {
  it("拒绝含空字节的路径", async () => {
    const root = await tempRoot()
    const message = await expectRejected(root, "src/a\0.txt")
    expect(message).toContain("空字节")
    await cleanup(root)
  })

  it("拒绝 UNC 网络路径", async () => {
    if (!IS_WINDOWS) return
    const root = await tempRoot()
    const message = await expectRejected(root, "\\\\server\\share\\x.txt")
    expect(message).toContain("UNC")
    await cleanup(root)
  })

  it("拒绝 \\\\?\\ 长路径前缀（会绕过规范化）", async () => {
    if (!IS_WINDOWS) return
    const root = await tempRoot()
    const message = await expectRejected(root, "\\\\?\\C:\\Windows\\win.ini")
    expect(message).toContain("绕过路径规范化")
    await cleanup(root)
  })

  it("拒绝 Windows 保留设备名", async () => {
    if (!IS_WINDOWS) return
    const root = await tempRoot()
    for (const name of ["CON", "NUL", "com1", "aux.txt"]) {
      const message = await expectRejected(root, name)
      expect(message).toContain("保留设备名")
    }
    await cleanup(root)
  })
})

describe("越界判定", () => {
  it("拒绝同级的兄弟目录（前缀相同但不是子目录）", async () => {
    const root = await tempRoot()
    const sibling = `${root}-sibling`
    const message = await expectRejected(root, `${sibling}/x.txt`)
    expect(message).toContain("越出工作目录")
    await cleanup(root)
  })

  it("允许用 .. 绕回工作目录内部", async () => {
    const root = await tempRoot()
    await fs.writeFile(path.join(root, "README.md"), "hi", "utf8")
    const resolved = await resolveInside(root, "src/../README.md")
    expect(path.basename(resolved)).toBe("README.md")
    await cleanup(root)
  })

  it("拒绝 Windows 盘符指向的外部绝对路径", async () => {
    if (!IS_WINDOWS) return
    const root = await tempRoot()
    const message = await expectRejected(root, "C:\\Windows\\win.ini")
    expect(message).toContain("越出工作目录")
    await cleanup(root)
  })

  it("大小写不同但仍是同一目录时放行", async () => {
    if (!IS_WINDOWS) return
    const root = await tempRoot()
    const shouting = path.join(root.toUpperCase(), "note.txt")
    const resolved = await resolveInside(root, shouting)
    expect(path.basename(resolved)).toBe("note.txt")
    await cleanup(root)
  })
})

describe("软链逃逸", () => {
  it("指向外部的目录软链被拒绝", async () => {
    const root = await tempRoot()
    const link = path.join(root, "escape-dir")
    try {
      await fs.symlink(os.tmpdir(), link, "dir")
    } catch {
      await cleanup(root)
      return
    }
    const message = await expectRejected(root, "escape-dir")
    expect(message).toContain("软链")
    await cleanup(root)
  })

  it("指向外部的文件软链被拒绝", async () => {
    const root = await tempRoot()
    const outsideFile = path.join(os.tmpdir(), `tta-outside-${Date.now()}.txt`)
    await fs.writeFile(outsideFile, "secret", "utf8")
    const link = path.join(root, "escape-file.txt")
    try {
      await fs.symlink(outsideFile, link, "file")
    } catch {
      await fs.rm(outsideFile, { force: true })
      await cleanup(root)
      return
    }
    const message = await expectRejected(root, "escape-file.txt")
    expect(message).toContain("软链")
    await fs.rm(outsideFile, { force: true })
    await cleanup(root)
  })

  it("工作目录本身是软链时，仍按真实路径判定", async () => {
    const realDir = await tempRoot()
    const linkRoot = `${realDir}-link`
    try {
      await fs.symlink(realDir, linkRoot, "dir")
    } catch {
      await cleanup(realDir)
      return
    }
    const resolved = await resolveInside(linkRoot, "inside.txt")
    expect(resolved.toLowerCase()).toContain(path.basename(realDir).toLowerCase())
    await fs.rm(linkRoot, { force: true })
    await cleanup(realDir)
  })
})
