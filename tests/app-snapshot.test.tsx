import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { ToolRegistry } from "../src/agent/tools/types"
import { App, type SendFn } from "../src/app"
import { Session } from "../src/core/session"
import { SnapshotBinder } from "../src/snapshot/binder"
import { openSnapshotStore, tempRoot } from "../src/snapshot/store"

type Setup = Awaited<ReturnType<typeof testRender>>

const cleanup: string[] = []

afterEach(async () => {
  for (const dir of cleanup.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

async function makeWorkspace(): Promise<{ root: string; repoDir: string }> {
  const base = await tempRoot()
  cleanup.push(base)
  const root = path.join(base, "work")
  await fs.mkdir(root, { recursive: true })
  return { root, repoDir: path.join(base, "repo") }
}

/** 假模型：每次调用按脚本往磁盘写文件，模拟 agent 改了工作区 */
function writingSend(root: string, rounds: string[]): SendFn {
  let index = 0
  return async () => {
    const content = rounds[index] ?? "结束"
    index += 1
    if (content !== "结束") {
      await fs.mkdir(path.join(root, "src"), { recursive: true })
      await fs.writeFile(path.join(root, "src", "app.ts"), content, "utf8")
    }
    return { message: { role: "assistant", content: `第 ${index} 轮完成` } }
  }
}

async function mount(
  send: SendFn,
  session: Session,
  snapshots: SnapshotBinder,
  workspaceRoot: string,
): Promise<Setup> {
  const setup = await testRender(
    <App
      session={session}
      send={send}
      tools={new ToolRegistry([])}
      workspaceRoot={workspaceRoot}
      snapshots={snapshots}
    />,
    { width: 100, height: 26 },
  )
  await setup.renderOnce()
  return setup
}

/**
 * 等到界面真正空闲：快照要跑几条 git 命令，固定 sleep 不够，
 * 必须轮询「会话节点数不再变化」才可靠。
 */
async function settle(setup: Setup, session: Session): Promise<void> {
  let lastKey = ""
  let stable = 0
  for (let i = 0; i < 120; i += 1) {
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25))
    })
    await setup.flush()
    // 忙碌中界面会显示「等待模型回复…」，切换分支时也会；它消失才代表快照操作做完
    const frame = setup.captureCharFrame()
    const busy = frame.includes("等待模型回复") || frame.includes("处理中…")
    const key = `${session.size}:${session.leafId}`
    if (key === lastKey && !busy) {
      stable += 1
      if (stable >= 3) return
    } else {
      lastKey = key
      stable = 0
    }
  }
}

async function say(setup: Setup, text: string, session: Session): Promise<void> {
  await act(async () => {
    await setup.mockInput.typeText(text)
    await setup.flush()
    setup.mockInput.pressEnter()
  })
  await settle(setup, session)
}

async function press(
  setup: Setup,
  session: Session,
  key: string,
  modifiers?: { ctrl?: boolean },
): Promise<void> {
  await act(async () => {
    setup.mockInput.pressKey(key, modifiers)
    // 切换分支要跑几条 git 命令，给一段固定起步时间再轮询
    await new Promise((resolve) => setTimeout(resolve, 120))
  })
  await settle(setup, session)
}

async function read(root: string, relative: string): Promise<string> {
  return fs.readFile(path.join(root, relative), "utf8")
}

/**
 * 等到文件内容变成期望值。
 * 切换分支是异步的（要跑几条 git 命令），轮询真实副作用比猜 sleep 时长可靠。
 */
async function waitForFile(root: string, relative: string, expected: string): Promise<void> {
  for (let i = 0; i < 80; i += 1) {
    const current = await fs.readFile(path.join(root, relative), "utf8").catch(() => "")
    if (current === expected) return
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
}

describe("分支切换时回退文件状态", () => {
  it("回到旧节点后，文件恢复成当时的内容", async () => {
    const { root, repoDir } = await makeWorkspace()
    const session = new Session()
    const store = await openSnapshotStore({ root, repoDir })
    const snapshots = new SnapshotBinder(store, session)

    const setup = await mount(writingSend(root, ["第一版", "第二版"]), session, snapshots, root)

    await say(setup, "先写一版", session)
    expect(await read(root, "src/app.ts")).toBe("第一版")

    await say(setup, "再改一版", session)
    expect(await read(root, "src/app.ts")).toBe("第二版")

    // 树上顺序：u1, a1, u2, a2 —— 从 a2 上移到 u2 再上移到 a1
    await press(setup, session, "b", { ctrl: true })
    await press(setup, session, "RETURN") // 展开全屏
    await press(setup, session, "ARROW_UP")
    await press(setup, session, "ARROW_UP")
    await press(setup, session, "RETURN")

    await waitForFile(root, "src/app.ts", "第一版")
    expect(await read(root, "src/app.ts")).toBe("第一版")
    expect(setup.captureCharFrame()).toContain("文件已回退到该节点")
    await setup.dispose()
  })

  it("从旧节点切回最新节点，文件又回到新版", async () => {
    const { root, repoDir } = await makeWorkspace()
    const session = new Session()
    const store = await openSnapshotStore({ root, repoDir })
    const snapshots = new SnapshotBinder(store, session)

    const setup = await mount(writingSend(root, ["甲", "乙"]), session, snapshots, root)
    await say(setup, "第一次", session)
    await say(setup, "第二次", session)

    await press(setup, session, "b", { ctrl: true })
    await press(setup, session, "RETURN") // 展开全屏
    await press(setup, session, "ARROW_UP")
    await press(setup, session, "ARROW_UP")
    await press(setup, session, "RETURN")
    await waitForFile(root, "src/app.ts", "甲")
    expect(await read(root, "src/app.ts")).toBe("甲")

    // 切回最新节点（纯界面导航：多按下键，靠边界收敛）
    await press(setup, session, "b", { ctrl: true })
    await press(setup, session, "RETURN")
    await press(setup, session, "ARROW_DOWN")
    await press(setup, session, "ARROW_DOWN")
    await press(setup, session, "ARROW_DOWN")
    await press(setup, session, "RETURN")

    await waitForFile(root, "src/app.ts", "乙")
    expect(await read(root, "src/app.ts")).toBe("乙")
    await setup.dispose()
  })

  it("切走前会把当前工作区的改动存到当前节点，不丢失", async () => {
    const { root, repoDir } = await makeWorkspace()
    const session = new Session()
    const store = await openSnapshotStore({ root, repoDir })
    const snapshots = new SnapshotBinder(store, session)

    const setup = await mount(writingSend(root, ["旧版"]), session, snapshots, root)
    await say(setup, "先写", session)

    // 模拟「文件在切换前被外部改过」
    await fs.writeFile(path.join(root, "src", "app.ts"), "外部改动", "utf8")
    const beforeSwitchLeaf = session.leafId

    await press(setup, session, "b", { ctrl: true })
    await press(setup, session, "RETURN") // 展开全屏
    await press(setup, session, "ARROW_UP")
    await press(setup, session, "RETURN")

    // 切回来后，之前的外部改动应当被保存进节点，而不是丢失
    session.setLeaf(beforeSwitchLeaf)
    await press(setup, session, "b", { ctrl: true })
    await press(setup, session, "ARROW_DOWN")
    await press(setup, session, "RETURN")

    expect(await read(root, "src/app.ts")).toBe("外部改动")
    await setup.dispose()
  })

  it("目标节点没有快照时，磁盘不动且有提示", async () => {
    const { root, repoDir } = await makeWorkspace()
    const session = new Session()
    const store = await openSnapshotStore({ root, repoDir })
    const snapshots = new SnapshotBinder(store, session)

    // 手工造两轮，只给「第二个问题」拍快照；切回第一个问题时没有可沿用的
    session.append({ role: "user", content: "问题一" })
    session.append({ role: "assistant", content: "回答一" })
    session.append({ role: "user", content: "问题二" })
    session.append({ role: "assistant", content: "回答二" })
    await fs.mkdir(path.join(root, "src"), { recursive: true })
    await fs.writeFile(path.join(root, "src", "app.ts"), "磁盘原样", "utf8")
    await snapshots.captureLeaf()

    const setup = await mount(writingSend(root, []), session, snapshots, root)
    await press(setup, session, "b", { ctrl: true })
    await press(setup, session, "RETURN") // 展开全屏
    await press(setup, session, "ARROW_UP")
    await press(setup, session, "RETURN")

    expect(await read(root, "src/app.ts")).toBe("磁盘原样")
    expect(setup.captureCharFrame()).toContain("没有文件快照")
    await setup.dispose()
  })
})
