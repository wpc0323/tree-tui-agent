import type { ScrollBoxRenderable } from "@opentui/core"
import { useEffect, useRef } from "react"
import { ensureVisibleCentered, rowHeights } from "./scroll"
import { previewLine, rowLine, spineLine, type TreeRow } from "./tree-rows"

export interface TreeViewProps {
  rows: TreeRow[]
  selectedId: string | null
  focused: boolean
  /** 可用字符宽度，决定正文截断长度 */
  width: number
  /** 可视行数。由调用方按终端高度算好传进来——挂载瞬间查布局拿不到准确值 */
  viewportHeight: number
}

/**
 * 会话树视图：负责滚动跟随。
 *
 * 选中项越出视口中带（中间 50%）时才滚动，并把它挪到中间——
 * 这样远在前面的节点会滑出画面，原本看不见的节点会滑进来。
 */
export function TreeView({ rows, selectedId, focused, width, viewportHeight }: TreeViewProps) {
  const scrollRef = useRef<ScrollBoxRenderable>(null)

  useEffect(() => {
    const box = scrollRef.current
    if (!box || rows.length === 0) return

    const index = rows.findIndex((row) => row.id === selectedId)
    if (index < 0) return

    const heights = rowHeights(rows, selectedId)
    const offset = heights.slice(0, index).reduce((sum, height) => sum + height, 0)
    const rowHeight = heights[index] ?? 1
    const total = heights.reduce((sum, height) => sum + height, 0)
    const viewport = Math.max(1, viewportHeight)
    const maxScroll = Math.max(0, total - viewport)

    const target = ensureVisibleCentered({
      offset,
      rowHeight,
      scrollTop: box.scrollTop,
      viewport,
      maxScroll,
    })

    // 刚挂载时内容还没测量，赋值会被钳到 0；这里重试几次直到真正生效
    let attempts = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    const apply = () => {
      const current = scrollRef.current
      if (!current || current.scrollTop === target) return
      current.scrollTop = target
      if (current.scrollTop !== target && attempts < 8) {
        attempts += 1
        timer = setTimeout(apply, 16 * attempts)
      }
    }
    apply()

    return () => {
      if (timer) clearTimeout(timer)
    }
  }, [rows, selectedId, viewportHeight])

  if (rows.length === 0) {
    return (
      <box style={{ paddingLeft: 1, paddingTop: 1 }}>
        <text fg="#6b6b6b" content="(空)" />
      </box>
    )
  }

  return (
    <scrollbox ref={scrollRef} style={{ flexGrow: 1, minHeight: 0 }}>
      <box style={{ flexDirection: "column" }}>
        {rows.map((row) => {
          const selected = selectedId === row.id
          const preview = selected ? previewLine(row, width) : null
          const spine = spineLine(row)
          return (
            <box key={row.id} style={{ flexDirection: "column" }}>
              <text
                fg={colorOf(row, selected, focused)}
                bg={selected && focused ? "#3a3a4a" : undefined}
                content={rowLine(row)}
              />
              {preview ? <text fg="#7a7a7a" content={preview} /> : null}
              {spine ? <text fg="#4a4a5a" content={spine} /> : null}
            </box>
          )
        })}
      </box>
    </scrollbox>
  )
}

function colorOf(row: TreeRow, selected: boolean, focused: boolean): string {
  if (selected && focused) return "#ffffff"
  if (selected) return "#c0c0c0"
  if (row.isCurrent) return "#9ece6a"
  return row.onPath ? "#8a8a8a" : "#5c5c5c"
}
