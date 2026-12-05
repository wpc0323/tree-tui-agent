import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { Session } from "../src/core/session"
import { SnapshotBinder } from "../src/snapshot/binder"
import { openSnapshotStore, readTreeSnapshot, tempRoot } from "../src/snapshot/store"

const cleanup: string[] = []

async function setup(): Promise<{
  root: string
  session: Session
  binder: SnapshotBinder
}> {
  const base = await tempRoot()
  cleanup.push(base)
  const root = path.join(base, "work")
  await fs.mkdir(root, { recursive: true })
  const store = await openSnapshotStore({ root, repoDir: path.join(base, "repo") })
  const session = new Session()
  return { root, session, binder: new SnapshotBinder(store, session) }
}

afterEach(async () => {
  for (const dir of cleanup.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

async function write(root: string, relative: string, content: string): Promise<void> {
  const full = path.join(root, relative)
  await fs.mkdir(path.dirname(full), { recursive: true })
  await fs.writeFile(full, content, "utf8")
}

const user = (content: string) => ({ role: "user" as const, content })
const assistant = (content: string) => ({ role: "assistant" as const, content })

describe("绑定与沿用", () => {
  it("节点没有自己的快照时沿用最近祖先的", async () => {
    const { root, session, binder } = await setup()
    await write(root, "a.txt", "祖先")
    const parent = session.append(user("问"))
    await binder.captureLeaf()

    const child = session.append(assistant("答"))
    const next = session.append(user("下一个问题"))
    expect(binder.treeFor(next.id)).toBe(binder.treeFor(parent.id))
    expect(binder.has(next.id)).toBe(false)
    expect(child.kind).toBe("message")
  })

  it("空会话拍照返回 empty，不会凭空建快照", async () => {
    const { binder } = await setup()
    expect(await binder.captureLeaf()).toBe("empty")
  })

  it("文件没变化时报告 unchanged", async () => {
    const { root, session, binder } = await setup()
    await write(root, "a.txt", "不变")
    session.append(user("问"))
    await binder.captureLeaf()

    // 再拍一次同一个用户节点，内容没动
    session.append(assistant("答"))
    expect(await binder.captureLeaf()).toBe("unchanged")
  })

  it("文件变化后报告 changed", async () => {
    const { root, session, binder } = await setup()
    await write(root, "a.txt", "原始")
    session.append(user("问"))
    await binder.captureLeaf()

    await write(root, "a.txt", "改过了")
    session.append(assistant("答"))
    expect(await binder.captureLeaf()).toBe("changed")
  })

  it("没有任何快照时恢复返回 no-snapshot，磁盘不动", async () => {
    const { root, session, binder } = await setup()
    await write(root, "a.txt", "原样")
    const node = session.append(user("问"))

    expect(await binder.restoreFor(node.id)).toBe("no-snapshot")
    expect(await fs.readFile(path.join(root, "a.txt"), "utf8")).toBe("原样")
  })
})

describe("切换时的对齐", () => {
  it("回到祖先节点，文件恢复成当时的内容", async () => {
    const { root, session, binder } = await setup()
    await write(root, "a.txt", "第一版")
    const q = session.append(user("问"))
    await binder.captureLeaf()

    await write(root, "a.txt", "第二版")
    await write(root, "b.txt", "新增")
    session.append(user("第二个问题"))
    session.append(assistant("答"))
    await binder.captureLeaf()

    expect(await binder.restoreFor(q.id)).toBe("restored")
    const files = await readTreeSnapshot(root)
    expect([...files.entries()]).toEqual([["a.txt", "第一版"]])
  })

  it("来回切换不累积残留文件", async () => {
    const { root, session, binder } = await setup()
    await write(root, "keep.txt", "A")
    const a = session.append(user("A"))
    await binder.captureLeaf()

    await write(root, "only-b.txt", "B")
    session.append(user("进入 B"))
    const b = session.append(assistant("B"))
    await binder.captureLeaf()

    for (let round = 0; round < 3; round += 1) {
      await binder.restoreFor(a.id)
      expect([...(await readTreeSnapshot(root)).keys()]).toEqual(["keep.txt"])
      await binder.restoreFor(b.id)
      expect([...(await readTreeSnapshot(root)).keys()].sort()).toEqual(["keep.txt", "only-b.txt"])
    }
  })
})
