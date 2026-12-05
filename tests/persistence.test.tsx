import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { ToolRegistry } from "../src/agent/tools/types"
import { App, type SendFn } from "../src/app"
import { Session } from "../src/core/session"
import type { ChatMessage } from "../src/core/types"
import { tempRoot } from "../src/snapshot/store"
import { deriveTitle, SessionPersistence } from "../src/storage/db"

const cleanup: string[] = []

afterEach(async () => {
  for (const dir of cleanup.splice(0)) {
    // Windows 上数据库文件可能还被连接持有，删不掉就留到下次临时目录清理
    await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
  }
})

async function workspace(): Promise<{ file: string; root: string }> {
  const base = await tempRoot("tta-db-")
  cleanup.push(base)
  const root = path.join(base, "work")
  await fs.mkdir(root, { recursive: true })
  return { file: path.join(base, "sessions.db"), root }
}

const user = (content: string): ChatMessage => ({ role: "user", content })
const assistant = (content: string): ChatMessage => ({ role: "assistant", content })

function buildSession(turns: number): Session {
  const session = new Session()
  for (let i = 1; i <= turns; i += 1) {
    session.append(user(`第${i}问`))
    session.append(assistant(`第${i}答`))
  }
  return session
}

describe("多会话存取", () => {
  it("同一工作区可以建多条会话，各自独立", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)

    const first = store.createSession(root)
    store.save(first, buildSession(1))

    const second = store.createSession(root)
    store.save(second, buildSession(3))

    const list = store.listSessions(root)
    expect(list).toHaveLength(2)
    expect(list.map((item) => item.id).sort()).toEqual([first, second].sort())

    expect(store.load(first)?.session.size).toBe(2)
    expect(store.load(second)?.session.size).toBe(6)
    store.close()
  })

  it("按最近使用排序，最近的在最前", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)

    const older = store.createSession(root)
    store.save(older, buildSession(1))
    // 让 older 的 updated_at 落后
    await new Promise((resolve) => setTimeout(resolve, 5))

    const newer = store.createSession(root)
    store.save(newer, buildSession(1))

    expect(store.listSessions(root)[0]?.id).toBe(newer)
    store.close()
  })

  it("标题取第一条用户消息，超长截断", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)
    const session = new Session()
    session.append(user("帮我重构 utils.ts 顺便补测试"))
    store.save(store.createSession(root), session)

    const summary = store.listSessions(root)[0]
    expect(summary?.title).toContain("帮我重构 utils.ts")
    store.close()
  })

  it("已有标题不会被后续保存覆盖", async () => {
    const session = buildSession(2)
    const title = deriveTitle(session)
    session.append(user("后来的问题"))
    expect(deriveTitle(session)).toBe(title)
  })

  it("不同工作区互不干扰", async () => {
    const { file, root } = await workspace()
    const other = path.join(root, "另一个项目")
    await fs.mkdir(other, { recursive: true })
    const store = new SessionPersistence(file)

    store.save(store.createSession(root), buildSession(1))
    store.save(store.createSession(other), buildSession(2))

    expect(store.listSessions(root)).toHaveLength(1)
    expect(store.listSessions(other)).toHaveLength(1)
    store.close()
  })

  it("节点数与最近会话查询", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)
    const id = store.createSession(root)
    store.save(id, buildSession(2))

    expect(store.listSessions(root)[0]?.nodeCount).toBe(4)
    expect(store.latestSessionId(root)).toBe(id)
    expect(store.latestSessionId(path.join(root, "不存在"))).toBeNull()
    store.close()
  })

  it("快照绑定按会话隔离", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)

    const a = store.createSession(root)
    const sessionA = buildSession(1)
    store.save(a, sessionA, new Map([["n1", "tree-a"]]))

    const b = store.createSession(root)
    store.save(b, buildSession(1))

    expect(store.load(a)?.snapshots.get("n1")).toBe("tree-a")
    expect(store.load(b)?.snapshots.size).toBe(0)
    store.close()
  })

  it("压缩节点与 leaf 位置能原样取回", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)

    const session = new Session()
    const q = session.append(user("问题"))
    const a1 = session.append(assistant("方案甲"))
    session.appendTo(q.id, assistant("方案乙"))
    session.appendCompaction("此前讨论了两个方案")
    session.setLeaf(a1.id)

    const id = store.createSession(root)
    store.save(id, session)
    store.close()

    const reopened = new SessionPersistence(file)
    const loaded = reopened.load(id)
    reopened.close()

    expect(loaded?.session.leafId).toBe(a1.id)
    expect(loaded?.session.serialize()).toEqual(session.serialize())
    expect(loaded?.session.buildContext()).toEqual(session.buildContext())
  })
})

describe("界面层的落库与会话切换", () => {
  async function mountApp(options: {
    file: string
    root: string
    sessions: { id: string; title: string }[]
    activeId: string
    onSwitch?: (id: string) => void
    onCreate?: () => void
  }): Promise<{ setup: Awaited<ReturnType<typeof testRender>>; session: Session }> {
    const session = new Session()
    const store = new SessionPersistence(options.file)
    const send: SendFn = async () => ({ message: { role: "assistant", content: "回答" } })

    const setup = await testRender(
      <App
        session={session}
        send={send}
        tools={new ToolRegistry([])}
        workspaceRoot={options.root}
        persistence={{ save: (current) => store.save(options.activeId, current) }}
        sessions={options.sessions.map((item) => ({
          id: item.id,
          title: item.title,
          createdAt: 0,
          updatedAt: 0,
          nodeCount: 0,
        }))}
        activeSessionId={options.activeId}
        onSwitchSession={options.onSwitch}
        onCreateSession={options.onCreate}
      />,
      { width: 100, height: 26 },
    )
    await setup.renderOnce()
    return { setup, session }
  }

  it("发消息后自动写库，重开能读回同一棵树", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)
    const id = store.createSession(root)
    const { setup } = await mountApp({
      file,
      root,
      sessions: [{ id, title: "" }],
      activeId: id,
    })

    await act(async () => {
      await setup.mockInput.typeText("你好")
      await setup.flush()
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 30))
    })
    await setup.flush()

    expect(
      store
        .load(id)
        ?.session.buildContext()
        .map((m) => m.content),
    ).toEqual(["你好", "回答"])
    await setup.dispose()
    store.close()
  })

  it("Ctrl+L 打开会话列表，选中并回车触发切换", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)
    const first = store.createSession(root, "旧会话")
    const second = store.createSession(root, "当前会话")
    const switched: string[] = []

    const { setup } = await mountApp({
      file,
      root,
      sessions: [
        { id: second, title: "当前会话" },
        { id: first, title: "旧会话" },
      ],
      activeId: second,
      onSwitch: (id) => switched.push(id),
    })

    await act(async () => {
      setup.mockInput.pressKey("l", { ctrl: true })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("会话列表")

    // 光标默认停在「当前会话」（列表第一条），下移一条到旧会话
    await act(async () => {
      setup.mockInput.pressKey("ARROW_DOWN")
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await act(async () => {
      setup.mockInput.pressKey("RETURN")
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()

    expect(switched).toEqual([first])
    await setup.dispose()
    store.close()
  })

  it("会话列表里 Ctrl+N 触发新建", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file)
    const id = store.createSession(root, "会话一")
    let created = 0

    const { setup } = await mountApp({
      file,
      root,
      sessions: [{ id, title: "会话一" }],
      activeId: id,
      onCreate: () => {
        created += 1
      },
    })

    await act(async () => {
      setup.mockInput.pressKey("l", { ctrl: true })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await act(async () => {
      setup.mockInput.pressKey("n", { ctrl: true })
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()

    expect(created).toBe(1)
    await setup.dispose()
    store.close()
  })
})
