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
    await new Promise((resolve) => setTimeout(resolve, 5))
  })
  await setup.flush()
}

function threeLevelSession(): {
  session: Session
  ids: { q1: string; a1: string; q2: string; a2: string }
} {
  const session = new Session()
  const q1 = session.append(user("问题一"))
  const a1 = session.append(assistant("回答一"))
  const q2 = session.append(user("问题二"))
  const a2 = session.append(assistant("回答二"))
  return { session, ids: { q1: q1.id, a1: a1.id, q2: q2.id, a2: a2.id } }
}

describe("焦点切换", () => {
  it("Ctrl+B 进入会话树，提示文字随之变化", async () => {
    const { session } = threeLevelSession()
    const setup = await mount(fakeSend().send, session)

    expect(setup.captureCharFrame()).toContain("Enter 发送 · Ctrl+B 进会话树")

    await press(setup, "b", { ctrl: true })
    expect(setup.captureCharFrame()).toContain("↑↓ 移动")

    await press(setup, "b", { ctrl: true })
    expect(setup.captureCharFrame()).toContain("Enter 发送 · Ctrl+B 进会话树")
    await setup.dispose()
  })
})

describe("树内导航", () => {
  it("用方向键移动选中，Enter 切换当前分支", async () => {
    const { session, ids } = threeLevelSession()
    const setup = await mount(fakeSend().send, session)

    await press(setup, "b", { ctrl: true })
    // 初始选中当前 leaf（回答二），上移两次到「回答一」
    await press(setup, "ARROW_UP")
    await press(setup, "ARROW_UP")
    await press(setup, "RETURN")

    expect(session.leafId).toBe(ids.a1)

    const frame = setup.captureCharFrame()
    expect(frame).toContain("问题一")
    // 切到「回答一」后，对话区不该再显示后续内容
    expect(frame.split("问题二").length - 1).toBeLessThanOrEqual(1)
    await setup.dispose()
  })

  it("左方向键折叠父节点，子树从界面消失", async () => {
    const { session } = threeLevelSession()
    const setup = await mount(fakeSend().send, session)

    await press(setup, "b", { ctrl: true })
    // 移到最上面的根节点（问题一），它有子节点
    await press(setup, "ARROW_UP")
    await press(setup, "ARROW_UP")
    await press(setup, "ARROW_UP")
    const before = setup.captureCharFrame()

    await press(setup, "ARROW_LEFT")
    const after = setup.captureCharFrame()

    expect(before).toContain("▾")
    expect(after).toContain("▸")
    expect(after.split("回答二").length).toBeLessThan(before.split("回答二").length)
    await setup.dispose()
  })

  it("右方向键把折叠的节点再展开", async () => {
    const { session } = threeLevelSession()
    const setup = await mount(fakeSend().send, session)

    await press(setup, "b", { ctrl: true })
    await press(setup, "ARROW_UP")
    await press(setup, "ARROW_UP")
    await press(setup, "ARROW_UP")
    await press(setup, "ARROW_LEFT")
    await press(setup, "ARROW_RIGHT")

    expect(setup.captureCharFrame()).toContain("▾")
    await setup.dispose()
  })
})

describe("分叉：编辑重发", () => {
  it("选中旧的用户消息后，原文回到输入框，发送即产生新分支", async () => {
    const { session, ids } = threeLevelSession()
    const { send, received } = fakeSend("新的回答")
    const setup = await mount(send, session)

    await press(setup, "b", { ctrl: true })
    // 从「回答二」上移一次到「问题二」
    await press(setup, "ARROW_UP")
    await press(setup, "RETURN")

    // leaf 退回到问题二的父节点（回答一）
    expect(session.leafId).toBe(ids.a1)
    // 原文回填到输入框
    expect(setup.captureCharFrame()).toContain("问题二")

    // 直接回车发送，形成与「问题二」同级的新分支
    await act(async () => {
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 10))
    })
    await setup.flush()

    expect(received[0]?.map((m) => m.content)).toEqual(["问题一", "回答一", "问题二"])
    expect(session.childrenOf(ids.a1)).toHaveLength(2)
    await setup.dispose()
  })
})

describe("分叉：多回答并存", () => {
  it("同一问题下的两条回答都显示在树上，切换后对话区随之变化", async () => {
    const session = new Session()
    const q = session.append(user("同一个问题"))
    const first = session.append(assistant("方案甲"))
    const second = session.appendTo(q.id, assistant("方案乙"))
    session.setLeaf(second.id)

    const setup = await mount(fakeSend().send, session)
    const frame = setup.captureCharFrame()

    expect(frame).toContain("方案甲")
    expect(frame).toContain("方案乙")

    // 切回第一条回答
    await press(setup, "b", { ctrl: true })
    await press(setup, "ARROW_UP")
    await press(setup, "RETURN")

    expect(session.leafId).toBe(first.id)
    await setup.dispose()
  })
})
