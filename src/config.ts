const DEFAULT_BASE_URL = "https://api.openai.com/v1"
const DEFAULT_TIMEOUT_MS = 120_000
const DEFAULT_CONTEXT_LIMIT = 32_000

export interface Config {
  /** OpenAI 兼容端点，已去掉结尾斜杠 */
  readonly baseUrl: string
  /** 密钥。任何错误信息、日志、界面都不得回显此值 */
  readonly apiKey: string
  readonly model: string
  readonly timeoutMs: number
  /**
   * 思考模式。未设置时不发送该字段——它是 DeepSeek 的扩展，
   * 严格校验的兼容端点收到未知字段可能直接 400。
   */
  readonly thinking?: "enabled" | "disabled"
  /** 上下文上限（token，估算值）。超过 80% 触发压缩 */
  readonly contextLimitTokens: number
}

/**
 * 配置错误。message 面向用户，必须能指出「缺什么、怎么补」，
 * 并且绝不允许包含密钥的值。
 */
export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ConfigError"
  }
}

type Env = Record<string, string | undefined>

function required(env: Env, key: string, hint: string): string {
  const raw = env[key]?.trim()
  if (!raw) {
    throw new ConfigError(`缺少必填环境变量 ${key}。${hint}`)
  }
  return raw
}

function parseBaseUrl(raw: string | undefined): string {
  const value = raw?.trim()
  if (!value) return DEFAULT_BASE_URL

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new ConfigError(`OPENAI_BASE_URL 不是合法 URL：${value}。示例：${DEFAULT_BASE_URL}`)
  }

  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new ConfigError(`OPENAI_BASE_URL 只支持 http/https，当前是 ${url.protocol}`)
  }

  const normalized = value.replace(/\/+$/, "")
  if (normalized.endsWith("/chat/completions")) {
    throw new ConfigError(
      "OPENAI_BASE_URL 只需写到版本前缀（如 /v1），不要包含 /chat/completions——路径由程序拼接。",
    )
  }
  return normalized
}

function parseTimeout(raw: string | undefined): number {
  const value = raw?.trim()
  if (!value) return DEFAULT_TIMEOUT_MS
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ConfigError("OPENAI_TIMEOUT_MS 必须是正整数（毫秒），例如 120000。")
  }
  return parsed
}

function parseContextLimit(raw: string | undefined): number {
  const value = raw?.trim()
  if (!value) return DEFAULT_CONTEXT_LIMIT
  const parsed = Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0) {
    throw new ConfigError("OPENAI_CONTEXT_LIMIT 必须是正整数（token 估算值），例如 32000。")
  }
  return parsed
}

function parseThinking(raw: string | undefined): "enabled" | "disabled" | undefined {
  const value = raw?.trim().toLowerCase()
  if (!value) return undefined
  if (value === "enabled" || value === "disabled") return value
  throw new ConfigError("OPENAI_THINKING 只能是 enabled 或 disabled，留空表示不发送该参数。")
}

/**
 * 从环境变量读取模型接入配置。
 * env 参数可用于测试注入；默认读 process.env（Bun 会自动加载 .env）。
 */
export function loadConfig(env: Env = process.env): Config {
  const apiKey = required(
    env,
    "OPENAI_API_KEY",
    "在 .env 里设置，可参考 .env.example。不要把密钥写进代码或提交到仓库。",
  )
  const model = required(env, "OPENAI_MODEL", "在 .env 里设置，填你的端点支持的模型名。")
  const baseUrl = parseBaseUrl(env.OPENAI_BASE_URL)
  const timeoutMs = parseTimeout(env.OPENAI_TIMEOUT_MS)
  const thinking = parseThinking(env.OPENAI_THINKING)
  const contextLimitTokens = parseContextLimit(env.OPENAI_CONTEXT_LIMIT)

  return {
    baseUrl,
    apiKey,
    model,
    timeoutMs,
    contextLimitTokens,
    ...(thinking ? { thinking } : {}),
  }
}
