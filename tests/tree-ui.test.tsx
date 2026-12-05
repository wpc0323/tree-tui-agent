import { describe, expect, it } from "bun:test"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { ToolRegistry } from "../src/agent/tools/types"
import { App, type SendFn } from "../src/app"
import { Session } from "../src/core/session"
import type { ChatMessage } from "../src/core/types"

type Setup = Awaited<ReturnType<typeof testRender>>

const SIZE = { width: 100, height: 26 }

const user = (content: string): ChatMessage => ({ role: "user", content })
const assistant = (content: string): ChatMessage => ({ role: "assistant", content })

function fakeSend(reply = "收到"): { send: SendFn; received: ChatMessage[][] } {
  const received: ChatMessage[][] = []
  const send: SendFn = async (messages) => {
    received.push(messages)
    return { message: { role: "assistant", content: reply } }
  }
  return { send, received }
}

async function mount(send: SendFn, session: Session): Promise<Setup> {
  const setup = await testRender(
    <App
      session={session}
      send={send}
      tools={new ToolRegistry([])}
      workspaceRoot={process.cwd()}
    />,
    SIZE,
  )
  await setup.renderOnce()
  return setup
}

async function press(setup: Setup, key: string, modifiers?: { ctrl?: boolean }): Promise<void> {
  await act(async () => {
    setup.mockInput.pressKey(key, modifiers)
    await new Promise((resolve) => setTimeout(resolve, 120))
  })
  await setup.flush()
}

/** 两轮对话：第一问 → 答 → 第二问 → 答 */
function twoRounds(): {
  session: Session
  ids: { q1: string; a1: string; q2: string; a2: string }
} {
  const session = new Session()
  const q1 = session.append(user("第一问"))
  const a1 = session.append(assistant("第一答"))
  const q2 = session.append(user("第二问"))
  const a2 = session.append(assistant("第二答"))
  return { session, ids: { q1: q1.id, a1: a1.id, q2: q2.id, a2: a2.id } }
}

describe("焦点切换", () => {
  it("Ctrl+B 进入会话树，提示文字随之变化", async () => {
    const { session } = twoRounds()
    const setup = await mount(fakeSend().send, session)

    expect(setup.captureCharFrame()).toContain("Ctrl+B 会话树")
    await press(setup, "b", { ctrl: true })
    expect(setup.captureCharFrame()).toContain("e 编辑重发")

    await press(setup, "b", { ctrl: true })
    expect(setup.captureCharFrame()).toContain("Ctrl+B 会话树")
    await setup.dispose()
  })
})

describe("树里只有我的消息", () => {
  it("助手回答不占行，只显示两条用户消息", async () => {
    const { session } = twoRounds()
    const setup = await mount(fakeSend().send, session)
    const frame = setup.captureCharFrame()

    // 两行「你」，助手行不存在
    expect(frame.split("● 你").length - 1).toBe(1)
    expect(frame.split("○ 你").length - 1).toBe(1)
    expect(frame).not.toContain("○ 助手")
    await setup.dispose()
  })
})

describe("树内导航", () => {
  it("上移选中到上一条消息，Enter 切换分支", async () => {
    const { session, ids } = twoRounds()
    const setup = await mount(fakeSend().send, session)

    await press(setup, "b", { ctrl: true })
    await press(setup, "RETURN") // 展开全屏
    await press(setup, "ARROW_UP")
    await press(setup, "RETURN") // 全屏里 Enter 才是切换

    expect(session.leafId).toBe(ids.q1)
    const context = session.buildContext().map((m) => m.content)
    expect(context).toEqual(["第一问"])
    await setup.dispose()
  })

  it("左键折叠父节点，右键展开", async () => {
    const { session } = twoRounds()
    const setup = await mount(fakeSend().send, session)
    const marks = (frame: string) => (frame.match(/[●○] 你/g) ?? []).length

    await press(setup, "b", { ctrl: true })
    await press(setup, "ARROW_UP")
    const expanded = marks(setup.captureCharFrame())
    expect(expanded).toBe(2)

    await press(setup, "ARROW_LEFT")
    expect(marks(setup.captureCharFrame())).toBe(1)

    await press(setup, "ARROW_RIGHT")
    expect(marks(setup.captureCharFrame())).toBe(2)
    await setup.dispose()
  })
})

describe("分叉", () => {
  it("e 编辑重发：原文回到输入框，发送后产生同级分支", async () => {
    const { session, ids } = twoRounds()
    const { send, received } = fakeSend("新的回答")
    const setup = await mount(send, session)

    await press(setup, "b", { ctrl: true })
    // 初始选中就是当前节点（第二问），直接按 e
    await press(setup, "e")

    // 退回它的父节点（第一答），原文回填
    expect(session.leafId).toBe(ids.a1)
    expect(setup.captureCharFrame()).toContain("第二问")

    await act(async () => {
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()

    expect(received[0]?.map((m) => m.content)).toEqual(["第一问", "第一答", "第二问"])
    expect(session.childrenOf(ids.a1)).toHaveLength(2)
    await setup.dispose()
  })

  it("同一父下的两条用户消息并列在树上，切换后上下文随之变化", async () => {
    const session = new Session()
    const q1 = session.append(user("同一个起点"))
    session.append(assistant("应答"))
    const branchA = session.append(user("走方案 A"))
    session.append(assistant("A 做完"))
    const branchB = session.appendTo(q1.id, user("走方案 B"))
    session.setLeaf(branchB.id)

    const setup = await mount(fakeSend().send, session)
    const frame = setup.captureCharFrame()
    expect(frame).toContain("├─")
    expect(frame).toContain("└─")

    // 选中分支 A 并切换（进全屏后上移一次）
    await press(setup, "b", { ctrl: true })
    await press(setup, "RETURN")
    await press(setup, "ARROW_UP")
    await press(setup, "RETURN")

    expect(session.leafId).toBe(branchA.id)
    expect(session.buildContext().map((m) => m.content)).toEqual(["同一个起点", "应答", "走方案 A"])
    await setup.dispose()
  })
})

describe("只有选中的节点才显示内容", () => {
  it("选中旁支后正文才出现，换选即收回", async () => {
    const session = new Session()
    const q1 = session.append(user("起点问题"))
    session.append(assistant("应答"))
    const q2 = session.append(user("主线追问"))
    session.append(assistant("主线应答"))
    const side = session.appendTo(q1.id, user("旁支追问"))
    // 光标移回主线，旁支既不在路径上、也不是选中项
    session.setLeaf(q2.id)

    const setup = await mount(fakeSend().send, session)
    expect(setup.captureCharFrame()).not.toContain("旁支追问")

    await press(setup, "b", { ctrl: true })
    await press(setup, "ARROW_DOWN")
    expect(setup.captureCharFrame()).toContain("旁支追问")

    await press(setup, "ARROW_UP")
    expect(setup.captureCharFrame()).not.toContain("旁支追问")
    expect(side.id).not.toBe(q1.id)
    await setup.dispose()
  })
})
