/**
 * 消息结构遵循 OpenAI Chat Completions，不自定义平行体系。
 * 见 AGENTS.md 第 5 节。
 */

export type Role = "system" | "user" | "assistant" | "tool"

export interface FunctionCall {
  name: string
  /** 参数是 JSON 字符串，不是对象——这是 OpenAI 规范，别在这里提前 parse */
  arguments: string
}

export interface ToolCall {
  id: string
  type: "function"
  function: FunctionCall
}

export interface SystemMessage {
  role: "system"
  content: string
}

export interface UserMessage {
  role: "user"
  content: string
}

export interface AssistantMessage {
  role: "assistant"
  /** 只发起工具调用时，OpenAI 规范允许这里是 null */
  content: string | null
  tool_calls?: ToolCall[]
  /**
   * DeepSeek 等端点开启思考模式时会返回此字段。
   * 它不得回传给服务端，也不属于对话内容——不要把它塞进下一次请求的 messages。
   */
  reasoning_content?: string
}

export interface ToolMessage {
  role: "tool"
  content: string
  tool_call_id: string
}

export type ChatMessage = SystemMessage | UserMessage | AssistantMessage | ToolMessage
