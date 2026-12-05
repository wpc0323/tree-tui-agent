import type { Session, SessionNode } from "../core/session"

export interface TreePaneProps {
  session: Session
}

interface Row {
  node: SessionNode
  depth: number
  marker: string
}

/**
 * 会话树的可读列表：深度优先 + 缩进 + 当前节点标记。
 * C11 会把它换成可折叠、可键盘导航的树视图；这里先保证"分支长什么样"看得见。
 */
function buildRows(session: Session): Row[] {
  const rows: Row[] = []
  const walk = (parentId: string | null, depth: number) => {
    const children = session.childrenOf(parentId)
    children.forEach((id, index) => {
      const node = session.getNode(id)
      if (!node) return
      const isLast = index === children.length - 1
      const branchPrefix = depth === 0 ? "" : isLast ? "└ " : "├ "
      rows.push({
        node,
        depth,
        marker: node.id === session.leafId ? `${branchPrefix}●` : `${branchPrefix}○`,
      })
      walk(id, depth + 1)
    })
  }
  walk(null, 0)
  return rows
}

function labelOf(node: SessionNode): string {
  if (node.kind === "compaction") {
    const flat = node.summary.replace(/\s+/g, " ").trim()
    return `〔摘要 ${node.coveredCount} 条〕${flat.slice(0, 12)}…`
  }
  const raw =
    node.message.role === "assistant"
      ? (node.message.content ?? "(工具调用)")
      : node.message.content
  const flat = raw.replace(/\s+/g, " ").trim()
  const text = flat.length > 18 ? `${flat.slice(0, 18)}…` : flat
  return node.message.role === "user" ? `你：${text}` : text
}

export function TreePane({ session }: TreePaneProps) {
  const rows = buildRows(session)

  if (rows.length === 0) {
    return (
      <box style={{ paddingLeft: 1, paddingTop: 1 }}>
        <text fg="#6b6b6b" content="(空)" />
      </box>
    )
  }

  return (
    <box style={{ flexDirection: "column", paddingLeft: 1 }}>
      {rows.map((row) => (
        <text
          key={row.node.id}
          fg={row.node.id === session.leafId ? "#9ece6a" : "#8a8a8a"}
          content={`${"  ".repeat(row.depth)}${row.marker} ${labelOf(row.node)}`}
        />
      ))}
    </box>
  )
}
