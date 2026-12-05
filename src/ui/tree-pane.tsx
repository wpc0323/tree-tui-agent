import type { TreeRow } from "./tree-rows"

export interface TreePaneProps {
  rows: TreeRow[]
  selectedId: string | null
  focused: boolean
}

export function TreePane({ rows, selectedId, focused }: TreePaneProps) {
  if (rows.length === 0) {
    return (
      <box style={{ paddingLeft: 1, paddingTop: 1 }}>
        <text fg="#6b6b6b" content="(空)" />
      </box>
    )
  }

  return (
    <box style={{ flexDirection: "column", paddingLeft: 1 }}>
      {rows.map((row) => {
        const selected = selectedId === row.id
        return (
          <text
            key={row.id}
            fg={colorOf(row, selected, focused)}
            bg={selected && focused ? "#3a3a4a" : undefined}
            content={lineOf(row)}
          />
        )
      })}
    </box>
  )
}

function lineOf(row: TreeRow): string {
  const fold = row.hasChildren ? (row.collapsed ? "▸ " : "▾ ") : "  "
  const mark = row.isLeaf ? "●" : "○"
  return `${"  ".repeat(row.depth)}${fold}${mark} ${row.label}`
}

function colorOf(row: TreeRow, selected: boolean, focused: boolean): string {
  if (selected && focused) return "#ffffff"
  if (row.isLeaf) return "#9ece6a"
  if (row.kind === "compaction") return "#bb9af7"
  return row.onPath ? "#c0c0c0" : "#6b6b6b"
}
