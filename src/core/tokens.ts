import type { ChatMessage } from "./types"

/**
 * 粗略的 token 估算。
 *
 * 不引分词器：不同端点的分词规则不同，引一个只对某个模型准确的分词器反而制造错觉。
 * 这里按字符数保守估计（中日韩字符约 1 char ≈ 1 token，英文约 4 char ≈ 1 token），
 * 取 2 作为除数，宁可高估——压缩早一点发生，比撞上服务端 400 好。
 */
const CHARS_PER_TOKEN = 2

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN)
}

export function estimateMessagesTokens(messages: ChatMessage[]): number {
  // 每条消息有固定开销（角色、分隔符），按 4 个 token 计
  return messages.reduce((sum, message) => sum + estimateTokens(contentOf(message)) + 4, 0)
}

function contentOf(message: ChatMessage): string {
  if (message.role === "tool") return message.content
  if (message.role === "assistant" && message.content === null) {
    return message.tool_calls?.map((call) => call.function.arguments).join("") ?? ""
  }
  return message.content ?? ""
}
