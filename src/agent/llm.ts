import type { Config } from "../config"
import type { AssistantMessage, ChatMessage } from "../core/types"
import type { ToolDefinition } from "./tools/types"

export interface Usage {
  promptTokens: number
  completionTokens: number
  totalTokens: number
  /** 命中缓存的前缀 token（DeepSeek 等端点提供）；缺省表示端点未报告 */
  cacheHitTokens?: number
  cacheMissTokens?: number
}

export interface ChatResponse {
  /** 直接就是 OpenAI 形状的 assistant 消息，便于后续原样追加进 messages */
  message: AssistantMessage
  usage?: Usage
  finishReason?: string
}

/** 请求层面可预期的失败。message 面向用户，且绝不含密钥。 */
export class LlmError extends Error {
  readonly status?: number

  constructor(message: string, status?: number) {
    super(message)
    this.name = "LlmError"
    this.status = status
  }
}

export interface ChatOptions {
  /** 测试注入用。默认全局 fetch */
  fetchImpl?: typeof fetch
  /** 默认用配置里的 timeoutMs 自动超时 */
  signal?: AbortSignal
  temperature?: number
  maxTokens?: number
  /** OpenAI function 工具声明；为空时不发送 tools 字段 */
  tools?: ToolDefinition[]
}

interface OpenAiErrorBody {
  error?: { message?: string; type?: string }
}

function buildRequestBody(config: Config, messages: ChatMessage[], options: ChatOptions) {
  return {
    model: config.model,
    messages,
    stream: false,
    // thinking 是 DeepSeek 的扩展字段：只有显式配置时才发送，
    // 以免严格校验的兼容端点因为未知字段拒绝请求。
    ...(config.thinking ? { thinking: { type: config.thinking } } : {}),
    ...(options.temperature !== undefined ? { temperature: options.temperature } : {}),
    ...(options.maxTokens !== undefined ? { max_tokens: options.maxTokens } : {}),
    ...(options.tools && options.tools.length > 0
      ? { tools: options.tools, tool_choice: "auto" as const }
      : {}),
  }
}

function explainStatus(status: number, serverMessage: string): string {
  if (status === 401 || status === 403) {
    return `鉴权失败（HTTP ${status}）：检查 .env 里的 OPENAI_API_KEY 是否有效、是否属于该端点。服务端信息：${serverMessage}`
  }
  if (status === 404) {
    return `端点不存在（HTTP 404）：检查 OPENAI_BASE_URL 是否写错。常见错误是带了 /chat/completions，或漏了 /v1。服务端信息：${serverMessage}`
  }
  if (status === 429) {
    return `触发限流或余额不足（HTTP 429）：服务端信息：${serverMessage}`
  }
  if (/model/i.test(serverMessage)) {
    return `模型不可用（HTTP ${status}）：检查 OPENAI_MODEL 是否为该端点支持的名称。服务端信息：${serverMessage}`
  }
  return `模型请求失败（HTTP ${status}）：${serverMessage}`
}

async function readErrorBody(response: Response): Promise<string> {
  const text = await response.text().catch(() => "")
  if (!text) return "(无响应体)"
  try {
    const body = JSON.parse(text) as OpenAiErrorBody
    return body.error?.message?.trim() || text.slice(0, 300)
  } catch {
    return text.slice(0, 300)
  }
}

/**
 * 发一次非流式对话请求。
 * 只依赖 OpenAI 规范里最稳定的部分：choices[0].message。
 */
export async function chat(
  config: Config,
  messages: ChatMessage[],
  options: ChatOptions = {},
): Promise<ChatResponse> {
  const doFetch = options.fetchImpl ?? fetch
  const url = `${config.baseUrl}/chat/completions`
  const signal = options.signal ?? AbortSignal.timeout(config.timeoutMs)

  let response: Response
  try {
    response = await doFetch(url, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${config.apiKey}`,
      },
      body: JSON.stringify(buildRequestBody(config, messages, options)),
      signal,
    })
  } catch (error) {
    if (error instanceof Error && error.name === "AbortError") {
      throw new LlmError(
        `请求超时（${config.timeoutMs} ms）：${config.baseUrl} 未在限定时间内响应。`,
      )
    }
    const reason = error instanceof Error ? error.message : String(error)
    throw new LlmError(`无法连接到 ${config.baseUrl}：${reason}`)
  }

  if (!response.ok) {
    throw new LlmError(
      explainStatus(response.status, await readErrorBody(response)),
      response.status,
    )
  }

  let body: unknown
  try {
    body = await response.json()
  } catch {
    throw new LlmError("模型返回的不是合法 JSON，无法解析响应。")
  }

  const payload = body as {
    choices?: { message?: AssistantMessage; finish_reason?: string }[]
    usage?: {
      prompt_tokens?: number
      completion_tokens?: number
      total_tokens?: number
      prompt_cache_hit_tokens?: number
      prompt_cache_miss_tokens?: number
    }
  }

  const choice = payload.choices?.[0]
  if (!choice?.message) {
    throw new LlmError("模型响应里没有 choices[0].message，端点可能不兼容 OpenAI 格式。")
  }

  const usage = payload.usage
    ? {
        promptTokens: payload.usage.prompt_tokens ?? 0,
        completionTokens: payload.usage.completion_tokens ?? 0,
        totalTokens: payload.usage.total_tokens ?? 0,
        ...(payload.usage.prompt_cache_hit_tokens !== undefined
          ? { cacheHitTokens: payload.usage.prompt_cache_hit_tokens }
          : {}),
        ...(payload.usage.prompt_cache_miss_tokens !== undefined
          ? { cacheMissTokens: payload.usage.prompt_cache_miss_tokens }
          : {}),
      }
    : undefined

  return {
    message: {
      role: "assistant",
      content: choice.message.content ?? null,
      ...(choice.message.tool_calls ? { tool_calls: choice.message.tool_calls } : {}),
      ...(choice.message.reasoning_content
        ? { reasoning_content: choice.message.reasoning_content }
        : {}),
    },
    ...(usage ? { usage } : {}),
    ...(choice.finish_reason ? { finishReason: choice.finish_reason } : {}),
  }
}
