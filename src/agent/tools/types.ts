import type { ToolCall, ToolMessage } from "../../core/types"
import type { RiskAssessment, RiskEvaluator } from "../danger"

export interface ConfirmRequest {
  kind: "command" | "file-write"
  /** 展示给用户的一句话 */
  title: string
  /** 补充信息，例如工作目录、影响范围 */
  detail?: string
  /** unified diff 文本，有则界面渲染成 diff 视图 */
  preview?: string
  /** 危险度评估，供界面决定配色与措辞 */
  risk?: RiskAssessment
}

export interface ToolContext {
  /** 工作目录。所有路径解析都必须经沙箱校验，不得越出此地 */
  root: string
  /**
   * 执行前向用户申请确认。未提供时按「拒绝」处理——
   * 危险操作的默认值必须是拒绝，不能因为忘了接线就默默放行。
   */
  approve?: (request: ConfirmRequest) => Promise<boolean>
  /**
   * 风险评级器。未提供时使用内置默认（默认开启）——
   * 提示能力忘了接线也不该直接失效。
   */
  risk?: RiskEvaluator
}

/** OpenAI 的 function 工具声明形状，直接塞进请求体的 tools 字段 */
export interface ToolDefinition {
  type: "function"
  function: {
    name: string
    description: string
    parameters: Record<string, unknown>
  }
}

export interface Tool {
  name: string
  description: string
  /** JSON Schema */
  parameters: Record<string, unknown>
  /** 返回给模型的文本。抛出的异常会被注册表转成错误文本回填，不会中断循环 */
  execute(args: Record<string, unknown>, context: ToolContext): Promise<string>
}

export class ToolRegistry {
  readonly #tools = new Map<string, Tool>()

  constructor(tools: Tool[]) {
    for (const tool of tools) this.#tools.set(tool.name, tool)
  }

  get definitions(): ToolDefinition[] {
    return [...this.#tools.values()].map((tool) => ({
      type: "function",
      function: {
        name: tool.name,
        description: tool.description,
        parameters: tool.parameters,
      },
    }))
  }

  get names(): string[] {
    return [...this.#tools.keys()]
  }

  /**
   * 执行一次工具调用。
   * 任何失败都转成 role: "tool" 的错误文本回填给模型——让模型自己重试或换路，
   * 而不是把整个回合打断。
   */
  async run(call: ToolCall, context: ToolContext): Promise<ToolMessage> {
    const tool = this.#tools.get(call.function.name)
    if (!tool) {
      return toolMessage(
        call.id,
        `错误：没有名为 ${call.function.name} 的工具。可用工具：${this.names.join(", ") || "(无)"}。`,
      )
    }

    let args: Record<string, unknown>
    try {
      const parsed = JSON.parse(call.function.arguments || "{}")
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        throw new Error("参数必须是 JSON 对象")
      }
      args = parsed as Record<string, unknown>
    } catch (error) {
      return toolMessage(
        call.id,
        `错误：参数不是合法的 JSON 对象（${error instanceof Error ? error.message : String(error)}）。原始参数：${call.function.arguments.slice(0, 200)}`,
      )
    }

    try {
      return toolMessage(call.id, await tool.execute(args, context))
    } catch (error) {
      return toolMessage(call.id, `错误：${error instanceof Error ? error.message : String(error)}`)
    }
  }
}

function toolMessage(toolCallId: string, content: string): ToolMessage {
  return { role: "tool", tool_call_id: toolCallId, content }
}
