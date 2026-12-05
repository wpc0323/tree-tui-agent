import { useReducer, useRef, useState } from "react"
import { runTurn, type TurnSend } from "./agent/loop"
import type { ToolContext, ToolRegistry } from "./agent/tools/types"
import type { Session } from "./core/session"
import { ChatPane } from "./ui/chat-pane"
import { Composer } from "./ui/composer"
import { HINTS } from "./ui/keymap"
import { TreePane } from "./ui/tree-pane"

export type SendFn = TurnSend

export interface AppProps {
  session: Session
  send: TurnSend
  tools: ToolRegistry
  /** 工作目录，工具的所有路径访问都被限制在此之内 */
  workspaceRoot: string
  systemPrompt?: string
}

export function App({ session, send, tools, workspaceRoot, systemPrompt }: AppProps) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const busyRef = useRef(false)

  const handleSubmit = async (value: string) => {
    const text = value.trim()
    if (!text || busyRef.current) return

    busyRef.current = true
    setBusy(true)
    setError(null)

    session.append({ role: "user", content: text })
    bump()

    const context: ToolContext = { root: workspaceRoot }

    try {
      await runTurn({
        session,
        send,
        tools,
        context,
        systemPrompt,
        onUpdate: bump,
      })
    } catch (cause) {
      // 失败时不写入占位消息，避免污染历史；错误单独展示
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      busyRef.current = false
      setBusy(false)
      bump()
    }
  }

  const path = session.leafId === null ? [] : session.ancestry().reverse()
  const items = path.map((node) => ({ id: node.id, message: node.message }))

  return (
    <box style={{ flexDirection: "column", width: "100%", height: "100%" }}>
      <box style={{ flexDirection: "row", flexGrow: 1, minHeight: 0 }}>
        <box
          border
          title="会话树"
          style={{ width: 32, flexShrink: 0, flexDirection: "column", paddingTop: 1 }}
        >
          <scrollbox style={{ flexGrow: 1, minHeight: 0 }}>
            <TreePane session={session} />
          </scrollbox>
        </box>

        <box
          border
          title="对话"
          style={{ flexGrow: 1, minWidth: 0, flexDirection: "column", paddingTop: 1 }}
        >
          <scrollbox
            style={{ flexGrow: 1, minHeight: 0, stickyScroll: true, stickyStart: "bottom" }}
          >
            <ChatPane items={items} pending={busy ? "等待模型回复…" : undefined} />
          </scrollbox>
        </box>
      </box>

      {error ? (
        <box style={{ paddingLeft: 1 }}>
          <text fg="#f7768e" content={`错误：${error}`} />
        </box>
      ) : null}

      <box border title="输入" style={{ height: 3, flexShrink: 0 }}>
        <Composer onSubmit={handleSubmit} busy={busy} />
      </box>

      <box style={{ flexDirection: "row", paddingLeft: 1 }}>
        <text fg="#6b6b6b" content={`${HINTS.submit} · ${HINTS.quit}`} />
      </box>
    </box>
  )
}
