import { describe, expect, it } from "bun:test"
import { ConfigError, loadConfig } from "../src/config"

const SECRET = "sk-sentinel-do-not-leak-0123456789"

const validEnv = {
  OPENAI_API_KEY: SECRET,
  OPENAI_MODEL: "test-model",
}

describe("loadConfig 正常路径", () => {
  it("读取三个必填项，并使用默认 baseUrl 与超时", () => {
    const config = loadConfig(validEnv)
    expect(config.apiKey).toBe(SECRET)
    expect(config.model).toBe("test-model")
    expect(config.baseUrl).toBe("https://api.openai.com/v1")
    expect(config.timeoutMs).toBe(120_000)
  })

  it("去掉 baseUrl 结尾的斜杠，避免拼出 //chat/completions", () => {
    const config = loadConfig({ ...validEnv, OPENAI_BASE_URL: "https://example.com/v1///" })
    expect(config.baseUrl).toBe("https://example.com/v1")
  })

  it("接受自定义超时", () => {
    const config = loadConfig({ ...validEnv, OPENAI_TIMEOUT_MS: "30000" })
    expect(config.timeoutMs).toBe(30_000)
  })

  it("忽略首尾空白", () => {
    const config = loadConfig({ ...validEnv, OPENAI_MODEL: "  test-model  " })
    expect(config.model).toBe("test-model")
  })
})

describe("loadConfig 校验失败", () => {
  it("缺少密钥时，错误信息点名变量并给出修复方向", () => {
    expect(() => loadConfig({ OPENAI_MODEL: "test-model" })).toThrow(ConfigError)
    expect(() => loadConfig({ OPENAI_MODEL: "test-model" })).toThrow(/OPENAI_API_KEY/)
    expect(() => loadConfig({ OPENAI_MODEL: "test-model" })).toThrow(/\.env/)
  })

  it("密钥是空白字符时按缺失处理", () => {
    expect(() => loadConfig({ OPENAI_API_KEY: "   ", OPENAI_MODEL: "test-model" })).toThrow(
      /OPENAI_API_KEY/,
    )
  })

  it("缺少模型名时，错误信息点名变量", () => {
    expect(() => loadConfig({ OPENAI_API_KEY: SECRET })).toThrow(/OPENAI_MODEL/)
  })

  it("baseUrl 不是合法 URL 时报错", () => {
    expect(() => loadConfig({ ...validEnv, OPENAI_BASE_URL: "api.example.com" })).toThrow(
      /不是合法 URL/,
    )
  })

  it("baseUrl 误填完整路径时给出针对性提示", () => {
    expect(() =>
      loadConfig({ ...validEnv, OPENAI_BASE_URL: "https://example.com/v1/chat/completions" }),
    ).toThrow(/不要包含 \/chat\/completions/)
  })

  it("baseUrl 协议不是 http(s) 时报错", () => {
    expect(() => loadConfig({ ...validEnv, OPENAI_BASE_URL: "ftp://example.com/v1" })).toThrow(
      /只支持 http\/https/,
    )
  })

  it("超时不是正整数时报错", () => {
    expect(() => loadConfig({ ...validEnv, OPENAI_TIMEOUT_MS: "0" })).toThrow(/OPENAI_TIMEOUT_MS/)
    expect(() => loadConfig({ ...validEnv, OPENAI_TIMEOUT_MS: "abc" })).toThrow(/OPENAI_TIMEOUT_MS/)
    expect(() => loadConfig({ ...validEnv, OPENAI_TIMEOUT_MS: "1.5" })).toThrow(/OPENAI_TIMEOUT_MS/)
  })
})

describe("loadConfig 思考模式开关", () => {
  it("未设置时不产生 thinking 字段（不向端点发送未知参数）", () => {
    expect(loadConfig(validEnv)).not.toHaveProperty("thinking")
  })

  it("接受 enabled / disabled，且不区分大小写与首尾空白", () => {
    expect(loadConfig({ ...validEnv, OPENAI_THINKING: "DISABLED" }).thinking).toBe("disabled")
    expect(loadConfig({ ...validEnv, OPENAI_THINKING: " enabled " }).thinking).toBe("enabled")
  })

  it("非法值时报错点名变量", () => {
    expect(() => loadConfig({ ...validEnv, OPENAI_THINKING: "on" })).toThrow(/OPENAI_THINKING/)
  })
})

describe("密钥不进错误信息", () => {
  const failingEnvs = [
    { OPENAI_API_KEY: SECRET, OPENAI_MODEL: "" },
    { OPENAI_API_KEY: SECRET, OPENAI_MODEL: "m", OPENAI_BASE_URL: "not-a-url" },
    { OPENAI_API_KEY: SECRET, OPENAI_MODEL: "m", OPENAI_BASE_URL: "ftp://x/y" },
    { OPENAI_API_KEY: SECRET, OPENAI_MODEL: "m", OPENAI_TIMEOUT_MS: "-1" },
  ]

  it.each(failingEnvs)("错误信息不含密钥值（场景 %#）", (env) => {
    let message = ""
    try {
      loadConfig(env)
    } catch (error) {
      message = error instanceof Error ? error.message : String(error)
    }
    expect(message).not.toBe("")
    expect(message).not.toContain(SECRET)
    expect(message).not.toContain("sk-sentinel")
  })
})
