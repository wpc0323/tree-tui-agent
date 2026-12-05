import type { KeyEvent } from "@opentui/core"
import { useKeyboard } from "@opentui/react"
import { useState } from "react"
import type { SessionSummary } from "../storage/db"
import { displayTitle, groupSessions, type SessionGroup } from "../storage/session-groups"

export interface SessionListProps {
  sessions: SessionSummary[]
  activeId: string
  onSwitch: (id: string) => void
  onCreate: () => void
  onClose: () => void
}

export interface SessionListItem {
  id: string
  title: string
  isActive: boolean
  groupLabel: string
  isFirstOfGroup: boolean
}

/** 把分组拍平成可选中的行，供键盘导航与渲染共用 */
export function flattenGroups(groups: SessionGroup[], activeId: string): SessionListItem[] {
  const items: SessionListItem[] = []
  for (const group of groups) {
    group.sessions.forEach((session, index) => {
      items.push({
        id: session.id,
        title: displayTitle(session),
        isActive: session.id === activeId,
        groupLabel: group.label,
        isFirstOfGroup: index === 0,
      })
    })
  }
  return items
}

const VISIBLE_ROWS = 12

export function SessionList({ sessions, activeId, onSwitch, onCreate, onClose }: SessionListProps) {
  const items = flattenGroups(groupSessions(sessions), activeId)
  const initial = Math.max(
    0,
    items.findIndex((item) => item.isActive),
  )
  const [cursor, setCursor] = useState(initial)
  const clamped = Math.min(cursor, Math.max(0, items.length - 1))

  useKeyboard((key: KeyEvent) => {
    const name = key.name?.toLowerCase()

    if (key.ctrl && name === "l") {
      onClose()
      return
    }
    if (key.ctrl && name === "n") {
      onCreate()
      return
    }
    if (name === "escape") {
      onClose()
      return
    }
    if (name === "up") {
      setCursor((current) => Math.max(0, current - 1))
      return
    }
    if (name === "down") {
      setCursor((current) => Math.min(items.length - 1, current + 1))
      return
    }
    if (name === "return") {
      const target = items[clamped]
      if (target) onSwitch(target.id)
    }
  })

  const start = Math.max(
    0,
    Math.min(clamped - Math.floor(VISIBLE_ROWS / 2), items.length - VISIBLE_ROWS),
  )
  const visible = items.slice(start, start + VISIBLE_ROWS)

  return (
    <box
      border
      borderColor="#7aa2f7"
      title="会话列表"
      style={{ flexShrink: 0, flexDirection: "column", paddingLeft: 1, paddingRight: 1 }}
    >
      {items.length === 0 ? <text fg="#6b6b6b" content="还没有任何会话" /> : null}
      {visible.map((item) => {
        const selected = items[clamped]?.id === item.id
        return (
          <box key={item.id} style={{ flexDirection: "column" }}>
            {item.isFirstOfGroup ? <text fg="#6b6b6b" content={item.groupLabel} /> : null}
            <text
              fg={selected ? "#ffffff" : item.isActive ? "#9ece6a" : "#c0c0c0"}
              bg={selected ? "#3a3a4a" : undefined}
              content={`${item.isActive ? "● " : "○ "}${item.title}`}
            />
          </box>
        )
      })}
      <text fg="#6b6b6b" content="↑↓ 选择 · Enter 切换 · ^N 新建 · ^L 关闭" />
    </box>
  )
}
