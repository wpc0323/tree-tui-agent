import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { resolveInside, SandboxError } from "../src/agent/sandbox"
import { readFileTool } from "../src/agent/tools/read"

const created: string[] = []

async function makeRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "tta-test-"))
  created.push(root)
  await fs.mkdir(path.join(root, "src"), { recursive: true })
  await fs.writeFile(path.join(root, "src", "a.txt"), "第一行\n第二行\n第三行\n", "utf8")
  await fs.writeFile(path.join(root, "src", "big.txt"), `${"x".repeat(80)}\n`.repeat(20), "utf8")
  await fs.writeFile(path.join(root, "bin.dat"), Buffer.from([1, 0, 2, 3]))
  return root
}

afterEach(async () => {
  for (const dir of created.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe("沙箱路径解析", () => {
  it("相对路径解析到工作目录内", async () => {
    const root = await makeRoot()
    const resolved = await resolveInside(root, "src/a.txt")
    expect(resolved).toBe(path.join(await fs.realpath(root), "src", "a.txt"))
  })

  it("拒绝 .. 向上逃逸", async () => {
    const root = await makeRoot()
    let error: unknown
    try {
      await resolveInside(root, "../外面.txt")
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(SandboxError)
  })

  it("拒绝指向工作目录外的绝对路径", async () => {
    const root = await makeRoot()
    const outside = path.resolve(root, "..", "别处.txt")
    let error: unknown
    try {
      await resolveInside(root, outside)
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(SandboxError)
  })

  it("接受工作目录内的绝对路径", async () => {
    const root = await makeRoot()
    const inside = path.join(root, "src", "a.txt")
    expect(await resolveInside(root, inside)).toContain("a.txt")
  })

  it("空路径被拒绝", async () => {
    const root = await makeRoot()
    let error: unknown
    try {
      await resolveInside(root, "   ")
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(SandboxError)
  })

  it("软链指向外部时被拒绝", async () => {
    const root = await makeRoot()
    const link = path.join(root, "escape")
    try {
      await fs.symlink(os.tmpdir(), link, "dir")
    } catch {
      // Windows 未开启开发者模式时无法建软链，跳过
      return
    }
    let error: unknown
    try {
      await resolveInside(root, "escape")
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(SandboxError)
  })
})

describe("read_file 工具", () => {
  it("返回带行号的内容与总行数", async () => {
    const root = await makeRoot()
    const output = await readFileTool.execute({ path: "src/a.txt" }, { root })

    expect(output).toContain("第 1-3 行，共 3 行")
    expect(output).toContain("    1| 第一行")
    expect(output).toContain("    3| 第三行")
  })

  it("支持 offset 与 limit 分段读取", async () => {
    const root = await makeRoot()
    const output = await readFileTool.execute(
      { path: "src/big.txt", offset: 5, limit: 3 },
      { root },
    )

    expect(output).toContain("第 5-7 行，共 20 行")
    expect(output).toContain("剩余 13 行")
    expect(output.split("\n").filter((line) => line.includes("|"))).toHaveLength(3)
  })

  it("拒绝读取二进制文件", async () => {
    const root = await makeRoot()
    let error: unknown
    try {
      await readFileTool.execute({ path: "bin.dat" }, { root })
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(Error)
    expect((error as Error).message).toContain("二进制")
  })

  it("目录不能当文件读", async () => {
    const root = await makeRoot()
    let error: unknown
    try {
      await readFileTool.execute({ path: "src" }, { root })
    } catch (cause) {
      error = cause
    }
    expect((error as Error).message).toContain("目录")
  })

  it("文件不存在时给出明确提示", async () => {
    const root = await makeRoot()
    let error: unknown
    try {
      await readFileTool.execute({ path: "src/没有.txt" }, { root })
    } catch (cause) {
      error = cause
    }
    expect((error as Error).message).toContain("不存在")
  })

  it("越界路径被沙箱拦下，错误信息指明工作目录", async () => {
    const root = await makeRoot()
    let error: unknown
    try {
      await readFileTool.execute({ path: "../../etc/passwd" }, { root })
    } catch (cause) {
      error = cause
    }
    expect(error).toBeInstanceOf(SandboxError)
    expect((error as Error).message).toContain("工作目录")
  })

  it("参数类型不对时报错而不是静默取值", async () => {
    const root = await makeRoot()
    let error: unknown
    try {
      await readFileTool.execute({ path: 42 }, { root })
    } catch (cause) {
      error = cause
    }
    expect((error as Error).message).toContain("必须是字符串")
  })
})
