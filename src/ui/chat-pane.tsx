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
          <text fg={COLORS[item.message.role]} content={LABELS[item.message.role]} />
          <text content={renderBody(item.message)} />
        </box>
      ))}
      {pending ? <text fg="#e0af68" content={pending} /> : null}
    </box>
  )
}

function renderBody(message: ChatMessage): string {
  if (message.role === "assistant") {
    if (message.content === null) {
      const names = message.tool_calls?.map((call) => call.function.name).join(", ")
      return names ? `(调用工具：${names})` : "(无内容)"
    }
    return message.content
  }
  return message.content
}
