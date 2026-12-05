import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { runCommandTool } from "../src/agent/tools/shell"
import type { ConfirmRequest, ToolContext } from "../src/agent/tools/types"

const created: string[] = []

async function makeRoot(): Promise<string> {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "tta-shell-"))
  created.push(root)
  return root
}

afterEach(async () => {
  for (const dir of created.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

/** 记录确认请求，并按给定结果回应 */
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

describe("执行前确认", () => {
  it("用户拒绝时命令不会运行", async () => {
    const root = await makeRoot()
    const { approve, requests } = approver(false)

    const output = await runCommandTool.execute({ command: "echo 不该出现" }, { root, approve })

    expect(output).toContain("拒绝")
    expect(output).not.toContain("不该出现")
    expect(requests).toHaveLength(1)
    // 确认框里要能看清命令本身与工作目录
    expect(requests[0]?.title).toContain("echo 不该出现")
    expect(requests[0]?.detail).toContain("工作目录")
  })

  it("没有确认通道时默认拒绝，而不是放行", async () => {
    const root = await makeRoot()
    const output = await runCommandTool.execute({ command: "echo 危险" }, { root })
    expect(output).toContain("拒绝")
  })
})

describe("命令执行", () => {
  it("执行成功时返回退出码与标准输出", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)
    const output = await runCommandTool.execute({ command: "echo hello-tta" }, { root, approve })

    expect(output).toContain("退出码：0")
    expect(output).toContain("hello-tta")
  })

  it("在沙箱内的工作目录下执行", async () => {
    const root = await makeRoot()
    await fs.mkdir(path.join(root, "sub"))
    const { approve } = approver(true)

    const command = process.platform === "win32" ? "cd" : "pwd"
    const output = await runCommandTool.execute({ command, cwd: "sub" }, { root, approve })

    expect(output).toContain("sub")
  })

  it("cwd 越界时直接拒绝，不执行命令", async () => {
    const root = await makeRoot()
    const { approve, requests } = approver(true)
    let message = ""
    try {
      await runCommandTool.execute({ command: "echo x", cwd: ".." }, { root, approve })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("越出工作目录")
    expect(requests).toHaveLength(0)
  })

  it("退出码非 0 时如实返回", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)
    const output = await runCommandTool.execute({ command: "exit 3" }, { root, approve })
    expect(output).toContain("退出码：3")
  })

  it("超时会被终止并说明原因", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)
    const command = process.platform === "win32" ? "ping -n 30 127.0.0.1" : "sleep 5"

    const started = Date.now()
    const output = await runCommandTool.execute({ command, timeoutMs: 300 }, { root, approve })
    const elapsed = Date.now() - started

    expect(output).toContain("超时")
    expect(elapsed).toBeLessThan(4000)
  })

  it("输出过多时截断并终止，不会把内存吃满", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)
    const command = process.platform === "win32" ? "dir /s C:\\Windows\\System32" : "yes 1"

    const output = await runCommandTool.execute({ command, timeoutMs: 5000 }, { root, approve })
    expect(output).toContain("截断")
  })

  it("空命令被拒绝", async () => {
    const root = await makeRoot()
    const { approve } = approver(true)
    let message = ""
    try {
      await runCommandTool.execute({ command: "   " }, { root, approve })
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).toContain("非空字符串")
  })
})

describe("确认请求带上风险评级", () => {
  it("递归删除被判为危险，并在确认请求里注明原因", async () => {
    const root = await makeRoot()
    const { approve, requests } = approver(false)
    await runCommandTool.execute({ command: "rm -rf build" }, { root, approve })

    expect(requests[0]?.risk?.level).toBe("danger")
    expect(requests[0]?.risk?.summary).toContain("递归删除")
  })

  it("日常命令不被打上风险标记", async () => {
    const root = await makeRoot()
    const { approve, requests } = approver(false)
    await runCommandTool.execute({ command: "git status" }, { root, approve })

    expect(requests[0]?.risk?.level).toBe("safe")
    expect(requests[0]?.risk?.findings).toEqual([])
  })
})
