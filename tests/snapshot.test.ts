import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import path from "node:path"
import { openSnapshotStore, readTreeSnapshot, tempRoot } from "../src/snapshot/store"

const cleanup: string[] = []

async function makeWorkspace(): Promise<{ root: string; repoDir: string }> {
  const base = await tempRoot()
  cleanup.push(base)
  const root = path.join(base, "work")
  const repoDir = path.join(base, "repo")
  await fs.mkdir(root, { recursive: true })
  return { root, repoDir }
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

describe("快照的建立与恢复", () => {
  it("恢复后文件内容与快照一致", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    await write(root, "a.txt", "第一版")
    await store.capture("n1")

    await write(root, "a.txt", "被改过了")
    await store.restore("n1")

    expect(await fs.readFile(path.join(root, "a.txt"), "utf8")).toBe("第一版")
  })

  it("恢复时删除快照之后新建的文件（多删）", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    await write(root, "keep.txt", "在")
    await store.capture("n1")

    await write(root, "extra.txt", "多余的")
    await write(root, "deep/new.txt", "多余且更深")
    await store.restore("n1")

    const files = [...(await readTreeSnapshot(root)).keys()]
    expect(files).toEqual(["keep.txt"])
    expect(await fs.stat(path.join(root, "deep")).catch(() => null)).toBeNull()
  })

  it("恢复时补回快照里有、磁盘上没有的文件（少补）", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    await write(root, "a.txt", "A")
    await write(root, "b.txt", "B")
    await store.capture("n1")

    await fs.rm(path.join(root, "b.txt"))
    await store.restore("n1")

    expect(await fs.readFile(path.join(root, "b.txt"), "utf8")).toBe("B")
  })

  it("清单是排序后的相对路径", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    await write(root, "b.txt", "1")
    await write(root, "a/z.txt", "2")
    await store.capture("n1")

    expect(await store.manifest("n1")).toEqual(["a/z.txt", "b.txt"])
  })

  it("有快照的节点可以被查询到，没有的则否", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })
    await write(root, "a.txt", "x")
    await store.capture("n1")

    expect(await store.has("n1")).toBe(true)
    expect(await store.has("n2")).toBe(false)
    await expect(store.restore("n2")).rejects.toThrow(/不存在/)
  })

  it("忽略 node_modules 与项目 .gitignore 里的内容", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    await write(root, ".gitignore", "build/\n")
    await write(root, "src/a.ts", "代码")
    await write(root, "node_modules/left-pad/index.js", "依赖")
    await write(root, "build/out.js", "产物")
    await store.capture("n1")

    expect(await store.manifest("n1")).toEqual([".gitignore", "src/a.ts"])
  })

  it("非法节点 id 被拒绝，不会把奇怪的名字写进 ref", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })
    await expect(store.capture("../evil")).rejects.toThrow(/非法的节点 id/)
  })
})

describe("幂等性", () => {
  it("连续恢复同一次快照，结果完全一样", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    await write(root, "a.txt", "原始")
    await store.capture("n1")
    await write(root, "b.txt", "污染")
    await write(root, "a.txt", "污染")

    await store.restore("n1")
    const first = await readTreeSnapshot(root)
    await store.restore("n1")
    const second = await readTreeSnapshot(root)

    expect([...second]).toEqual([...first])
    expect([...first.keys()]).toEqual(["a.txt"])
  })

  it("A→B→A 之后回到 A 的原始状态", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    await write(root, "a.txt", "A 版本")
    await store.capture("nA")

    await write(root, "a.txt", "B 版本")
    await write(root, "b.txt", "只有 B 有")
    await store.capture("nB")

    await store.restore("nA")
    const backToA = await readTreeSnapshot(root)
    await store.restore("nB")
    await store.restore("nA")
    const again = await readTreeSnapshot(root)

    expect([...backToA]).toEqual([["a.txt", "A 版本"]])
    expect([...again]).toEqual([...backToA])
  })
})

/**
 * 属性测试：随机操作 + 随机切换，终态必须等于目标节点的快照内容。
 * 这是唯一能证明「切换不累积漂移」的手段——单点用例只能覆盖想得到的情况。
 */
describe("属性：随机切换序列后的终态", () => {
  it("终态总是与目标节点快照一致", async () => {
    const { root, repoDir } = await makeWorkspace()
    const store = await openSnapshotStore({ root, repoDir })

    // 固定种子的线性同余，保证失败可复现
    let seed = 20260501
    const rand = (max: number) => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed % max
    }

    const files = ["a.txt", "b.txt", "dir/c.txt", "dir/d.txt", "dir/sub/e.txt"]
    const snapshots = new Map<string, Map<string, string>>()
    let nodeSeq = 0

    for (let step = 0; step < 40; step += 1) {
      const file = files[rand(files.length)] as string
      const action = rand(3)
      const absolute = path.join(root, file)

      if (action === 0) {
        await write(root, file, `内容-${step}`)
      } else if (action === 1) {
        await fs.rm(absolute, { force: true })
      } else {
        await write(root, file, `内容-${step}-${rand(1000)}`)
        await write(root, files[rand(files.length)] as string, `并发-${step}`)
      }

      // 每几步拍一次快照
      if (step % 4 === 0) {
        const id = `n${nodeSeq}`
        nodeSeq += 1
        await store.capture(id)
        snapshots.set(id, await readTreeSnapshot(root))
      }
    }

    const ids = [...snapshots.keys()]
    expect(ids.length).toBeGreaterThan(5)

    for (let round = 0; round < 25; round += 1) {
      const id = ids[rand(ids.length)] as string
      await store.restore(id)
      const actual = await readTreeSnapshot(root)
      expect([...actual].sort()).toEqual([...(snapshots.get(id) ?? new Map()).entries()].sort())

      // 再恢复一次，必须完全不变（幂等）
      await store.restore(id)
      const again = await readTreeSnapshot(root)
      expect([...again].sort()).toEqual([...actual].sort())
    }
  }, 60_000)
})
