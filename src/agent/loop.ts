import type { Session } from "../core/session"
import { estimateMessagesTokens } from "../core/tokens"
import type { AssistantMessage, ChatMessage } from "../core/types"
import type { Usage } from "./llm"
import type { ToolContext, ToolDefinition, ToolRegistry } from "./tools/types"

export type TurnSend = (
  messages: ChatMessage[],
  tools?: ToolDefinition[],
) => Promise<{ message: AssistantMessage; usage?: Usage }>

/** 把对话压缩成一段文字。由调用方注入（默认实现走模型），便于测试替换 */
export type TurnSummarize = (transcript: string) => Promise<string>

export class ToolLoopError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "ToolLoopError"
  }
}

export interface RunTurnOptions {
  session: Session
  send: TurnSend
  tools: ToolRegistry
  context: ToolContext
  systemPrompt?: string
  /** 单回合最多几轮模型调用，防止模型无限调工具 */
  maxRounds?: number
  /** 每次往会话里写入后回调，供界面刷新 */
  onUpdate?: () => void
  /** 上下文上限（估算 token）。与 summarize 同时提供才会触发压缩 */
  contextLimitTokens?: number
  summarize?: TurnSummarize
  /** 每次模型调用的用量，用于界面统计缓存命中与累计消耗 */
  onUsage?: (usage: Usage) => void
}

const DEFAULT_MAX_ROUNDS = 8
/** 到上限的这个比例就开始压缩，留出余量给本次回复 */
const COMPACT_TRIGGER_RATIO = 0.8

/**
 * 跑完一个回合：调用模型 → 若有 tool_calls 则执行并回填 → 再调用，直到模型不再要工具。
 *
 * 所有写入都发生在 session 上（消息即历史），不额外维护旁挂状态。
 * 上下文过大时先追加一个压缩节点，再按压缩后的上下文发起请求。
 */
export async function runTurn(options: RunTurnOptions): Promise<void> {
  const { session, send, tools, context, systemPrompt, onUpdate } = options
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS

  for (let round = 0; round < maxRounds; round += 1) {
    await maybeCompact(options)

    const response = await send(session.buildContext(systemPrompt), tools.definitions)
    if (response.usage) options.onUsage?.(response.usage)
    session.append(response.message)
    onUpdate?.()

    const calls = response.message.tool_calls ?? []
    if (calls.length === 0) return

    for (const call of calls) {
      session.append(await tools.run(call, context))
      onUpdate?.()
    }
  }

  throw new ToolLoopError(
    `模型连续 ${maxRounds} 轮都在请求工具，已停止以防火循环。可以调大上限，或检查工具是否总在报错。`,
  )
}

/**
 * 上下文超过阈值时压缩。
 * 摘要喂的是「当前上下文」而不是原始全量历史——这样对已压缩过的历史再次压缩时，摘要会自然叠加。
 */
async function maybeCompact(options: RunTurnOptions): Promise<void> {
  const { session, summarize, contextLimitTokens, systemPrompt, onUpdate } = options
  if (!summarize || !contextLimitTokens) return

  const messages = session.buildContext(systemPrompt)
  if (estimateMessagesTokens(messages) < contextLimitTokens * COMPACT_TRIGGER_RATIO) return

  const summary = await summarize(toTranscript(messages))
  session.appendCompaction(summary)
  onUpdate?.()
}

/** 把上下文转成纯文本交给摘要器；system prompt 不参与，它每次都会重新加上 */
export function toTranscript(messages: ChatMessage[]): string {
  return messages
    .filter((message) => message.role !== "system")
    .map((message) => {
      const body =
        message.role === "assistant" && message.content === null
          ? `(调用工具 ${message.tool_calls?.map((call) => call.function.name).join(", ") ?? ""})`
          : message.content
      const label = message.role === "tool" ? "工具结果" : message.role
      return `【${label}】${body ?? ""}`
    })
    .join("\n\n")
}
