import { describe, expect, it } from "bun:test"
import { formatUsage, type UsageTotals } from "../src/app"

const empty: UsageTotals = { prompt: 0, completion: 0, cacheHit: 0, cacheMiss: 0, reported: 0 }

describe("用量显示", () => {
  it("没调用过时显示 0 与未知命中率", () => {
    expect(formatUsage(empty)).toBe("↑0 · 缓存 —")
  })

  it("累计输入输出并算出命中率", () => {
    const totals: UsageTotals = {
      prompt: 1000,
      completion: 250,
      cacheHit: 400,
      cacheMiss: 600,
      reported: 2,
    }
    expect(formatUsage(totals)).toBe("↑1250 · 缓存 40%")
  })

  it("端点不报缓存时命中率显示为 —", () => {
    const totals: UsageTotals = {
      prompt: 300,
      completion: 20,
      cacheHit: 0,
      cacheMiss: 0,
      reported: 0,
    }
    expect(formatUsage(totals)).toBe("↑320 · 缓存 —")
  })
})
