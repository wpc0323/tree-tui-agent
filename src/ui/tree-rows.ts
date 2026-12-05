import type { Session, SessionNode } from "../core/session"
import type { AssistantMessage, ChatMessage } from "../core/types"

export interface TreeRow {
  id: string
  depth: number
  /** 只保留用户消息，所以恒为 message */
  kind: "message"
  /** 标签：本项目的树只列「我」的消息 */
  label: string
  /** 选中时才展开的正文 */
  preview: string
  /** 是否当前分支所在的节点（leaf 或 leaf 的最近用户祖先） */
  isCurrent: boolean
  hasChildren: boolean
  collapsed: boolean
  /** 是否在当前分支路径上 */
  onPath: boolean
  /** 是否其父节点的最后一个子节点，决定 ├─ 还是 └─ */
  isLast: boolean
  /** 每层祖先是否还有后续兄弟；长度等于 depth */
  guides: boolean[]
}

type MessageNode = Extract<SessionNode, { kind: "message" }>

/**
 * 拍平成可渲染的行。
 *
 * 只列**用户消息**：助手回复不单独成行，它属于「我这句话的应答」。
 * 因此显示用的父子关系要跳过助手与压缩节点，挂到「最近的用户祖先」上。
 */
export function buildTreeRows(session: Session, collapsed: ReadonlySet<string>): TreeRow[] {
  const userNodes = session
    .allNodes()
    .filter((node) => node.kind === "message" && node.message.role === "user") as MessageNode[]

  const userIds = new Set(userNodes.map((node) => node.id))
  const pathIds = new Set(session.leafId === null ? [] : session.ancestry().map((node) => node.id))
  const currentId = currentUserNodeId(session)

  const parentOf = (nodeId: string): string | null => {
    for (const ancestor of session.ancestry(nodeId).slice(1)) {
      if (userIds.has(ancestor.id)) return ancestor.id
    }
    return null
  }

  const childrenOf = new Map<string | null, string[]>()
  for (const node of userNodes) {
    const parent = parentOf(node.id)
    const siblings = childrenOf.get(parent) ?? []
    siblings.push(node.id)
    childrenOf.set(parent, siblings)
  }

  const rows: TreeRow[] = []
  const walk = (parentId: string | null, depth: number, guides: boolean[]) => {
    const ids = childrenOf.get(parentId) ?? []
    ids.forEach((id, index) => {
      const node = session.getNode(id)
      if (node?.kind !== "message") return
      const children = childrenOf.get(id) ?? []
      const isCollapsed = collapsed.has(id) && children.length > 0
      const isLast = index === ids.length - 1

      rows.push({
        id,
        depth,
        kind: "message",
        label: "你",
        preview: previewOf(node.message),
        isCurrent: id === currentId,
        hasChildren: children.length > 0,
        collapsed: isCollapsed,
        onPath: pathIds.has(id),
        isLast,
        guides,
      })

      if (!isCollapsed) walk(id, depth + 1, [...guides, !isLast])
    })
  }

  walk(null, 0, [])
  return rows
}

/** leaf 本身是用户消息就用它，否则取最近的用户祖先 */
export function currentUserNodeId(session: Session): string | null {
  return session.currentUserNode()
}

/** 当前 leaf 的全部祖先 id，用于「切过去时自动展开」 */
export function pathIdsOf(session: Session): string[] {
  if (session.leafId === null) return []
  return session.ancestry().map((node) => node.id)
}

export function previewOf(message: ChatMessage): string {
  if (message.role === "tool") return flatten(message.content)
  if (message.role === "assistant") {
    return flatten(message.content ?? toolCallLabel(message))
  }
  return flatten(message.content)
}

function flatten(text: string): string {
  return text.replace(/\s+/g, " ").trim()
}

function toolCallLabel(message: AssistantMessage): string {
  const names = message.tool_calls?.map((call) => call.function.name).join(",")
  return names ? `调用 ${names}` : "(无内容)"
}

/**
 * 缩进骨架。
 * 深度 1 不占位——单根时左侧不必多一条孤零零的竖线。
 */
function indentOf(row: TreeRow): string {
  return row.guides
    .slice(1)
    .map((hasSibling) => (hasSibling ? "│  " : "   "))
    .join("")
}

function branchOf(row: TreeRow): string {
  if (row.depth === 0) return ""
  return row.isLast ? "└─ " : "├─ "
}

/** 节点自身那一行 */
export function rowLine(row: TreeRow): string {
  const mark = row.isCurrent ? "●" : "○"
  return `${indentOf(row)}${branchOf(row)}${mark} ${row.label}`
}

/** 有子节点且未折叠时，节点下方那条贯穿的竖线 */
export function spineLine(row: TreeRow): string | null {
  if (!row.hasChildren || row.collapsed) return null
  const arm = row.depth === 0 ? "" : row.isLast ? "   " : "│  "
  return `${indentOf(row)}${arm}│`
}

/** 选中节点下方展开的正文，缩进对齐到标签之后 */
export function previewLine(row: TreeRow, maxWidth: number): string | null {
  if (!row.preview) return null
  const headLength = indentOf(row).length + branchOf(row).length + 2
  const room = Math.max(6, maxWidth - headLength)
  const body = row.preview.length > room ? `${row.preview.slice(0, room - 1)}…` : row.preview
  return `${" ".repeat(headLength)}${body}`
}
