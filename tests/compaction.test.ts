import { describe, expect, it } from "bun:test"
import { runTurn, type TurnSend, toTranscript } from "../src/agent/loop"
import { ToolRegistry } from "../src/agent/tools/types"
import { Session } from "../src/core/session"
import { estimateMessagesTokens, estimateTokens } from "../src/core/tokens"
import type { AssistantMessage, ChatMessage } from "../src/core/types"

const root = process.cwd()
const context = { root }

const user = (content: string): ChatMessage => ({ role: "user", content })
const assistant = (content: string): AssistantMessage => ({ role: "assistant", content })

describe("压缩节点在树上的行为", () => {
  it("压缩后，摘要之前的消息不再进入上下文", () => {
    const session = new Session()
    session.append(user("第一问"))
    session.append(assistant("第一答"))
    session.append(user("第二问"))
    session.append(assistant("第二答"))

    session.appendCompaction("用户问了两次，都答完了。")
    session.append(user("第三问"))

    const contextMessages = session.buildContext()
    expect(contextMessages).toHaveLength(2)
    expect(contextMessages[0]?.content).toContain("前文摘要")
    expect(contextMessages[0]?.content).toContain("用户问了两次")
    expect(contextMessages[1]?.content).toBe("第三问")
    expect(contextMessages.map((m) => m.content)).not.toContain("第二答")
  })

  it("从压缩之前的节点分叉，仍能看到完整历史", () => {
    const session = new Session()
    session.append(user("问题一"))
    const a1 = session.append(assistant("回答一"))
    const forkPoint = a1.id

    session.appendCompaction("覆盖到回答一")
    session.append(user("压缩分支的追问"))

    session.setLeaf(forkPoint)
    session.append(user("另一条分支的追问"))

    expect(session.buildContext().map((m) => m.content)).toEqual([
      "问题一",
      "回答一",
      "另一条分支的追问",
    ])
  })

  it("压缩只影响它所在的那条分支", () => {
    const session = new Session()
    session.append(user("问题"))
    const a1 = session.append(assistant("回答"))

    session.appendCompaction("分支 A 的摘要")
    session.append(user("A 继续"))
    const aBranchLeaf = session.leafId

    session.setLeaf(a1.id)
    session.append(user("B 继续"))
    const bBranchLeaf = session.leafId

    session.setLeaf(aBranchLeaf)
    expect(session.buildContext()[0]?.content).toContain("分支 A 的摘要")

    session.setLeaf(bBranchLeaf)
    const bContext = session.buildContext().map((m) => m.content)
    expect(bContext).toEqual(["问题", "回答", "B 继续"])
    expect(bContext.join()).not.toContain("分支 A 的摘要")
  })

  it("对已压缩的上下文再次压缩，摘要自然叠加", () => {
    const session = new Session()
    session.append(user("很早以前"))
    session.appendCompaction("第一次摘要")
    session.append(user("中间"))

    const secondCovered = session.ancestry().length
    session.appendCompaction("第二次摘要")

    const contextMessages = session.buildContext()
    expect(contextMessages).toHaveLength(1)
    expect(contextMessages[0]?.content).toContain("第二次摘要")
    expect(secondCovered).toBeGreaterThan(1)
  })

  it("空摘要被拒绝", () => {
    const session = new Session()
    session.append(user("x"))
    expect(() => session.appendCompaction("   ")).toThrow(/不能为空/)
  })

  it("路径条目把压缩节点也列出来，供界面显示", () => {
    const session = new Session()
    session.append(user("问"))
    session.appendCompaction("摘要")
    session.append(user("再来一问"))

    const items = session.pathItems()
    expect(items.map((item) => item.kind)).toEqual(["compaction", "message"])
    expect(items[0]?.message.content).toContain("前文摘要")
  })
})

describe("token 估算", () => {
  it("按字符数保守估计", () => {
    expect(estimateTokens("abcd")).toBe(2)
    expect(estimateTokens("")).toBe(0)
  })

  it("每条消息带固定开销", () => {
    const messages = [user("abcd"), assistant("abcd")]
    expect(estimateMessagesTokens(messages)).toBe(2 + 4 + 2 + 4)
  })
})

describe("回合内的自动压缩", () => {
  function scriptedSend(): { send: TurnSend; seen: ChatMessage[][] } {
    const seen: ChatMessage[][] = []
    const send: TurnSend = async (messages) => {
      seen.push(messages)
      return { message: assistant("收到") }
    }
    return { send, seen }
  }

  it("超过阈值时调用摘要并把压缩节点写进树", async () => {
    const session = new Session()
    session.append(user("很长的历史".repeat(200)))
    const { send, seen } = scriptedSend()
    let transcript = ""

    await runTurn({
      session,
      send,
      tools: new ToolRegistry([]),
      context,
      contextLimitTokens: 100,
      summarize: async (text) => {
        transcript = text
        return "要点：用户在重复一段话。"
      },
    })

    expect(transcript).toContain("很长的历史")
    expect(session.allNodes().some((node) => node.kind === "compaction")).toBe(true)
    expect(seen[0]?.some((message) => message.content?.includes("要点：用户在重复"))).toBe(true)
    // 压缩后上下文显著变短
    expect(estimateMessagesTokens(seen[0] ?? [])).toBeLessThan(100)
  })

  it("未超过阈值时不压缩、不调用摘要", async () => {
    const session = new Session()
    session.append(user("短"))
    let called = 0
    const { send, seen } = scriptedSend()

    await runTurn({
      session,
      send,
      tools: new ToolRegistry([]),
      context,
      contextLimitTokens: 100_000,
      summarize: async () => {
        called += 1
        return "不该被调用"
      },
    })

    expect(called).toBe(0)
    expect(seen[0]?.some((message) => message.content?.includes("不该被调用"))).toBe(false)
  })

  it("没有摘要器时不压缩，行为与之前一致", async () => {
    const session = new Session()
    session.append(user("很长的历史".repeat(200)))
    const { send, seen } = scriptedSend()

    await runTurn({ session, send, tools: new ToolRegistry([]), context, contextLimitTokens: 10 })

    expect(session.allNodes().every((node) => node.kind === "message")).toBe(true)
    expect(seen[0]?.some((message) => message.content?.includes("很长的历史"))).toBe(true)
  })

  it("转写文本带上角色标签且不含 system", () => {
    const transcript = toTranscript([
      { role: "system", content: "SYSTEM" },
      user("你好"),
      assistant("在"),
    ])
    expect(transcript).toContain("【user】你好")
    expect(transcript).toContain("【assistant】在")
    expect(transcript).not.toContain("SYSTEM")
  })
})
