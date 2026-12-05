import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import type { ConfirmRequest, ToolContext } from "../src/agent/tools/types"
import { writeFileTool } from "../src/agent/tools/write"

const created: string[] = []

async function makeRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "tta-write-"))
  created.push(root)
  return root
}

afterEach(async () => {
  for (const dir of created.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

function approver(result: boolean): {
  approve: ToolContext["approve"]
  requests: ConfirmRequest[]
} {
  const requests: ConfirmRequest[] = []
  const approve = async (request: ConfirmRequest) => {
    requests.push(request)
    return result
  }
  return { approve, requests }
}

describe("新建文件", () => {
  it("确认后写入并报告行数", async () => {
    const root = await makeRoot()
    const { approve, requests } = approver(true)

    const output = await writeFileTool.execute(
      { path: "note.txt", content: "第一行\n第二行\n" },
      { root, approve },
    )

    expect(await fs.readFile(path.join(root, "note.txt"), "utf8")).toBe("第一行\n第二行\n")
    expect(output).toContain("已新建")
    expect(output).toContain("2 行")
    expect(requests[0]?.title).toContain("新建 note.txt")
    expect(requests[0]?.preview).toContain("+第一行")
  })

  it("父目录不存在时自动创建", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)
    await writeFileTool.execute({ path: "a/b/c.txt", content: "x" }, { root, approve })
    expect(await fs.readFile(path.join(root, "a", "b", "c.txt"), "utf8")).toBe("x")
  })
})

describe("覆盖文件", () => {
  it("确认后整体覆盖，并在确认请求里给出 diff", async () => {
    const root = await makeRoot()
    await fs.writeFile(path.join(root, "note.txt"), "旧内容\n", "utf8")
    const { approve, requests } = approver(true)

    const output = await writeFileTool.execute(
      { path: "note.txt", content: "新内容\n" },
      { root, approve },
    )

    expect(await fs.readFile(path.join(root, "note.txt"), "utf8")).toBe("新内容\n")
    expect(output).toContain("已覆盖")
    expect(requests[0]?.title).toContain("覆盖 note.txt")
    expect(requests[0]?.detail).toContain("+1 / -1")
    expect(requests[0]?.preview).toContain("-旧内容")
    expect(requests[0]?.preview).toContain("+新内容")
  })

  it("用户拒绝时文件保持原样", async () => {
    const root = await makeRoot()
    const target = path.join(root, "note.txt")
    await fs.writeFile(target, "原内容\n", "utf8")
    const { approve } = approver(false)

    const output = await writeFileTool.execute(
      { path: "note.txt", content: "篡改" },
      { root, approve },
    )

    expect(await fs.readFile(target, "utf8")).toBe("原内容\n")
    expect(output).toContain("拒绝")
  })

  it("没有确认通道时默认拒绝，文件不被改动", async () => {
    const root = await makeRoot()
    const target = path.join(root, "note.txt")
    await fs.writeFile(target, "原内容\n", "utf8")

    const output = await writeFileTool.execute({ path: "note.txt", content: "篡改" }, { root })

    expect(await fs.readFile(target, "utf8")).toBe("原内容\n")
    expect(output).toContain("拒绝")
  })
})

describe("拒绝写入的情形", () => {
  it("内容没变化时不写、也不打扰用户确认", async () => {
    const root = await makeRoot()
    await fs.writeFile(path.join(root, "note.txt"), "一样\n", "utf8")
    const { approve, requests } = approver(true)

    const output = await writeFileTool.execute(
      { path: "note.txt", content: "一样\n" },
      { root, approve },
    )

    expect(output).toContain("没有变化")
    expect(requests).toHaveLength(0)
  })

  it("拒绝覆盖二进制文件", async () => {
    const root = await makeRoot()
    await fs.writeFile(path.join(root, "bin.dat"), Buffer.from([0, 1, 2]))
    const { approve } = approver(true)

    let message = ""
    try {
      await writeFileTool.execute({ path: "bin.dat", content: "文本" }, { root, approve })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("二进制")
  })

  it("目录不能被写入", async () => {
    const root = await makeRoot()
    await fs.mkdir(path.join(root, "dir"))
    const { approve } = approver(true)

    let message = ""
    try {
      await writeFileTool.execute({ path: "dir", content: "x" }, { root, approve })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("目录")
  })

  it("越界路径被沙箱拦下，且不触发确认", async () => {
    const root = await makeRoot()
    const { approve, requests } = approver(true)

    let message = ""
    try {
      await writeFileTool.execute({ path: "../外面.txt", content: "x" }, { root, approve })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("越出工作目录")
    expect(requests).toHaveLength(0)
  })

  it("内容过大时拒绝写入", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)

    let message = ""
    try {
      await writeFileTool.execute(
        { path: "big.txt", content: "x".repeat(300 * 1024) },
        { root, approve },
      )
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("内容过大")
  })

  it("参数类型不对时报错", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)

    let message = ""
    try {
      await writeFileTool.execute({ path: "a.txt", content: 123 }, { root, approve })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("必须是字符串")
  })
})

describe("写入的风险评级", () => {
  it("写 .git 内部文件被判为危险", async () => {
    const root = await makeRoot()
    const { approve, requests } = approver(true)
    await fs.mkdir(path.join(root, ".git"), { recursive: true })

    await writeFileTool.execute({ path: ".git/config", content: "x" }, { root, approve })
    expect(requests[0]?.risk?.level).toBe("danger")
    expect(requests[0]?.risk?.summary).toContain("版本库")
  })

  it("覆盖 .env 是警告，普通源码文件是安全", async () => {
    const root = await makeRoot()
    await fs.writeFile(path.join(root, ".env"), "A=1\n", "utf8")
    const { approve, requests } = approver(true)

    await writeFileTool.execute({ path: ".env", content: "A=2\n" }, { root, approve })
    expect(requests[0]?.risk?.level).toBe("warn")

    await writeFileTool.execute({ path: "src/a.ts", content: "x" }, { root, approve })
    expect(requests[1]?.risk?.level).toBe("safe")
  })
})
