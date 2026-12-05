import { describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"

const SRC = path.join(process.cwd(), "src")

async function listFiles(dir: string): Promise<string[]> {
  const entries = await fs.readdir(dir, { withFileTypes: true })
  const files: string[] = []
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) files.push(...(await listFiles(full)))
    else if (/\.tsx?$/.test(entry.name)) files.push(full)
  }
  return files
}

async function readAll(dir: string): Promise<{ file: string; text: string }[]> {
  const files = await listFiles(dir)
  return Promise.all(
    files.map(async (file) => ({
      file: path.relative(SRC, file),
      text: await fs.readFile(file, "utf8"),
    })),
  )
}

/**
 * 这些断言把 AGENTS.md 里的分层规则变成可执行检查。
 * 规则写在文档里会被忘掉，写成测试才会在 CI 上拦住。
 */
describe("架构约束", () => {
  it("core 与 snapshot 不得引入渲染库", async () => {
    const offenders: string[] = []
    for (const dir of ["core", "snapshot"]) {
      const existing = await fs.stat(path.join(SRC, dir)).catch(() => null)
      if (!existing) continue
      for (const { file, text } of await readAll(path.join(SRC, dir))) {
        if (/from\s+["'](@opentui\/|react["'])/.test(text)) offenders.push(file)
      }
    }
    expect(offenders).toEqual([])
  })

  it("凡是要访问文件系统的工具，都必须经 sandbox 解析路径", async () => {
    const toolsDir = path.join(SRC, "agent", "tools")
    const files = await listFiles(toolsDir)
    const fileHandlers: string[] = []

    for (const file of files) {
      const text = await fs.readFile(file, "utf8")
      if (!/from\s+["']node:(fs|fs\/promises)/.test(text)) continue
      fileHandlers.push(path.relative(SRC, file))
      expect({
        file: path.relative(SRC, file),
        usesSandbox: text.includes("resolveInside"),
      }).toEqual({
        file: path.relative(SRC, file),
        usesSandbox: true,
      })
    }

    // 至少要有一个真实工具被检查到，否则这条测试会永远空跑
    expect(fileHandlers.length).toBeGreaterThan(0)
  })

  it("ui 层不得直接读文件或执行命令", async () => {
    const offenders: string[] = []
    for (const { file, text } of await readAll(path.join(SRC, "ui"))) {
      if (/from\s+["']node:(fs|child_process)/.test(text)) offenders.push(file)
    }
    expect(offenders).toEqual([])
  })
})
