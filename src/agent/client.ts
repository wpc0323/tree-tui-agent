import type { Config } from "../config"
import type { AssistantMessage, ChatMessage } from "../core/types"
import { chat, LlmError } from "./llm"
import type { ToolDefinition } from "./tools/types"

const SUMMARY_PROMPT = [
  "把下面的对话压缩成中文要点，供后续对话继续使用。",
  "保留：已确认的结论、用户的要求与偏好、改过的文件与关键代码要点、未完成的事项。",
  "丢弃：寒暄、重复内容、已被推翻的方案、工具的完整原始输出。",
  "只输出摘要正文，不要加任何前后缀。",
].join("")

export interface ChatClient {
  readonly config: Config
  send(messages: ChatMessage[], tools?: ToolDefinition[]): Promise<{ message: AssistantMessage }>
  summarize(transcript: string): Promise<string>
  /** 从端点的 /models 拉可用模型名，用于设置面板给用户挑 */
  listModels(): Promise<string[]>
}

export function createChatClient(config: Config): ChatClient {
  return {
    config,

    send: (messages, tools) => chat(config, messages, { tools }),

    async summarize(transcript) {
      const result = await chat(config, [
        { role: "system", content: SUMMARY_PROMPT },
        { role: "user", content: transcript },
      ])
      return result.message.content ?? ""
    },

    async listModels() {
      const url = `${config.baseUrl}/models`
      let response: Response
      try {
        response = await fetch(url, {
          headers: { authorization: `Bearer ${config.apiKey}` },
          signal: AbortSignal.timeout(config.timeoutMs),
        })
      } catch (error) {
        throw new LlmError(
          `无法连接 ${config.baseUrl}：${error instanceof Error ? error.message : String(error)}`,
        )
      }

      if (!response.ok) {
        throw new LlmError(`拉取模型列表失败（HTTP ${response.status}）。端点可能不支持 /models。`)
      }

      const body = (await response.json().catch(() => null)) as unknown
      return parseModelList(body)
    },
  }
}

/** 兼容两种常见形状：OpenAI 的 {data:[{id}]} 与部分网关的 {models:[...]} */
export function parseModelList(body: unknown): string[] {
  if (!body || typeof body !== "object") return []
  const record = body as Record<string, unknown>
  const data = Array.isArray(record.data)
    ? record.data
    : Array.isArray(record.models)
      ? record.models
      : []

  const names = data
    .map((item) => {
      if (typeof item === "string") return item
      if (item && typeof item === "object") {
        const id = (item as Record<string, unknown>).id ?? (item as Record<string, unknown>).name
        return typeof id === "string" ? id : null
      }
      return null
    })
    .filter((name): name is string => Boolean(name))

  return [...new Set(names)].sort()
}
