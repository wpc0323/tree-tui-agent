import type { KeyEvent } from "@opentui/core"
import { useKeyboard } from "@opentui/react"
import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import type { RiskEvaluator } from "./agent/danger"
import { runTurn, type TurnSend, type TurnSummarize } from "./agent/loop"
import type { ConfirmRequest, ToolContext, ToolRegistry } from "./agent/tools/types"
import type { Session } from "./core/session"
import type { SnapshotBinder } from "./snapshot/binder"
import { ChatPane } from "./ui/chat-pane"
import { Composer } from "./ui/composer"
import { HINTS } from "./ui/keymap"
import { TreePane } from "./ui/tree-pane"
import { buildTreeRows, pathIdsOf } from "./ui/tree-rows"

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
  /** 文件快照绑定器；不传则切换分支时不动磁盘 */
  snapshots?: SnapshotBinder
  /** 持久化；不传则只在内存里活着，关掉即丢 */
  persistence?: Persistence
  systemPrompt?: string
}

/** 每次会话变化后落库。同步接口，SQLite 写入足够快，不值得为它引入异步一致性 */
export interface Persistence {
  save(session: Session): void
}

type Focus = "composer" | "tree"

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
  snapshots,
  persistence,
  systemPrompt,
}: AppProps) {
  const [, bump] = useReducer((n: number) => n + 1, 0)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<PendingConfirm | null>(null)
  const [focus, setFocus] = useState<Focus>("composer")
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(() => new Set())
  const [draft, setDraft] = useState<string | undefined>(undefined)
  const [notice, setNotice] = useState<string | null>(null)
  const busyRef = useRef(false)

  const rows = buildTreeRows(session, collapsed)

  const touch = useCallback(() => {
    bump()
    persistence?.save(session)
  }, [persistence, session])

  /** 切到某个 leaf 后，把它沿途的祖先都展开，否则会「切到看不见的节点」 */
  const expandToLeaf = useCallback(() => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const id of pathIdsOf(session)) next.delete(id)
      return next
    })
  }, [session])

  useEffect(() => {
    if (focus === "tree" && selectedId === null) {
      setSelectedId(session.leafId)
    }
  }, [focus, selectedId, session.leafId])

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

  const handleSubmit = async (value: string) => {
    const text = value.trim()
    if (!text || busyRef.current) return

    busyRef.current = true
    setBusy(true)
    setError(null)

    session.append({ role: "user", content: text })
    expandToLeaf()
    touch()

    const context: ToolContext = { root: workspaceRoot, approve, risk }

    try {
      await runTurn({
        session,
        send,
        tools,
        context,
        systemPrompt,
        onUpdate: touch,
        contextLimitTokens,
        summarize,
      })
    } catch (cause) {
      // 失败时不写入占位消息，避免污染历史；错误单独展示
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      // 无论成功失败都拍一次：工具可能已经改过文件
      if (snapshots) {
        try {
          const outcome = await snapshots.captureLeaf()
          if (outcome === "changed") setNotice("工作区改动已存入当前节点")
        } catch (cause) {
          setError(`保存文件快照失败：${cause instanceof Error ? cause.message : String(cause)}`)
        }
      }
      busyRef.current = false
      setBusy(false)
      expandToLeaf()
      touch()
    }
  }

  /** 在树上切换当前分支：先把工作区存到当前节点，再把磁盘对齐到目标节点 */
  const switchTo = useCallback(
    async (id: string) => {
      const node = session.getNode(id)
      if (!node) return

      // 编辑重发：leaf 退回该消息的父节点，原文填进输入框，发送即产生新分支
      const isUserMessage = node.kind === "message" && node.message.role === "user"
      const targetId = isUserMessage ? node.parentId : node.id

      if (snapshots) {
        setBusy(true)
        try {
          // 防线一：先把当前工作区存下来，切走时不丢改动
          await snapshots.captureLeaf()
          const outcome = await snapshots.restoreFor(targetId)
          setNotice(
            outcome === "restored" ? "文件已回退到该节点" : "该节点没有文件快照，磁盘未改动",
          )
        } catch (cause) {
          setError(`切换分支失败：${cause instanceof Error ? cause.message : String(cause)}`)
          setBusy(false)
          return
        }
        setBusy(false)
      }

      if (isUserMessage && node.kind === "message") {
        session.setLeaf(node.parentId)
        setDraft(node.message.content)
      } else {
        session.setLeaf(node.id)
      }

      setSelectedId(session.leafId)
      setFocus("composer")
      expandToLeaf()
      touch()
    },
    [session, expandToLeaf, snapshots, touch],
  )

  const moveSelection = useCallback(
    (delta: number) => {
      if (rows.length === 0) return
      const current = rows.findIndex((row) => row.id === selectedId)
      const base = current === -1 ? 0 : current
      const nextIndex = Math.min(Math.max(base + delta, 0), rows.length - 1)
      const next = rows[nextIndex]
      if (next) setSelectedId(next.id)
    },
    [rows, selectedId],
  )

  const toggleCollapse = useCallback((id: string, next: boolean) => {
    setCollapsed((prev) => {
      const updated = new Set(prev)
      if (next) updated.add(id)
      else updated.delete(id)
      return updated
    })
  }, [])

  useKeyboard((key: KeyEvent) => {
    const name = key.name?.toLowerCase()

    if (confirm) {
      if (name === "y") settle(true)
      else if (name === "n" || name === "escape") settle(false)
      return
    }

    if (key.ctrl && name === "b") {
      setFocus((current) => (current === "tree" ? "composer" : "tree"))
      return
    }

    if (focus !== "tree") return

    const selected = rows.find((row) => row.id === selectedId)

    switch (name) {
      case "up":
      case "k":
        moveSelection(-1)
        return
      case "down":
      case "j":
        moveSelection(1)
        return
      case "left":
      case "h":
        if (selected?.hasChildren && !selected.collapsed) toggleCollapse(selected.id, true)
        return
      case "right":
      case "l":
        if (selected?.hasChildren && selected.collapsed) toggleCollapse(selected.id, false)
        return
      case "return":
        if (selectedId) void switchTo(selectedId)
        return
      case "escape":
        setFocus("composer")
        return
      default:
        return
    }
  })

  const items = session.pathItems()
  const hint = focus === "tree" ? HINTS.tree : HINTS.composer

  return (
    <box style={{ flexDirection: "column", width: "100%", height: "100%" }}>
      <box style={{ flexDirection: "row", flexGrow: 1, minHeight: 0 }}>
        <box
          border
          borderColor={focus === "tree" ? "#7aa2f7" : undefined}
          title="会话树"
          style={{ width: 32, flexShrink: 0, flexDirection: "column", paddingTop: 1 }}
        >
          <scrollbox style={{ flexGrow: 1, minHeight: 0 }}>
            <TreePane rows={rows} selectedId={selectedId} focused={focus === "tree"} />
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
          disabled={busy || confirm !== null || focus === "tree"}
          draft={draft}
          placeholder={
            confirm
              ? "先回答上面的确认"
              : focus === "tree"
                ? "会话树已聚焦，Ctrl+B 返回"
                : undefined
          }
        />
      </box>

      <box style={{ flexDirection: "row", paddingLeft: 1 }}>
        <text fg="#6b6b6b" content={hint} />
        {notice ? <text fg="#7aa2f7" content={`  ·  ${notice}`} /> : null}
      </box>
    </box>
  )
}
