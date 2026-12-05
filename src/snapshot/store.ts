import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { dataDir } from "../storage/paths"
import { type GitTarget, gitSucceeds, runGit } from "./git"

/**
 * 永不过滤的目录/文件。
 * 放进私有仓库的 info/exclude 里——项目自己的 .gitignore 仍会被 git 读取，两者叠加。
 */
const HARD_EXCLUDES = [
  ".git/",
  "node_modules/",
  ".venv/",
  "__pycache__/",
  "dist/",
  "build/",
  ".tree-tui-agent/",
  "*.log",
]

export interface SnapshotStore {
  readonly repoDir: string
  readonly root: string
  /** 把当前工作区拍成快照并在 nodeId 上写 ref，返回文件树 id */
  capture(nodeId: string): Promise<string>
  /** 把工作区对齐到 nodeId 的快照：内容写回、多余文件删除 */
  restore(nodeId: string): Promise<void>
  /** 快照里的文件清单（相对路径，已排序） */
  manifest(nodeId: string): Promise<string[]>
  has(nodeId: string): Promise<boolean>
}

export interface OpenOptions {
  /** 工作区根目录 */
  root: string
  /** 私有仓库目录；不传则按工作区路径派生到用户数据目录 */
  repoDir?: string
}

export function projectRepoDir(root: string): string {
  const hash = createHash("sha256").update(path.resolve(root)).digest("hex").slice(0, 12)
  return path.join(dataDir(), "repos", hash)
}

export async function openSnapshotStore(options: OpenOptions): Promise<SnapshotStore> {
  const root = path.resolve(options.root)
  const repoDir = options.repoDir ?? projectRepoDir(root)
  const target: GitTarget = { gitDir: repoDir, workTree: root }

  const stat = await fs.stat(repoDir).catch(() => null)
  if (!stat) {
    await fs.mkdir(repoDir, { recursive: true })
    // init/config 不能带 --work-tree，否则 git 直接拒绝
    await runGit({ gitDir: repoDir }, ["init", "--bare", "--quiet", repoDir])
    // bare 仓库不允许带工作区的操作，这里必须显式关掉
    await runGit({ gitDir: repoDir }, ["config", "core.bare", "false"])
  } else if (!stat.isDirectory()) {
    throw new Error(`快照仓库路径不是目录：${repoDir}`)
  }

  await writeExcludes(repoDir)

  const refOf = (nodeId: string) => `refs/nodes/${nodeId}`

  const store: SnapshotStore = {
    repoDir,
    root,

    async capture(nodeId) {
      assertNodeId(nodeId)
      // 用 git 自己的索引逻辑收集文件，天然复用项目 .gitignore 与本仓库的 exclude
      await runGit(target, ["add", "-A"])
      const tree = (await runGit(target, ["write-tree"])).stdout
      if (!tree) throw new Error("快照失败：git write-tree 没有返回文件树 id。")
      // 只写 tree id、不建 commit：ref 存在，tree 与 blob 就不会被 gc 回收
      await runGit(target, ["update-ref", refOf(nodeId), tree])
      return tree
    },

    async restore(nodeId) {
      assertNodeId(nodeId)
      const targetTree = await resolveRef(target, refOf(nodeId))
      if (!targetTree) throw new Error(`快照不存在：${nodeId}`)

      // 先算出「现在磁盘上有什么」，才能把目标快照里没有的文件删掉
      await runGit(target, ["add", "-A"])
      const currentTree = (await runGit(target, ["write-tree"])).stdout
      const currentFiles = currentTree ? await listTree(target, currentTree) : []
      const targetFiles = new Set(await listTree(target, targetTree))

      for (const relative of currentFiles) {
        if (targetFiles.has(relative)) continue
        const absolute = path.join(root, relative)
        await fs.rm(absolute, { force: true, recursive: true })
        await pruneEmptyParents(root, path.dirname(absolute))
      }

      // 内容层面的对齐交给 git：它会重写与目标不符的文件
      await runGit(target, ["read-tree", "-u", "--reset", targetTree])
    },

    async manifest(nodeId) {
      assertNodeId(nodeId)
      const tree = await resolveRef(target, refOf(nodeId))
      if (!tree) throw new Error(`快照不存在：${nodeId}`)
      return listTree(target, tree)
    },

    async has(nodeId) {
      assertNodeId(nodeId)
      return (await resolveRef(target, refOf(nodeId))) !== null
    },
  }

  return store
}

async function writeExcludes(repoDir: string): Promise<void> {
  const infoDir = path.join(repoDir, "info")
  await fs.mkdir(infoDir, { recursive: true })
  const file = path.join(infoDir, "exclude")
  const existing = await fs.readFile(file, "utf8").catch(() => "")
  const lines = new Set(
    existing
      .split("\n")
      .map((line) => line.trim())
      .filter(Boolean),
  )
  for (const pattern of HARD_EXCLUDES) lines.add(pattern)
  await fs.writeFile(file, `${[...lines].join("\n")}\n`, "utf8")
}

async function resolveRef(target: GitTarget, ref: string): Promise<string | null> {
  const ok = await gitSucceeds(target, ["rev-parse", "--verify", "--quiet", ref])
  if (!ok) return null
  return (await runGit(target, ["rev-parse", "--verify", ref])).stdout
}

async function listTree(target: GitTarget, tree: string): Promise<string[]> {
  const output = await runGit(target, ["ls-tree", "-r", "--name-only", tree])
  return output.stdout ? output.stdout.split("\n").filter(Boolean).sort() : []
}

/** 删除文件后清掉变空的父目录，避免「文件没了但空壳还在」 */
async function pruneEmptyParents(root: string, startDir: string): Promise<void> {
  let dir = startDir
  while (dir.startsWith(root) && dir !== root) {
    const entries = await fs.readdir(dir).catch(() => null)
    if (entries === null || entries.length > 0) return
    await fs.rmdir(dir).catch(() => {})
    dir = path.dirname(dir)
  }
}

function assertNodeId(nodeId: string): void {
  // ref 名有格式约束，提前拦下比等 git 报错更清楚
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(nodeId)) {
    throw new Error(`非法的节点 id，无法作为快照引用名：${nodeId}`)
  }
}

/** 测试与调试用：把目录里的文件读成 {路径 → 内容} */
export async function readTreeSnapshot(root: string): Promise<Map<string, string>> {
  const result = new Map<string, string>()
  const walk = async (dir: string) => {
    const entries = await fs.readdir(dir, { withFileTypes: true })
    for (const entry of entries) {
      if (entry.name === ".git") continue
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        await walk(full)
        continue
      }
      if (!entry.isFile()) continue
      result.set(
        path.relative(root, full).split(path.sep).join("/"),
        await fs.readFile(full, "utf8"),
      )
    }
  }
  await walk(root)
  return result
}

export function tempRoot(prefix = "tta-snap-"): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), prefix))
}
