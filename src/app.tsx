import type { KeyEvent } from "@opentui/core"
import { useKeyboard, useTerminalDimensions } from "@opentui/react"
import { useCallback, useEffect, useReducer, useRef, useState } from "react"
import type { RiskEvaluator } from "./agent/danger"
import type { Usage } from "./agent/llm"
import { runTurn, type TurnSend, type TurnSummarize } from "./agent/loop"
import type { ConfirmRequest, ToolContext, ToolRegistry } from "./agent/tools/types"
import type { Session } from "./core/session"
import type { SnapshotBinder } from "./snapshot/binder"
import type { SessionSummary } from "./storage/db"
import type { ModelSettingsInput } from "./storage/settings"
import { ChatPane } from "./ui/chat-pane"
import { Composer } from "./ui/composer"
import { HINTS } from "./ui/keymap"
import { SessionList } from "./ui/session-list"
import { SettingsPanel } from "./ui/settings-panel"
import { buildTreeRows, currentUserNodeId, pathIdsOf, type TreeRow } from "./ui/tree-rows"
import { TreeView } from "./ui/tree-view"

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
  /** 当前生效的模型接入信息，供设置面板回填 */
  settings?: ModelSettingsInput
  /** 保存设置并热切换模型；不传则设置面板不可用 */
  onSaveSettings?: (next: ModelSettingsInput) => Promise<void>
  /** 拉取端点支持的模型名；不传则不显示候选列表 */
  listModels?: () => Promise<string[]>
  /** 该工作区的会话列表与当前会话 id；不传则不显示会话切换 */
  sessions?: SessionSummary[]
  activeSessionId?: string
  onSwitchSession?: (id: string) => void
  onCreateSession?: () => void
  systemPrompt?: string
}

/** 每次会话变化后落库。同步接口，SQLite 写入足够快，不值得为它引入异步一致性 */
export interface Persistence {
  save(session: Session): void
}

type Focus = "composer" | "tree"

export interface UsageTotals {
  prompt: number
  completion: number
  cacheHit: number
  cacheMiss: number
  /** 报告过缓存字段的调用次数；为 0 表示端点不提供该指标 */
  reported: number
}

/** 底部状态：累计用量与缓存命中率；端点不报缓存时显示 — */
export function formatUsage(totals: UsageTotals): string {
  const cached = totals.cacheHit + totals.cacheMiss
  const rate = cached > 0 ? `${Math.round((totals.cacheHit / cached) * 100)}%` : "—"
  const total = totals.prompt + totals.completion
  // 紧凑写法：一行内与键位提示并存，避免多占一行把错误提示挤出屏幕
  return `↑${total} · 缓存 ${rate}`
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
  snapshots,
  persistence,
  settings,
  onSaveSettings,
  listModels,
  sessions,
  activeSessionId,
  onSwitchSession,
  onCreateSession,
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
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [treeFullscreen, setTreeFullscreen] = useState(false)
  const [sessionListOpen, setSessionListOpen] = useState(false)
  const [models, setModels] = useState<string[]>([])
  const [modelsError, setModelsError] = useState<string | null>(null)
  const [usage, setUsage] = useState<UsageTotals>({
    prompt: 0,
    completion: 0,
    cacheHit: 0,
    cacheMiss: 0,
    reported: 0,
  })
  const busyRef = useRef(false)

  const rows = buildTreeRows(session, collapsed)
  const term = useTerminalDimensions()

  /**
   * 全局按键处理器读这个 ref，而不是闭包里的 state。
   * useKeyboard 的订阅时机与重渲染不同步，直接读闭包会拿到上一帧的值
   * （典型症状：全屏后第二次 Enter 仍被当成「进入全屏」）。
   */
  const live = useRef({
    confirm,
    settingsOpen,
    sessionListOpen,
    treeFullscreen,
    focus,
    selectedId,
    rows,
  })
  live.current = { confirm, settingsOpen, sessionListOpen, treeFullscreen, focus, selectedId, rows }

  const touch = useCallback(() => {
    bump()
    persistence?.save(session)
  }, [persistence, session])

  /** 切到某个 leaf 后，把它沿途的祖先都展开，否则会「切到看不见的节点」 */
  const addUsage = useCallback((item: Usage) => {
    setUsage((prev) => ({
      prompt: prev.prompt + item.promptTokens,
      completion: prev.completion + item.completionTokens,
      cacheHit: prev.cacheHit + (item.cacheHitTokens ?? 0),
      cacheMiss: prev.cacheMiss + (item.cacheMissTokens ?? 0),
      reported: prev.reported + (item.cacheHitTokens !== undefined ? 1 : 0),
    }))
  }, [])

  const expandToLeaf = useCallback(() => {
    setCollapsed((prev) => {
      const next = new Set(prev)
      for (const id of pathIdsOf(session)) next.delete(id)
      return next
    })
  }, [session])

  useEffect(() => {
    if (focus === "tree" && selectedId === null) {
      // 树里只有用户消息，选中位置要落在「最近的用户消息」上，而不是 raw leaf
      setSelectedId(currentUserNodeId(session))
    }
  }, [focus, selectedId, session])

  const openSettings = useCallback(() => {
    setSettingsOpen(true)
    setModels([])
    setModelsError(null)
    if (!listModels) {
      setModelsError("当前端点未提供模型列表接口，请直接填写模型名。")
      return
    }
    void listModels()
      .then((names) => setModels(names))
      .catch((error: unknown) => {
        setModelsError(error instanceof Error ? error.message : String(error))
      })
  }, [listModels])

  const saveSettings = useCallback(
    (next: ModelSettingsInput) => {
      if (!onSaveSettings) return
      void onSaveSettings(next)
        .then(() => {
          setSettingsOpen(false)
          setNotice(`已切换到 ${next.model}`)
        })
        .catch((error: unknown) => {
          setModelsError(`保存失败：${error instanceof Error ? error.message : String(error)}`)
        })
    },
    [onSaveSettings],
  )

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
        onUsage: addUsage,
      })
    } catch (cause) {
      // 失败时不写入占位消息，避免污染历史；错误单独展示
      setError(cause instanceof Error ? cause.message : String(cause))
    } finally {
      // 无论成功失败都拍一次：工具可能已经改过文件
      if (snapshots) {
        try {
          const outcome = await snapshots.captureLeaf()
          if (outcome === "changed") setNotice("改动已存入当前节点")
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

  /**
   * 在树上切换当前分支：先把工作区存到当前节点，再把磁盘对齐到目标节点。
   * mode = "switch"：光标落到该消息本身（回到「这句话」的时刻）；
   * mode = "edit"  ：退回它的父节点并回填原文，发送即产生同级新分支。
   */
  const switchTo = useCallback(
    async (id: string, mode: "switch" | "edit") => {
      const node = session.getNode(id)
      if (!node) return

      const targetId = mode === "edit" ? node.parentId : node.id

      if (snapshots) {
        setBusy(true)
        try {
          // 防线一：先把当前工作区存下来，切走时不丢改动
          await snapshots.captureLeaf()
          const outcome = await snapshots.restoreFor(targetId)
          setNotice(outcome === "restored" ? "文件已回退到该节点" : "该节点无快照，磁盘未改")
        } catch (cause) {
          setError(`切换分支失败：${cause instanceof Error ? cause.message : String(cause)}`)
          setBusy(false)
          return
        }
        setBusy(false)
      }

      if (mode === "edit" && node.kind === "message") {
        session.setLeaf(node.parentId)
        setDraft(node.message.content ?? "")
      } else {
        session.setLeaf(node.id)
      }

      setSelectedId(currentUserNodeId(session))
      // 切完就该回到对话；留在全屏会让输入框消失，焦点却停在 composer 上
      setTreeFullscreen(false)
      setFocus("composer")
      expandToLeaf()
      touch()
    },
    [session, expandToLeaf, snapshots, touch],
  )

  const move = useCallback((list: TreeRow[], current: string | null, delta: number) => {
    if (list.length === 0) return
    const index = list.findIndex((row) => row.id === current)
    const base = index === -1 ? 0 : index
    const next = list[Math.min(Math.max(base + delta, 0), list.length - 1)]
    if (next) setSelectedId(next.id)
  }, [])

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
    const state = live.current

    if (state.confirm) {
      if (name === "y") settle(true)
      else if (name === "n" || name === "escape") settle(false)
      return
    }

    if (key.ctrl && name === "p") {
      if (state.settingsOpen) {
        setSettingsOpen(false)
        return
      }
      if (onSaveSettings) openSettings()
      return
    }

    if (state.settingsOpen || state.sessionListOpen) return

    if (key.ctrl && name === "l") {
      if (onSwitchSession || onCreateSession) setSessionListOpen(true)
      return
    }

    if (key.ctrl && name === "b") {
      if (state.treeFullscreen) {
        setTreeFullscreen(false)
        setFocus("composer")
        return
      }
      setFocus((current) => (current === "tree" ? "composer" : "tree"))
      return
    }

    if (state.focus !== "tree") return

    const selected = state.rows.find((row) => row.id === state.selectedId)

    switch (name) {
      case "up":
      case "k":
        move(state.rows, state.selectedId, -1)
        return
      case "down":
      case "j":
        move(state.rows, state.selectedId, 1)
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
        // 主页面按 Enter 展开全屏；全屏里 Enter 才是切换节点
        if (!state.treeFullscreen) {
          setTreeFullscreen(true)
          return
        }
        if (state.selectedId) void switchTo(state.selectedId, "switch")
        return
      case "e":
        if (state.selectedId) void switchTo(state.selectedId, "edit")
        return
      case "escape":
        setFocus("composer")
        return
      default:
        return
    }
  })

  const items = session.pathItems()
  const hint = settingsOpen ? HINTS.settings : focus === "tree" ? HINTS.tree : HINTS.composer

  if (treeFullscreen) {
    return (
      <box style={{ flexDirection: "column", width: "100%", height: "100%" }}>
        <box
          border
          borderColor="#7aa2f7"
          title="会话树"
          style={{ flexGrow: 1, minHeight: 0, flexDirection: "column", paddingTop: 1 }}
        >
          <TreeView
            rows={rows}
            selectedId={selectedId}
            focused
            width={Math.max(40, term.width - 4)}
            viewportHeight={Math.max(4, term.height - 5)}
          />
        </box>
        <box style={{ flexDirection: "row", paddingLeft: 1 }}>
          <text fg="#6b6b6b" content={HINTS.treeFullscreen} />
          {busy ? <text fg="#e0af68" content="  ·  处理中…" /> : null}
          {notice ? <text fg="#7aa2f7" content={`  ·  ${notice}`} /> : null}
          <text fg="#5c6370" content={`  ·  ${formatUsage(usage)}`} />
        </box>
      </box>
    )
  }

  return (
    <box style={{ flexDirection: "column", width: "100%", height: "100%" }}>
      <box style={{ flexDirection: "row", flexGrow: 1, minHeight: 0 }}>
        <box
          border
          borderColor={focus === "tree" ? "#7aa2f7" : undefined}
          title="会话树"
          style={{ width: 38, flexShrink: 0, flexDirection: "column", paddingTop: 1 }}
        >
          <TreeView
            rows={rows}
            selectedId={selectedId}
            focused={focus === "tree"}
            width={36}
            viewportHeight={Math.max(4, term.height - 12)}
          />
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

      {sessionListOpen && sessions && activeSessionId ? (
        <SessionList
          sessions={sessions}
          activeId={activeSessionId}
          onSwitch={(id) => {
            setSessionListOpen(false)
            onSwitchSession?.(id)
          }}
          onCreate={() => {
            setSessionListOpen(false)
            onCreateSession?.()
          }}
          onClose={() => setSessionListOpen(false)}
        />
      ) : settingsOpen && settings ? (
        <SettingsPanel
          initial={settings}
          models={models}
          modelError={modelsError}
          onSave={saveSettings}
          onCancel={() => setSettingsOpen(false)}
        />
      ) : (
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
      )}

      <box style={{ flexDirection: "row", paddingLeft: 1 }}>
        <text fg="#6b6b6b" content={hint} />
        {notice ? <text fg="#7aa2f7" content={`  ·  ${notice}`} /> : null}
        <text fg="#5c6370" content={`  ·  ${formatUsage(usage)}`} />
      </box>
    </box>
  )
}
