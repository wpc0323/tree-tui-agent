import { describe, expect, it } from "bun:test"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { ToolRegistry } from "../src/agent/tools/types"
import { App, type SendFn } from "../src/app"
import { Session } from "../src/core/session"

type Setup = Awaited<ReturnType<typeof testRender>>

const send: SendFn = async () => ({ message: { role: "assistant", content: "好" } })

/** 线性长会话：每条用户消息下面跟一条助手回答 */
function longSession(count: number): Session {
  const session = new Session()
  for (let i = 1; i <= count; i += 1) {
    session.append({ role: "user", content: `第${i}问` })
    session.append({ role: "assistant", content: `第${i}答` })
  }
  return session
}

async function mount(session: Session): Promise<Setup> {
  const setup = await testRender(
    <App
      session={session}
      send={send}
      tools={new ToolRegistry([])}
      workspaceRoot={process.cwd()}
    />,
    { width: 80, height: 20 },
  )
  await setup.renderOnce()
  return setup
}

async function press(setup: Setup, key: string, modifiers?: { ctrl?: boolean }): Promise<void> {
  await act(async () => {
    setup.mockInput.pressKey(key, modifiers)
    await new Promise((resolve) => setTimeout(resolve, 60))
  })
  await setup.flush()
}

/** 进入全屏后等滚动定位真正生效（内容要先测量，赋值才会被接受） */
async function enterFullscreen(setup: Setup): Promise<void> {
  await press(setup, "b", { ctrl: true })
  await press(setup, "RETURN")
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 400))
  })
  await setup.flush()
}

describe("全屏会话树", () => {
  it("Ctrl+B 聚焦后按 Enter 展开全屏，对话区让位", async () => {
    const setup = await mount(longSession(3))
    expect(setup.captureCharFrame()).toContain("对话")

    await enterFullscreen(setup)

    const frame = setup.captureCharFrame()
    expect(frame).toContain("会话树")
    expect(frame).not.toContain("对话")
    expect(frame).toContain("Ctrl+B 返回")
    await setup.dispose()
  })

  it("全屏中 Ctrl+B 退回主界面", async () => {
    const setup = await mount(longSession(3))
    await enterFullscreen(setup)
    await press(setup, "b", { ctrl: true })

    expect(setup.captureCharFrame()).toContain("对话")
    await setup.dispose()
  })

  it("长会话进入全屏时直接定位到当前节点，而不是从头开始", async () => {
    const session = new Session()
    const userNodes: string[] = []
    for (let i = 1; i <= 30; i += 1) {
      const node = session.append({ role: "user", content: `第${i}问` })
      userNodes.push(node.id)
      session.append({ role: "assistant", content: `第${i}答` })
    }
    // 把光标停在中间位置，最能看出「进入时是否定位过去」
    session.setLeaf(userNodes[19] as string)

    const setup = await mount(session)
    await enterFullscreen(setup)

    const frame = setup.captureCharFrame()
    // 选中节点会展开正文，出现在画面里就说明定位成功
    expect(frame).toContain("第20问")
    // 远离当前节点的两端都不该在画面里
    expect(frame).not.toContain("第1问")
    expect(frame).not.toContain("第30问")
    await setup.dispose()
  })

  it("向上移动时视口跟随，远处节点重新进入画面", async () => {
    const setup = await mount(longSession(30))
    await enterFullscreen(setup)

    for (let i = 0; i < 30; i += 1) await press(setup, "ARROW_UP")

    const frame = setup.captureCharFrame()
    expect(frame).toContain("第1问")
    expect(frame).not.toContain("第30问")
    await setup.dispose()
  })
})
