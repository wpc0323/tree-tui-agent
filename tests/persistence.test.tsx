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
import { SessionPersistence } from "../src/storage/db"

const cleanup: string[] = []

afterEach(async () => {
  for (const dir of cleanup.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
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

describe("会话存取的往返", () => {
  it("分支、压缩节点、leaf 位置都能原样取回", async () => {
    const { file, root } = await workspace()
    const session = new Session()
    const q = session.append(user("问题"))
    const a1 = session.append(assistant("方案甲"))
    session.appendTo(q.id, assistant("方案乙"))
    session.appendCompaction("此前讨论了两个方案")
    session.append(user("继续"))
    session.setLeaf(a1.id)

    const store = new SessionPersistence(file, root)
    store.save(session, new Map([[a1.id, "tree-abc"]]))
    store.close()

    const reopened = new SessionPersistence(file, root)
    const loaded = reopened.load()
    reopened.close()

    expect(loaded).not.toBeNull()
    expect(loaded?.session.leafId).toBe(a1.id)
    expect(loaded?.session.serialize()).toEqual(session.serialize())
    expect(loaded?.session.buildContext()).toEqual(session.buildContext())
    expect(loaded?.snapshots.get(a1.id)).toBe("tree-abc")
  })

  it("压缩节点在取回后仍然让上下文收敛", async () => {
    const { file, root } = await workspace()
    const session = new Session()
    session.append(user("很早的问题"))
    session.append(assistant("很早的回答"))
    session.appendCompaction("覆盖前面的历史")

    const store = new SessionPersistence(file, root)
    store.save(session)
    store.close()

    const reopened = new SessionPersistence(file, root)
    const context = reopened.load()?.session.buildContext() ?? []
    reopened.close()

    expect(context).toHaveLength(1)
    expect(context[0]?.content).toContain("前文摘要")
    expect(context[0]?.content).not.toContain("很早的回答")
  })

  it("同一个库可以存不同项目的会话，互不串味", async () => {
    const { file, root } = await workspace()
    const otherRoot = path.join(root, "另一项目")
    await fs.mkdir(otherRoot, { recursive: true })

    const first = new Session()
    first.append(user("项目一的对话"))
    const p1 = new SessionPersistence(file, root)
    p1.save(first)
    p1.close()

    const second = new Session()
    second.append(user("项目二的对话"))
    const p2 = new SessionPersistence(file, otherRoot)
    p2.save(second)
    p2.close()

    const check1 = new SessionPersistence(file, root)
    const loaded1 = check1.load()
    check1.close()

    expect(loaded1?.session.buildContext().map((m) => m.content)).toEqual(["项目一的对话"])
  })

  it("空库返回 null，而不是空会话", async () => {
    const { file, root } = await workspace()
    const store = new SessionPersistence(file, root)
    expect(store.load()).toBeNull()
    store.close()
  })

  it("反复覆盖保存不会产生重复节点", async () => {
    const { file, root } = await workspace()
    const session = new Session()
    session.append(user("一"))
    session.append(assistant("二"))

    const store = new SessionPersistence(file, root)
    store.save(session)
    store.save(session)
    store.save(session)
    store.close()

    const reopened = new SessionPersistence(file, root)
    const loaded = reopened.load()
    reopened.close()

    expect(loaded?.session.size).toBe(2)
  })
})

describe("界面层的落库", () => {
  it("发消息后自动写库，重启后能读回同一棵树", async () => {
    const { file, root } = await workspace()
    const session = new Session()
    const store = new SessionPersistence(file, root)

    const send: SendFn = async () => ({ message: { role: "assistant", content: "回答" } })
    const setup = await testRender(
      <App
        session={session}
        send={send}
        tools={new ToolRegistry([])}
        workspaceRoot={root}
        persistence={{ save: (current) => store.save(current) }}
      />,
      { width: 90, height: 24 },
    )
    await setup.renderOnce()

    await act(async () => {
      await setup.mockInput.typeText("你好")
      await setup.flush()
      setup.mockInput.pressEnter()
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()

    expect(session.size).toBe(2)
    store.close()

    const reopened = new SessionPersistence(file, root)
    const loaded = reopened.load()
    reopened.close()

    expect(loaded?.session.buildContext().map((m) => m.content)).toEqual(["你好", "回答"])
    await setup.dispose()
  })
})
