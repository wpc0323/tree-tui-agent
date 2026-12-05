import { describe, expect, it } from "bun:test"
import type { SessionSummary } from "../src/storage/db"
import { displayTitle, groupSessions } from "../src/storage/session-groups"

const DAY = 24 * 60 * 60 * 1000

function session(id: string, updatedAt: number, title = ""): SessionSummary {
  return { id, title, updatedAt, createdAt: updatedAt, nodeCount: 2 }
}

// 固定「现在」为某天中午，避免测试跑在午夜时分结果抖动
const now = new Date(2026, 11, 5, 12, 0, 0).getTime()
const todayStart = new Date(2026, 11, 5, 0, 0, 0).getTime()

describe("会话分组", () => {
  it("按今天 / 昨天 / 7 天内 / 30 天内 / 更早分组", () => {
    const groups = groupSessions(
      [
        session("a", now - DAY * 0.1),
        session("b", todayStart - DAY * 0.5),
        session("c", todayStart - DAY * 3),
        session("d", todayStart - DAY * 20),
        session("e", todayStart - DAY * 100),
      ],
      now,
    )

    expect(groups.map((group) => group.label)).toEqual([
      "今天",
      "昨天",
      "7 天内",
      "30 天内",
      "更早",
    ])
    expect(groups.map((group) => group.sessions.map((item) => item.id))).toEqual([
      ["a"],
      ["b"],
      ["c"],
      ["d"],
      ["e"],
    ])
  })

  it("空分组不出现", () => {
    const groups = groupSessions([session("a", now)], now)
    expect(groups).toHaveLength(1)
    expect(groups[0]?.label).toBe("今天")
  })

  it("用日历日划分，不是 24 小时窗口", () => {
    // 今天 00:30 的消息算「今天」，而不是因为「不到 24 小时」被归到别处；
    // 昨天 23:30 算「昨天」，即便只差一小时
    const groups = groupSessions(
      [
        session("early", todayStart + 30 * 60 * 1000),
        session("late-yesterday", todayStart - 30 * 60 * 1000),
      ],
      now,
    )
    expect(groups[0]?.sessions.map((item) => item.id)).toEqual(["early"])
    expect(groups[1]?.sessions.map((item) => item.id)).toEqual(["late-yesterday"])
  })

  it("空列表返回空数组", () => {
    expect(groupSessions([], now)).toEqual([])
  })

  it("没有标题的会话显示占位文案", () => {
    expect(displayTitle(session("a", now))).toBe("(空会话)")
    expect(displayTitle(session("b", now, "重构 utils"))).toBe("重构 utils")
  })
})
