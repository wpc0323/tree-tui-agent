import type { ChatMessage } from "../core/types"

const COLORS: Record<ChatMessage["role"], string> = {
  system: "#7a7a7a",
  user: "#4a9eff",
  assistant: "#9ece6a",
  tool: "#e0af68",
}

const LABELS: Record<ChatMessage["role"], string> = {
  system: "system",
  user: "你",
  assistant: "助手",
  tool: "工具",
}

export interface ChatItem {
  /** 用节点 id 做 React key：消息顺序会随分支切换而变，索引做 key 会导致错位复用 */
  id: string
  message: ChatMessage
  /** 压缩节点单独着色，提醒用户上面那段已经被摘要替换 */
  kind?: "message" | "compaction"
}

export interface ChatPaneProps {
  items: ChatItem[]
  /** 等待模型时的提示，为空则不显示 */
  pending?: string
}

export function ChatPane({ items, pending }: ChatPaneProps) {
  if (items.length === 0 && !pending) {
    return (
      <box style={{ paddingLeft: 1, paddingTop: 1 }}>
        <text fg="#6b6b6b" content="输入一句话开始。这里是多轮对话区。" />
      </box>
    )
  }

  return (
    <box style={{ flexDirection: "column", paddingLeft: 1, paddingRight: 1 }}>
      {items.map((item) => (
        <box key={item.id} style={{ flexDirection: "column", marginBottom: 1 }}>
          <text
            fg={item.kind === "compaction" ? "#bb9af7" : COLORS[item.message.role]}
            content={item.kind === "compaction" ? "摘要" : LABELS[item.message.role]}
          />
          <text content={renderBody(item.message)} />
        </box>
      ))}
      {pending ? <text fg="#e0af68" content={pending} /> : null}
    </box>
  )
}

const TOOL_PREVIEW_LINES = 6

function renderBody(message: ChatMessage): string {
  if (message.role === "assistant") {
    if (message.content === null) {
      const detail = message.tool_calls
        ?.map((call) => `${call.function.name}(${clipArgs(call.function.arguments)})`)
        .join("  ")
      return detail ? `调用工具：${detail}` : "(无内容)"
    }
    return message.content
  }
  if (message.role === "tool") {
    return clipToolOutput(message.content)
  }
  return message.content
}

function clipArgs(raw: string): string {
  const flat = raw.replace(/\s+/g, " ").trim()
  return flat.length > 40 ? `${flat.slice(0, 40)}…` : flat
}

/** 工具结果可能很长，界面上只给预览，避免把对话挤没 */
function clipToolOutput(content: string): string {
  const lines = content.split("\n")
  if (lines.length <= TOOL_PREVIEW_LINES) return content
  const head = lines.slice(0, TOOL_PREVIEW_LINES).join("\n")
  return `${head}\n…（共 ${lines.length} 行，已折叠）`
}
