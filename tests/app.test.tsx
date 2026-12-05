import { describe, expect, it } from "bun:test"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { createRiskEvaluator, type RiskEvaluator } from "../src/agent/danger"
import { runCommandTool } from "../src/agent/tools/shell"
import { type Tool, ToolRegistry } from "../src/agent/tools/types"
import { App, type SendFn } from "../src/app"
import { Session } from "../src/core/session"
import type { ChatMessage } from "../src/core/types"

type Setup = Awaited<ReturnType<typeof testRender>>

const SIZE = { width: 90, height: 24 }

function fakeSend(reply = "收到，这是回复"): { send: SendFn; received: ChatMessage[][] } {
  const received: ChatMessage[][] = []
  const send: SendFn = async (messages) => {
    received.push(messages)
    return { message: { role: "assistant", content: reply } }
  }
  return { send, received }
}

async function mount(
  send: SendFn,
  session: Session = new Session(),
  tools: ToolRegistry = new ToolRegistry([]),
  risk?: RiskEvaluator,
): Promise<Setup> {
  const setup = await testRender(
    <App
      session={session}
      systemPrompt="你是助手"
      send={send}
      tools={tools}
      workspaceRoot={process.cwd()}
      risk={risk}
    />,
    SIZE,
  )
  await setup.renderOnce()
  return setup
}

/**
 * 在 act 内完成一次「输入 + 回车 + 等模型返回」。
 * testRender 会开启 IS_REACT_ACT_ENVIRONMENT，act 之外的状态更新会被 React 丢弃，
 * 表现为「模型已返回、界面不刷新」。
 */
async function say(setup: Setup, text: string): Promise<void> {
  await act(async () => {
    await setup.mockInput.typeText(text)
    await setup.flush()
    setup.mockInput.pressEnter()
    await new Promise((resolve) => setTimeout(resolve, 5))
  })
  await setup.flush()
}

describe("App 三栏布局", () => {
  it("首次渲染出现三个栏位标题与操作提示", async () => {
    const { send } = fakeSend()
    const setup = await mount(send)
    const frame = setup.captureCharFrame()

    expect(frame).toContain("会话树")
    expect(frame).toContain("对话")
    expect(frame).toContain("输入")
    expect(frame).toContain("Enter 发送")
    await setup.dispose()
  })

  it("空会话时对话区给出引导文字", async () => {
    const { send } = fakeSend()
    const setup = await mount(send)
    expect(setup.captureCharFrame()).toContain("输入一句话开始")
    await setup.dispose()
  })
})

describe("多轮对话", () => {
  it("输入并按回车后，消息进入会话树并显示在对话区", async () => {
    const session = new Session()
    const { send, received } = fakeSend()
    const setup = await mount(send, session)

    await say(setup, "你好")

    expect(received).toHaveLength(1)
    expect(received[0]?.map((m) => m.content)).toEqual(["你是助手", "你好"])
    expect(session.size).toBe(2)

    const frame = setup.captureCharFrame()
    expect(frame).toContain("你好")
    expect(frame).toContain("收到，这是回复")
    expect(frame).toContain("你")
    expect(frame).toContain("助手")
    await setup.dispose()
  })

  it("第二轮请求带上前一轮的完整上下文", async () => {
    const session = new Session()
    const { send, received } = fakeSend("第一轮回")
    const setup = await mount(send, session)

    await say(setup, "第一问")
    await say(setup, "第二问")

    expect(session.size).toBe(4)
    expect(received[1]?.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"])
    expect(received[1]?.map((m) => m.content)).toEqual(["你是助手", "第一问", "第一轮回", "第二问"])
    await setup.dispose()
  })

  it("从旧节点续写时，发出去的上下文不含另一分支的内容", async () => {
    const session = new Session()
    session.append({ role: "user", content: "根问题" })
    const a1 = session.append({ role: "assistant", content: "方案A" })
    session.append({ role: "user", content: "A的后续" })
    session.append({ role: "assistant", content: "A的答案" })
    session.setLeaf(a1.id)

    const { send, received } = fakeSend("方案B的回答")
    const setup = await mount(send, session)
    await say(setup, "改成方案B")

    const sent = received[0]?.map((m) => m.content) ?? []
    expect(sent).toEqual(["你是助手", "根问题", "方案A", "改成方案B"])
    expect(sent).not.toContain("A的后续")
    expect(sent).not.toContain("A的答案")

    expect(setup.captureCharFrame()).toContain("方案B的回答")
    await setup.dispose()
  })

  it("模型报错时展示错误，且不把占位消息写进历史", async () => {
    const session = new Session()
    const send: SendFn = async () => {
      throw new Error("鉴权失败（HTTP 401）")
    }
    const setup = await mount(send, session)

    await say(setup, "你好")

    expect(session.size).toBe(1)
    expect(setup.captureCharFrame()).toContain("鉴权失败（HTTP 401）")
    await setup.dispose()
  })

  it("空白输入不会触发请求", async () => {
    const session = new Session()
    const { send, received } = fakeSend()
    const setup = await mount(send, session)

    await act(async () => {
      setup.mockInput.pressEnter()
    })
    await setup.flush()

    expect(received).toHaveLength(0)
    expect(session.size).toBe(0)
    await setup.dispose()
  })
})

describe("会话树栏", () => {
  it("两个分支并列呈现，当前分支被标记", async () => {
    const session = new Session()
    const q = session.append({ role: "user", content: "同一个起点" })
    session.append({ role: "assistant", content: "应答" })
    const branchA = session.append({ role: "user", content: "走方案 A" })
    session.append({ role: "assistant", content: "A 做完了" })
    session.appendTo(q.id, { role: "user", content: "走方案 B" })
    session.setLeaf(branchA.id)

    const { send } = fakeSend()
    const setup = await mount(send, session)
    const frame = setup.captureCharFrame()

    // 树只列我的消息：两条分支各占一行，用 ├─ / └─ 并列
    expect(frame).toContain("├─")
    expect(frame).toContain("└─")
    expect(frame).toContain("●")
    // 分支 B 的正文不在树里（树只显示结构），也不在当前路径上
    expect(frame).not.toContain("走方案 B")
    await setup.dispose()
  })
})

describe("工具调用可视化", () => {
  it("工具名、参数与结果都出现在对话区", async () => {
    const session = new Session()
    const echo = {
      name: "echo",
      description: "回显",
      parameters: { type: "object", properties: { text: { type: "string" } } },
      async execute(args: Record<string, unknown>) {
        return `echo: ${String(args.text ?? "")}`
      },
    }
    const tools = new ToolRegistry([echo])

    let call = 0
    const send: SendFn = async () => {
      call += 1
      if (call === 1) {
        return {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "c1",
                type: "function",
                function: { name: "echo", arguments: '{"text":"内容"}' },
              },
            ],
          },
        }
      }
      return { message: { role: "assistant", content: "读完了" } }
    }

    const setup = await mount(send, session, tools)
    await say(setup, "帮我看看")

    const frame = setup.captureCharFrame()
    expect(frame).toContain("调用工具：echo")
    expect(frame).toContain("内容")
    expect(frame).toContain("echo: 内容")
    expect(frame).toContain("读完了")
    expect(session.size).toBe(4)
    await setup.dispose()
  })
})

describe("执行前确认", () => {
  const needsApproval: Tool = {
    name: "needs_approval",
    description: "需要用户确认",
    parameters: { type: "object", properties: {} },
    async execute(_args, context) {
      const approved = await context.approve?.({
        kind: "command",
        title: "执行命令：echo hi",
        detail: "工作目录：.",
      })
      return approved ? "已执行" : "已拒绝"
    },
  }

  function twoRoundSend(): SendFn {
    let round = 0
    return async () => {
      round += 1
      if (round === 1) {
        return {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: "c1", type: "function", function: { name: "needs_approval", arguments: "{}" } },
            ],
          },
        }
      }
      return { message: { role: "assistant", content: "结束" } }
    }
  }

  async function submitAndWait(setup: Setup, text: string): Promise<void> {
    await act(async () => {
      await setup.mockInput.typeText(text)
      await setup.flush()
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    await setup.flush()
  }

  it("确认框显示待执行命令与按键提示", async () => {
    const setup = await mount(twoRoundSend(), new Session(), new ToolRegistry([needsApproval]))
    await submitAndWait(setup, "帮我跑一下")

    const frame = setup.captureCharFrame()
    expect(frame).toContain("需要确认")
    expect(frame).toContain("执行命令：echo hi")
    expect(frame).toContain("按 y 允许")
    await setup.dispose()
  })

  it("按 n 拒绝，工具回填拒绝文本", async () => {
    const session = new Session()
    const setup = await mount(twoRoundSend(), session, new ToolRegistry([needsApproval]))
    await submitAndWait(setup, "帮我跑一下")

    await act(async () => {
      setup.mockInput.pressKey("n")
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("已拒绝")
    expect(session.buildContext().some((m) => m.content === "已拒绝")).toBe(true)
    await setup.dispose()
  })

  it("按 y 允许，工具继续执行", async () => {
    const session = new Session()
    const setup = await mount(twoRoundSend(), session, new ToolRegistry([needsApproval]))
    await submitAndWait(setup, "帮我跑一下")

    await act(async () => {
      setup.mockInput.pressKey("y")
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    await setup.flush()

    expect(session.buildContext().some((m) => m.content === "已执行")).toBe(true)
    expect(setup.captureCharFrame()).toContain("结束")
    await setup.dispose()
  })
})

describe("写文件确认框的 diff", () => {
  const writeTool: Tool = {
    name: "write_file",
    description: "写文件",
    parameters: { type: "object", properties: {} },
    async execute(_args, context) {
      const ok = await context.approve?.({
        kind: "file-write",
        title: "覆盖 demo.txt",
        detail: "+1 / -1 行",
        preview: "--- a/demo.txt\n+++ b/demo.txt\n@@ -1,1 +1,1 @@\n-旧内容\n+新内容\n",
      })
      return ok ? "已覆盖 demo.txt" : "已拒绝写入"
    },
  }

  it("diff 预览出现在确认框里，按 n 后回填拒绝文本", async () => {
    const session = new Session()
    let round = 0
    const send: SendFn = async () => {
      round += 1
      if (round === 1) {
        return {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: "c1", type: "function", function: { name: "write_file", arguments: "{}" } },
            ],
          },
        }
      }
      return { message: { role: "assistant", content: "好的" } }
    }

    const setup = await mount(send, session, new ToolRegistry([writeTool]))
    await act(async () => {
      await setup.mockInput.typeText("改一下")
      await setup.flush()
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("覆盖 demo.txt")
    expect(frame).toContain("新内容")
    expect(frame).toContain("旧内容")

    await act(async () => {
      setup.mockInput.pressKey("n")
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    await setup.flush()

    expect(session.buildContext().some((m) => m.content === "已拒绝写入")).toBe(true)
    await setup.dispose()
  })
})

describe("危险操作的确认框", () => {
  const dangerousTool: Tool = {
    name: "danger_tool",
    description: "危险工具",
    parameters: { type: "object", properties: {} },
    async execute(_args, context) {
      const approved = await context.approve?.({
        kind: "command",
        title: "执行命令：rm -rf build",
        detail: "工作目录：.",
        risk: {
          level: "danger",
          findings: [{ id: "rm-recursive", level: "danger", reason: "递归删除文件" }],
          summary: "递归删除文件",
        },
      })
      return approved ? "已执行" : "已拒绝"
    },
  }

  it("标题变为「危险操作」并显示风险原因，普通确认则不显示", async () => {
    const session = new Session()
    let round = 0
    const send: SendFn = async () => {
      round += 1
      if (round === 1) {
        return {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              { id: "c1", type: "function", function: { name: "danger_tool", arguments: "{}" } },
            ],
          },
        }
      }
      return { message: { role: "assistant", content: "好" } }
    }

    const setup = await mount(send, session, new ToolRegistry([dangerousTool]))
    await act(async () => {
      await setup.mockInput.typeText("清理一下")
      await setup.flush()
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 5))
    })
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("危险操作")
    expect(frame).toContain("递归删除文件")
    expect(frame).toContain("rm -rf build")
    await setup.dispose()
  })
})

describe("风险提示开关与真实工具", () => {
  function commandSend(): SendFn {
    let round = 0
    return async () => {
      round += 1
      if (round === 1) {
        return {
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: "c1",
                type: "function",
                function: { name: "run_command", arguments: '{"command":"rm -rf build"}' },
              },
            ],
          },
        }
      }
      return { message: { role: "assistant", content: "好" } }
    }
  }

  async function runUntilConfirm(setup: Setup): Promise<string> {
    await act(async () => {
      await setup.mockInput.typeText("清理")
      await setup.flush()
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    await setup.flush()
    return setup.captureCharFrame()
  }

  it("默认规则下，rm -rf 的确认框标为危险并给出原因", async () => {
    const setup = await mount(commandSend(), new Session(), new ToolRegistry([runCommandTool]))
    const frame = await runUntilConfirm(setup)

    expect(frame).toContain("危险操作")
    expect(frame).toContain("递归删除文件")
    await setup.dispose()
  })

  it("关闭风险提示后确认框回到普通样式，但确认依然存在", async () => {
    const session = new Session()
    const setup = await mount(
      commandSend(),
      session,
      new ToolRegistry([runCommandTool]),
      createRiskEvaluator({ enabled: false }),
    )
    const frame = await runUntilConfirm(setup)

    expect(frame).toContain("需要确认")
    expect(frame).not.toContain("危险操作")
    // 关键：关掉提示不等于关掉确认
    expect(frame).toContain("按 y 允许")

    await act(async () => {
      setup.mockInput.pressKey("n")
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    await setup.flush()

    expect(session.buildContext().some((m) => m.content?.includes("拒绝"))).toBe(true)
    await setup.dispose()
  })
})

describe("压缩节点在界面上的呈现", () => {
  it("摘要出现在对话区，压缩前的消息不再显示", async () => {
    const session = new Session()
    session.append({ role: "user", content: "很早的问题" })
    session.append({ role: "assistant", content: "很早的回答" })
    session.appendCompaction("用户问了一个很早的问题，已经答完。")
    session.append({ role: "user", content: "新的问题" })

    const setup = await mount(fakeSend().send, session)
    const frame = setup.captureCharFrame()

    expect(frame).toContain("摘要")
    expect(frame).toContain("已经答完")
    expect(frame).toContain("新的问题")
    // 压缩前的回答仍在树上（历史没被删），但树只显示结构、对话区只剩摘要——所以一次都不该出现
    expect(frame).not.toContain("很早的回答")
    await setup.dispose()
  })
})

describe("用量统计", () => {
  it("模型返回 usage 后，底部显示累计 token 与缓存命中率", async () => {
    const session = new Session()
    const send: SendFn = async () => ({
      message: { role: "assistant", content: "好" },
      usage: {
        promptTokens: 1000,
        completionTokens: 200,
        totalTokens: 1200,
        cacheHitTokens: 700,
        cacheMissTokens: 300,
      },
    })

    const setup = await mount(send, session)
    await act(async () => {
      await setup.mockInput.typeText("你好")
      await setup.flush()
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()

    const frame = setup.captureCharFrame()
    expect(frame).toContain("↑1200")
    expect(frame).toContain("缓存 70%")
    await setup.dispose()
  })
})
