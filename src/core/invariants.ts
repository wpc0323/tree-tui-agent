import type { SessionNode } from "./session"

export class InvariantError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "InvariantError"
  }
}

/**
 * 对一批节点做结构校验。
 *
 * 运行时由 Session 的方法保证正确，这里主要用于两个场景：
 * 1. 从数据库/磁盘反序列化后，先校验再用（数据损坏不能被静默带进上下文）；
 * 2. 属性测试里断言「任意操作序列之后结构仍合法」。
 */
export function assertTreeIntegrity(nodes: Iterable<SessionNode>, leafId: string | null): void {
  const byId = new Map<string, SessionNode>()
  for (const node of nodes) {
    if (byId.has(node.id)) {
      throw new InvariantError(`节点 id 重复：${node.id}`)
    }
    byId.set(node.id, node)
  }

  const roots = [...byId.values()].filter((node) => node.parentId === null).length
  if (byId.size > 0 && roots === 0) {
    throw new InvariantError("所有节点都有父节点，但找不到根，说明存在环。")
  }

  for (const node of byId.values()) {
    if (node.parentId !== null && !byId.has(node.parentId)) {
      throw new InvariantError(`节点 ${node.id} 的父节点 ${node.parentId} 不存在。`)
    }
  }

  for (const node of byId.values()) {
    const seen = new Set<string>()
    let cursor: string | null = node.id
    while (cursor !== null) {
      if (seen.has(cursor)) {
        throw new InvariantError(`从节点 ${node.id} 向上回溯出现环。`)
      }
      seen.add(cursor)
      cursor = byId.get(cursor)?.parentId ?? null
    }
  }

  if (leafId !== null && !byId.has(leafId)) {
    throw new InvariantError(`leaf 指向不存在的节点：${leafId}`)
  }
}
