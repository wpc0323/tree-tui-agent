import type { Session, SessionNode } from "../core/session"
import type { AssistantMessage } from "../core/types"

export interface TreeRow {
  id: string
  depth: number
  kind: "message" | "compaction"
  label: string
  /** 是否当前 leaf */
  isLeaf: boolean
  hasChildren: boolean
  collapsed: boolean
  /** 是否在当前 leaf 的祖先链上——非当前分支默认淡显 */
  onPath: boolean
}

/** 把会话树拍平成可渲染的行，跳过被折叠节点的子树 */
export function buildTreeRows(session: Session, collapsed: ReadonlySet<string>): TreeRow[] {
  const pathIds = new Set(session.leafId === null ? [] : session.ancestry().map((node) => node.id))
  const rows: TreeRow[] = []

  const walk = (parentId: string | null, depth: number) => {
    for (const id of session.childrenOf(parentId)) {
      const node = session.getNode(id)
      if (!node) continue
      const children = session.childrenOf(id)
      const isCollapsed = collapsed.has(id) && children.length > 0
      rows.push({
        id,
        depth,
        kind: node.kind,
        label: labelOf(node),
        isLeaf: id === session.leafId,
        hasChildren: children.length > 0,
        collapsed: isCollapsed,
        onPath: pathIds.has(id),
      })
      if (!isCollapsed) walk(id, depth + 1)
    }
  }

  walk(null, 0)
  return rows
}

/** 当前 leaf 的全部祖先 id，用于「切过去时自动展开」 */
export function pathIdsOf(session: Session): string[] {
  if (session.leafId === null) return []
  return session.ancestry().map((node) => node.id)
}

export function labelOf(node: SessionNode): string {
  if (node.kind === "compaction") {
    const flat = node.summary.replace(/\s+/g, " ").trim()
    const head = flat.length > 12 ? `${flat.slice(0, 12)}…` : flat
    return `〔摘要 ${node.coveredCount} 条〕${head}`
  }

  const raw =
    node.message.role === "assistant"
      ? (node.message.content ?? toolCallLabel(node.message))
      : node.message.content
  const flat = raw.replace(/\s+/g, " ").trim()
  const text = flat.length > 16 ? `${flat.slice(0, 16)}…` : flat
  return node.message.role === "user" ? `你：${text}` : text
}

function toolCallLabel(message: AssistantMessage): string {
  const names = message.tool_calls?.map((call) => call.function.name).join(",")
  return names ? `(调用 ${names})` : "(无内容)"
}
