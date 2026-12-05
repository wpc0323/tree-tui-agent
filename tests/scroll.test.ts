import { describe, expect, it } from "bun:test"
import { ensureVisibleCentered, rowHeights } from "../src/ui/scroll"

const base = { viewport: 20, maxScroll: 100 }

describe("视口中带跟随", () => {
  it("选中行在中带内时不动，避免抖动", () => {
    // 中带 = [5, 15]，行在 8..9 之间
    expect(ensureVisibleCentered({ ...base, offset: 8, rowHeight: 1, scrollTop: 0 })).toBe(0)
  })

  it("选中行跑到下边界之外时，把它挪到中间", () => {
    // offset 18 已越出 15 → 目标 = 18 - 10 + 0.5 ≈ 9
    expect(ensureVisibleCentered({ ...base, offset: 18, rowHeight: 1, scrollTop: 0 })).toBe(9)
  })

  it("选中行在上边界之外时也居中", () => {
    // scrollTop=30 → 中带 [35,45]，offset 20 在上方；目标 = 20-10+0.5 ≈ 11
    expect(ensureVisibleCentered({ ...base, offset: 20, rowHeight: 1, scrollTop: 30 })).toBe(11)
  })

  it("不会滚到负值", () => {
    expect(ensureVisibleCentered({ ...base, offset: 1, rowHeight: 1, scrollTop: 50 })).toBe(0)
  })

  it("不会超过最大滚动位置", () => {
    const result = ensureVisibleCentered({
      ...base,
      offset: 200,
      rowHeight: 1,
      scrollTop: 0,
      maxScroll: 12,
    })
    expect(result).toBe(12)
  })

  it("展开正文的行更高，居中时按行高补偿", () => {
    const single = ensureVisibleCentered({ ...base, offset: 18, rowHeight: 1, scrollTop: 0 })
    const tall = ensureVisibleCentered({ ...base, offset: 18, rowHeight: 3, scrollTop: 0 })
    expect(tall).toBeGreaterThan(single)
  })

  it("视口高度为 0 时不计算，保持原位置", () => {
    expect(
      ensureVisibleCentered({ ...base, offset: 50, rowHeight: 1, scrollTop: 7, viewport: 0 }),
    ).toBe(7)
  })
})

describe("行高计算", () => {
  const rows = [
    { id: "a", hasChildren: true, collapsed: false, preview: "正文" },
    { id: "b", hasChildren: false, collapsed: false, preview: "正文" },
  ]

  it("选中行计入正文，展开的行计入竖线", () => {
    expect(rowHeights(rows, "a")).toEqual([3, 1])
    expect(rowHeights(rows, "b")).toEqual([2, 2])
  })

  it("折叠后不再有竖线", () => {
    const first = rows[0] as (typeof rows)[number]
    const collapsed = [{ ...first, collapsed: true }]
    expect(rowHeights(collapsed, null)).toEqual([1])
  })
})
