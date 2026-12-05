import { describe, expect, it } from "bun:test"
import { countChanges, unifiedDiff } from "../src/core/diff"

const opts = { path: "note.txt" }

function hunkCount(patch: string): number {
  return patch.split("\n").filter((line) => line.startsWith("@@")).length
}

describe("unifiedDiff", () => {
  it("内容相同时返回空字符串", () => {
    expect(unifiedDiff("一样\n", "一样\n", opts)).toBe("")
  })

  it("单行修改产生一个 hunk，带正负号", () => {
    const patch = unifiedDiff("a\nb\nc\n", "a\nB\nc\n", opts)
    expect(patch).toContain("--- a/note.txt")
    expect(patch).toContain("+++ b/note.txt")
    expect(patch).toContain("@@ -1,3 +1,3 @@")
    expect(patch).toContain("-b")
    expect(patch).toContain("+B")
    // 未改动的行作为上下文保留，前缀是空格
    expect(patch).toContain(" a")
    expect(patch).toContain(" c")
  })

  it("新增文件（旧内容为空）全部是 + 行", () => {
    const patch = unifiedDiff("", "第一行\n第二行\n", opts)
    expect(patch).toContain("@@ -0,0 +1,2 @@")
    expect(countChanges(patch)).toEqual({ added: 2, removed: 0 })
  })

  it("删除整段内容全部是 - 行", () => {
    const patch = unifiedDiff("x\ny\n", "", opts)
    expect(countChanges(patch)).toEqual({ added: 0, removed: 2 })
  })

  it("相距很远的改动拆成多个 hunk", () => {
    const before = Array.from({ length: 40 }, (_, i) => `line${i}`).join("\n")
    const after = before.replace("line1", "LINE1").replace("line30", "LINE30")
    const patch = unifiedDiff(before, after, opts)
    expect(hunkCount(patch)).toBe(2)
  })

  it("相邻改动合并进同一个 hunk", () => {
    const before = "a\nb\nc\nd\n"
    const after = "a\nB\nC\nd\n"
    const patch = unifiedDiff(before, after, opts)
    expect(hunkCount(patch)).toBe(1)
  })

  it("行数统计忽略文件头", () => {
    const patch = unifiedDiff("a\nb\n", "a\nc\nb\n", opts)
    expect(countChanges(patch)).toEqual({ added: 1, removed: 0 })
  })

  it("超过上限时退化为整文件替换，但仍是合法 patch", () => {
    const big = Array.from({ length: 60 }, (_, i) => `旧${i}`).join("\n")
    const next = Array.from({ length: 60 }, (_, i) => `新${i}`).join("\n")
    const patch = unifiedDiff(big, next, { ...opts, maxCells: 100 })
    expect(patch).toContain("@@ -1,60 +1,60 @@")
    expect(countChanges(patch)).toEqual({ added: 60, removed: 60 })
  })

  it("hunk 头里的行号能对上原文件位置", () => {
    const before = Array.from({ length: 20 }, (_, i) => `l${i + 1}`).join("\n")
    const after = before.replace("l15", "L15")
    const patch = unifiedDiff(before, after, opts)
    // 第 15 行，带 3 行上下文 → 从 12 行开始
    expect(patch).toContain("@@ -12,7 +12,7 @@")
  })
})
