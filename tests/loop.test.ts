import { describe, expect, it } from "bun:test"
import { runTurn, ToolLoopError, type TurnSend } from "../src/agent/loop"
import { type Tool, ToolRegistry } from "../src/agent/tools/types"
import { Session } from "../src/core/session"
import type { AssistantMessage, ChatMessage, ToolCall } from "../src/core/types"

const root = process.cwd()
const context = { root }

function toolCall(id: string, name: string, args = "{}"): ToolCall {
  return { id, type: "function", function: { name, arguments: args } }
}

function assistant(content: string | null, calls?: ToolCall[]): AssistantMessage {
  return calls ? { role: "assistant", content, tool_calls: calls } : { role: "assistant", content }
}

/** 按顺序返回预设回复的假模型，同时记录每次收到的上下文 */
function scriptedSend(replies: AssistantMessage[]): { send: TurnSend; seen: ChatMessage[][] } {
  const seen: ChatMessage[][] = []
  let index = 0
  const send: TurnSend = async (messages) => {
    seen.push(messages)
    const reply = replies[index]
    index += 1
    if (!reply) throw new Error("假模型被调用的次数超出脚本")
    return { message: reply }
  }
  return { send, seen }
}

function echoTool(onRun?: (args: Record<string, unknown>) => void): Tool {
  return {
    name: "echo",
    description: "回显参数",
    parameters: { type: "object", properties: { text: { type: "string" } } },
    async execute(args) {
      onRun?.(args)
      return `echo: ${String(args.text ?? "")}`
    },
  }
}

describe("Agent Loop", () => {
  it("模型不请求工具时，一轮就结束", async () => {
    const session = new Session()
    session.append({ role: "user", content: "你好" })
    const { send, seen } = scriptedSend([assistant("你好呀")])

    await runTurn({ session, send, tools: new ToolRegistry([]), context, systemPrompt: "sys" })

    expect(seen).toHaveLength(1)
    expect(session.size).toBe(2)
    expect(session.buildContext().map((m) => m.content)).toEqual(["你好", "你好呀"])
  })

  it("请求工具时执行并回填，再调用一次模型", async () => {
    const session = new Session()
    session.append({ role: "user", content: "看下文件" })
    const calls: Record<string, unknown>[] = []
    const tools = new ToolRegistry([echoTool((args) => calls.push(args))])

    const { send, seen } = scriptedSend([
      assistant(null, [toolCall("c1", "echo", '{"text":"内容"}')]),
      assistant("看完啦"),
    ])

    await runTurn({ session, send, tools, context, systemPrompt: "sys" })

    expect(calls).toEqual([{ text: "内容" }])
    expect(seen).toHaveLength(2)
    expect(seen[1]?.map((m) => m.role)).toEqual(["system", "user", "assistant", "tool"])
    expect(seen[1]?.[3]?.content).toBe("echo: 内容")
    expect(session.buildContext().at(-1)?.content).toBe("看完啦")
  })

  it("同一轮多个工具调用都会执行", async () => {
    const session = new Session()
    session.append({ role: "user", content: "并行" })
    const tools = new ToolRegistry([echoTool()])
    const { send, seen } = scriptedSend([
      assistant(null, [
        toolCall("c1", "echo", '{"text":"a"}'),
        toolCall("c2", "echo", '{"text":"b"}'),
      ]),
      assistant("都做完了"),
    ])

    await runTurn({ session, send, tools, context })

    const toolMessages = seen[1]?.filter((m) => m.role === "tool") ?? []
    expect(toolMessages.map((m) => m.content)).toEqual(["echo: a", "echo: b"])
  })

  it("未知工具转成错误文本回填，不中断循环", async () => {
    const session = new Session()
    session.append({ role: "user", content: "用个不存在的工具" })
    const { send, seen } = scriptedSend([
      assistant(null, [toolCall("c1", "nope")]),
      assistant("那我换个办法"),
    ])

    await runTurn({ session, send, tools: new ToolRegistry([]), context })

    const toolMessage = seen[1]?.find((m) => m.role === "tool")
    expect(toolMessage?.content).toContain("没有名为 nope 的工具")
    expect(session.buildContext().at(-1)?.content).toBe("那我换个办法")
  })

  it("工具抛异常时回填错误文本，不抛出", async () => {
    const session = new Session()
    session.append({ role: "user", content: "读一个越界路径" })
    const failing: Tool = {
      name: "boom",
      description: "总是失败",
      parameters: { type: "object", properties: {} },
      async execute() {
        throw new Error("路径越出工作目录")
      },
    }
    const { send, seen } = scriptedSend([
      assistant(null, [toolCall("c1", "boom")]),
      assistant("知道了"),
    ])

    await runTurn({ session, send, tools: new ToolRegistry([failing]), context })

    const toolMessage = seen[1]?.find((m) => m.role === "tool")
    expect(toolMessage?.content).toContain("路径越出工作目录")
    expect(session.size).toBe(4)
  })

  it("参数不是合法 JSON 时回填错误，而不是崩溃", async () => {
    const session = new Session()
    session.append({ role: "user", content: "坏参数" })
    const { send, seen } = scriptedSend([
      assistant(null, [toolCall("c1", "echo", "{不是 json")]),
      assistant("好"),
    ])

    await runTurn({ session, send, tools: new ToolRegistry([echoTool()]), context })

    const toolMessage = seen[1]?.find((m) => m.role === "tool")
    expect(toolMessage?.content).toContain("不是合法的 JSON")
  })

  it("超过最大轮数时报错停止，避免死循环", async () => {
    const session = new Session()
    session.append({ role: "user", content: "无限调用" })
    const tools = new ToolRegistry([echoTool()])
    const replies = Array.from({ length: 5 }, () => assistant(null, [toolCall("c", "echo")]))
    const { send } = scriptedSend(replies)

    await expect(runTurn({ session, send, tools, context, maxRounds: 3 })).rejects.toThrow(
      ToolLoopError,
    )
    expect(session.size).toBe(7)
  })

  it("把工具声明随请求发给模型", async () => {
    const session = new Session()
    session.append({ role: "user", content: "hi" })
    const tools = new ToolRegistry([echoTool()])
    let receivedTools: unknown
    const send: TurnSend = async (_messages, definitions) => {
      receivedTools = definitions
      return { message: assistant("ok") }
    }

    await runTurn({ session, send, tools, context })

    expect(Array.isArray(receivedTools)).toBe(true)
    expect((receivedTools as { function: { name: string } }[])[0]?.function.name).toBe("echo")
  })
})
