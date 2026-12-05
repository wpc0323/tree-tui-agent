import type { KeyEvent } from "@opentui/core"
import { useKeyboard } from "@opentui/react"
import { useCallback, useReducer, useRef, useState } from "react"
import type { RiskEvaluator } from "./agent/danger"
import { runTurn, type TurnSend, type TurnSummarize } from "./agent/loop"
import type { ConfirmRequest, ToolContext, ToolRegistry } from "./agent/tools/types"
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
  /** 风险评级器；不传则使用内置默认规则 */
  risk?: RiskEvaluator
  /** 上下文上限（估算 token）；与 summarize 同时提供才触发压缩 */
  contextLimitTokens?: number
  summarize?: TurnSummarize
  systemPrompt?: string
}

interface PendingConfirm {
  request: ConfirmRequest
  resolve: (approved: boolean) => void
}

function riskColor(level?: "safe" | "warn" | "danger"): string {
  if (level === "danger") return "#f7768e"
  if (level === "warn") return "#e0af68"
  return "#8a8a8a"
}

function riskTitle(level?: "safe" | "warn" | "danger"): string {
  if (level === "danger") return "危险操作"
  if (level === "warn") return "注意"
  return "需要确认"
}

/** 确认框里的 diff 最多占多少行，超出部分不显示，避免把界面挤没 */
const MAX_PREVIEW_LINES = 10

function previewHeight(patch: string): number {
  const lines = patch.split("\n").filter((line) => line !== "").length
  return Math.min(lines, MAX_PREVIEW_LINES)
}

export function App({
  session,
  send,
  tools,
  workspaceRoot,
  risk,
  contextLimitTokens,
  summarize,
  systemPrompt,
}: AppProps) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null)
  const busyRef = useRef(false)

  const approve = useCallback(
    (request: ConfirmRequest) =>
      new Promise<boolean>((resolve) => {
        setConfirm({ request, resolve })
      }),
    [],
  )

  const settle = useCallback((approved: boolean) => {
    setConfirm((current) => {
      current?.resolve(approved)
      return null
    })
  }, [])

  useKeyboard((key: KeyEvent) => {
    const name = key.name?.toLowerCase()
    if (name === "y") settle(true)
    else if (name === "n" || name === "escape") settle(false)
  })

  const handleSubmit = async (value: string) => {
    const text = value.trim()
    if (!text || busyRef.current) return

    busyRef.current = true
    setBusy(true)
    setError(null)

    session.append({ role: "user", content: text })
    bump()

    const context: ToolContext = { root: workspaceRoot, approve, risk }

    try {
      await runTurn({
        session,
        send,
        tools,
        context,
        systemPrompt,
        onUpdate: bump,
        contextLimitTokens,
        summarize,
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

  const items = session.pathItems()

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
            <ChatPane items={items} pending={busy && !confirm ? "等待模型回复…" : undefined} />
          </scrollbox>
        </box>
      </box>

      {error ? (
        <box style={{ paddingLeft: 1 }}>
          <text fg="#f7768e" content={`错误：${error}`} />
        </box>
      ) : null}

      {confirm ? (
        <box
          border
          borderColor={riskColor(confirm.request.risk?.level)}
          title={riskTitle(confirm.request.risk?.level)}
          style={{ flexShrink: 0, flexDirection: "column", paddingLeft: 1 }}
        >
          <text fg={riskColor(confirm.request.risk?.level)} content={confirm.request.title} />
          {confirm.request.risk && confirm.request.risk.level !== "safe" ? (
            <text fg="#f7768e" content={`⚠ ${confirm.request.risk.summary}`} />
          ) : null}
          {confirm.request.detail ? <text fg="#8a8a8a" content={confirm.request.detail} /> : null}
          {confirm.request.preview ? (
            <box style={{ height: previewHeight(confirm.request.preview) }}>
              <diff diff={confirm.request.preview} view="unified" showLineNumbers />
            </box>
          ) : null}
          <text fg="#6b6b6b" content="按 y 允许 · n 拒绝" />
        </box>
      ) : null}

      <box border title="输入" style={{ height: 3, flexShrink: 0 }}>
        <Composer
          onSubmit={handleSubmit}
          disabled={busy || confirm !== null}
          placeholder={confirm ? "先回答上面的确认" : undefined}
        />
      </box>

      <box style={{ flexDirection: "row", paddingLeft: 1 }}>
        <text fg="#6b6b6b" content={`${HINTS.submit} · ${HINTS.quit}`} />
      </box>
    </box>
  )
}
