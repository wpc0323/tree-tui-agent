import type { SessionSummary } from "../storage/db"

export interface SessionGroup {
  label: string
  sessions: SessionSummary[]
}

const DAY = 24 * 60 * 60 * 1000

/**
 * 按「最近使用时间」分组，规则与常见的会话列表一致：
 * 今天 / 昨天 / 7 天内 / 30 天内 / 更早。
 *
 * 用日历日而不是 24 小时窗口——凌晨看到的「昨天」应该就是日历上的昨天。
 */
export function groupSessions(sessions: SessionSummary[], now = Date.now()): SessionGroup[] {
  const startOfToday = startOfDay(now)
  const startOfYesterday = startOfToday - DAY

  const groups: SessionGroup[] = [
    { label: "今天", sessions: [] },
    { label: "昨天", sessions: [] },
    { label: "7 天内", sessions: [] },
    { label: "30 天内", sessions: [] },
    { label: "更早", sessions: [] },
  ]

  for (const session of sessions) {
    const at = session.updatedAt
    if (at >= startOfToday) groups[0]?.sessions.push(session)
    else if (at >= startOfYesterday) groups[1]?.sessions.push(session)
    else if (at >= startOfToday - 7 * DAY) groups[2]?.sessions.push(session)
    else if (at >= startOfToday - 30 * DAY) groups[3]?.sessions.push(session)
    else groups[4]?.sessions.push(session)
  }

  return groups.filter((group) => group.sessions.length > 0)
}

function startOfDay(timestamp: number): number {
  const date = new Date(timestamp)
  date.setHours(0, 0, 0, 0)
  return date.getTime()
}

/** 列表里显示的名字：没有标题就用第一条消息的占位 */
export function displayTitle(session: SessionSummary): string {
  const title = session.title.trim()
  return title || "(空会话)"
}
