import type { Session } from "../core/session"
import type { AssistantMessage, ChatMessage } from "../core/types"
import type { ToolContext, ToolDefinition, ToolRegistry } from "./tools/types"

export type TurnSend = (
  messages: ChatMessage[],
  tools?: ToolDefinition[],
) => Promise<{ message: AssistantMessage }>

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
}

const DEFAULT_MAX_ROUNDS = 8

/**
 * 跑完一个回合：调用模型 → 若有 tool_calls 则执行并回填 → 再调用，直到模型不再要工具。
 *
 * 所有写入都发生在 session 上（消息即历史），不额外维护旁挂状态。
 */
export async function runTurn(options: RunTurnOptions): Promise<void> {
  const { session, send, tools, context, systemPrompt, onUpdate } = options
  const maxRounds = options.maxRounds ?? DEFAULT_MAX_ROUNDS

  for (let round = 0; round < maxRounds; round += 1) {
    const response = await send(session.buildContext(systemPrompt), tools.definitions)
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
