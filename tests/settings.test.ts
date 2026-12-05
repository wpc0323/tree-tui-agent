import { describe, expect, it } from "bun:test"
import { parseModelList } from "../src/agent/client"
import type { Config } from "../src/config"
import { applySettings, parseSettings } from "../src/storage/settings"

const base: Config = {
  baseUrl: "https://env.example.com/v1",
  apiKey: "sk-from-env",
  model: "env-model",
  timeoutMs: 5000,
  contextLimitTokens: 32_000,
}

describe("设置覆盖 .env", () => {
  it("没有设置时原样返回", () => {
    expect(applySettings(base, null)).toEqual(base)
  })

  it("设置里的字段优先，未设置的回落到 .env", () => {
    const merged = applySettings(base, { model: "ui-model" })
    expect(merged.model).toBe("ui-model")
    expect(merged.apiKey).toBe("sk-from-env")
    expect(merged.baseUrl).toBe("https://env.example.com/v1")
  })

  it("端点结尾斜杠会被去掉，避免拼出 //models", () => {
    const merged = applySettings(base, { baseUrl: "https://api.deepseek.com///" })
    expect(merged.baseUrl).toBe("https://api.deepseek.com")
  })

  it("空白值不覆盖已有配置", () => {
    const merged = applySettings(base, { model: "   ", apiKey: "" })
    expect(merged.model).toBe("env-model")
    expect(merged.apiKey).toBe("sk-from-env")
  })
})

describe("设置文件校验", () => {
  it("接受合法字段", () => {
    expect(parseSettings({ model: "m", thinking: "disabled" })).toEqual({
      model: "m",
      thinking: "disabled",
    })
  })

  it("根节点不是对象时报错", () => {
    expect(() => parseSettings([])).toThrow(/必须是对象/)
  })

  it("字段类型不对时报错", () => {
    expect(() => parseSettings({ model: 1 })).toThrow(/model/)
    expect(() => parseSettings({ thinking: "on" })).toThrow(/thinking/)
  })
})

describe("模型列表解析", () => {
  it("解析 OpenAI 形状的 data[].id", () => {
    expect(parseModelList({ data: [{ id: "b-model" }, { id: "a-model" }] })).toEqual([
      "a-model",
      "b-model",
    ])
  })

  it('解析部分网关的 models: ["名字"]', () => {
    expect(parseModelList({ models: ["z", "a"] })).toEqual(["a", "z"])
  })

  it("去重并忽略无法识别的条目", () => {
    expect(parseModelList({ data: [{ id: "a" }, { id: "a" }, { name: "b" }, 42] })).toEqual([
      "a",
      "b",
    ])
  })

  it("形状不认识时返回空数组，而不是抛错", () => {
    expect(parseModelList(null)).toEqual([])
    expect(parseModelList({ data: "oops" })).toEqual([])
  })
})
