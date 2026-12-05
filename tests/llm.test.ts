import { describe, expect, it } from "bun:test"
import { chat, LlmError } from "../src/agent/llm"
import type { Config } from "../src/config"
import type { ToolCall } from "../src/core/types"

const SECRET = "sk-sentinel-do-not-leak-0123456789"

const config: Config = {
  baseUrl: "https://api.example.com/v1",
  apiKey: SECRET,
  model: "test-model",
  timeoutMs: 5000,
  contextLimitTokens: 32_000,
}

interface Captured {
  url: string
  init: RequestInit
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  })
}

function capture(body: unknown, status = 200) {
  const calls: Captured[] = []
  const impl = (async (input: Parameters<typeof fetch>[0], init?: Parameters<typeof fetch>[1]) => {
    calls.push({ url: String(input), init: init ?? {} })
    return jsonResponse(body, status)
  }) as typeof fetch
  return { impl, calls }
}

function bodyOf(call: Captured): Record<string, unknown> {
  return JSON.parse(String(call.init.body))
}

describe("chat 请求构造", () => {
  it("拼接到 /chat/completions，并带上 Bearer 鉴权", async () => {
    const { impl, calls } = capture({
      choices: [{ message: { role: "assistant", content: "hi" } }],
    })
    await chat(config, [{ role: "user", content: "你好" }], { fetchImpl: impl })

    expect(calls).toHaveLength(1)
    const call = calls[0]
    if (!call) throw new Error("没有捕获到请求")
    expect(call.url).toBe("https://api.example.com/v1/chat/completions")
    expect((call.init.headers as Record<string, string>).authorization).toBe(`Bearer ${SECRET}`)
  })

  it("请求体带上 model、messages，且 stream 为 false", async () => {
    const { impl, calls } = capture({
      choices: [{ message: { role: "assistant", content: "hi" } }],
    })
    await chat(config, [{ role: "user", content: "你好" }], { fetchImpl: impl })

    const call = calls[0]
    if (!call) throw new Error("没有捕获到请求")
    const body = bodyOf(call)
    expect(body.model).toBe("test-model")
    expect(body.stream).toBe(false)
    expect(body.messages).toEqual([{ role: "user", content: "你好" }])
  })

  it("未配置 thinking 时不发送该字段（兼容严格校验的端点）", async () => {
    const { impl, calls } = capture({
      choices: [{ message: { role: "assistant", content: "hi" } }],
    })
    await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })

    const call = calls[0]
    if (!call) throw new Error("没有捕获到请求")
    expect(bodyOf(call)).not.toHaveProperty("thinking")
  })

  it("显式配置 thinking 时才发送", async () => {
    const { impl, calls } = capture({
      choices: [{ message: { role: "assistant", content: "hi" } }],
    })
    await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })
    expect(bodyOf(calls[0] as Captured)).not.toHaveProperty("thinking")

    const second = capture({ choices: [{ message: { role: "assistant", content: "hi" } }] })
    await chat({ ...config, thinking: "disabled" }, [{ role: "user", content: "hi" }], {
      fetchImpl: second.impl,
    })
    expect(bodyOf(second.calls[0] as Captured).thinking).toEqual({ type: "disabled" })
  })

  it("可选参数只在传入时出现", async () => {
    const { impl, calls } = capture({
      choices: [{ message: { role: "assistant", content: "hi" } }],
    })
    await chat(config, [{ role: "user", content: "hi" }], {
      fetchImpl: impl,
      temperature: 0,
      maxTokens: 32,
    })

    const body = bodyOf(calls[0] as Captured)
    expect(body.temperature).toBe(0)
    expect(body.max_tokens).toBe(32)
  })
})

describe("chat 响应解析", () => {
  it("取出文本内容", async () => {
    const { impl } = capture({
      choices: [{ message: { role: "assistant", content: "收到" }, finish_reason: "stop" }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    })
    const result = await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })

    expect(result.message.content).toBe("收到")
    expect(result.message.role).toBe("assistant")
    expect(result.finishReason).toBe("stop")
    expect(result.usage).toEqual({ promptTokens: 10, completionTokens: 2, totalTokens: 12 })
  })

  it("content 为 null 且带 tool_calls 时不报错，原样保留工具调用", async () => {
    const toolCalls: ToolCall[] = [
      { id: "call_1", type: "function", function: { name: "read_file", arguments: "{}" } },
    ]
    const { impl } = capture({
      choices: [{ message: { role: "assistant", content: null, tool_calls: toolCalls } }],
    })
    const result = await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })

    expect(result.message.content).toBeNull()
    expect(result.message.tool_calls).toEqual(toolCalls)
  })

  it("解析缓存命中/未命中 token（端点报告时才有）", async () => {
    const { impl } = capture({
      choices: [{ message: { role: "assistant", content: "ok" } }],
      usage: {
        prompt_tokens: 1000,
        completion_tokens: 20,
        total_tokens: 1020,
        prompt_cache_hit_tokens: 800,
        prompt_cache_miss_tokens: 200,
      },
    })
    const result = await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })

    expect(result.usage).toEqual({
      promptTokens: 1000,
      completionTokens: 20,
      totalTokens: 1020,
      cacheHitTokens: 800,
      cacheMissTokens: 200,
    })
  })

  it("端点不报缓存时，用量里不出现相关字段", async () => {
    const { impl } = capture({
      choices: [{ message: { role: "assistant", content: "ok" } }],
      usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
    })
    const result = await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })

    expect(result.usage).not.toHaveProperty("cacheHitTokens")
  })

  it("保留 reasoning_content，供调用方自行决定是否展示", async () => {
    const { impl } = capture({
      choices: [{ message: { role: "assistant", content: "答", reasoning_content: "想一想" } }],
    })
    const result = await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })

    expect(result.message.reasoning_content).toBe("想一想")
  })
})

describe("chat 错误处理", () => {
  it("401 时提示检查密钥，且不泄露密钥值", async () => {
    const { impl } = capture(
      { error: { message: "Incorrect API key provided", type: "invalid_request_error" } },
      401,
    )

    let message = ""
    try {
      await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })
    } catch (error) {
      expect(error).toBeInstanceOf(LlmError)
      message = (error as LlmError).message
    }
    expect(message).toContain("401")
    expect(message).toContain("OPENAI_API_KEY")
    expect(message).toContain("Incorrect API key provided")
    expect(message).not.toContain(SECRET)
  })

  it("404 时提示检查 baseUrl", async () => {
    const { impl } = capture({ error: { message: "Not Found" } }, 404)
    await expect(
      chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl }),
    ).rejects.toThrow(/OPENAI_BASE_URL/)
  })

  it("服务端指出模型名有问题时，错误里点出 OPENAI_MODEL", async () => {
    const { impl } = capture(
      { error: { message: "The supported API model names are a, b (request_id: x)" } },
      400,
    )
    await expect(
      chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl }),
    ).rejects.toThrow(/OPENAI_MODEL/)
  })

  it("响应不是 JSON 时报可读错误", async () => {
    const impl = (async () =>
      new Response("<html>502</html>", { status: 200 })) as unknown as typeof fetch
    await expect(
      chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl }),
    ).rejects.toThrow(/不是合法 JSON/)
  })

  it("缺少 choices 时指出端点可能不兼容", async () => {
    const { impl } = capture({ object: "list" })
    await expect(
      chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl }),
    ).rejects.toThrow(/choices\[0\]\.message/)
  })

  it("网络异常时报出目标地址，不泄露密钥", async () => {
    const impl = (async () => {
      throw new TypeError("fetch failed")
    }) as unknown as typeof fetch

    let message = ""
    try {
      await chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl })
    } catch (error) {
      message = (error as LlmError).message
    }
    expect(message).toContain("无法连接")
    expect(message).toContain("https://api.example.com/v1")
    expect(message).not.toContain(SECRET)
  })

  it("超时报出限定时间", async () => {
    const impl = (async () => {
      const error = new Error("aborted")
      error.name = "AbortError"
      throw error
    }) as unknown as typeof fetch

    await expect(
      chat(config, [{ role: "user", content: "hi" }], { fetchImpl: impl }),
    ).rejects.toThrow(/请求超时（5000 ms）/)
  })
})
