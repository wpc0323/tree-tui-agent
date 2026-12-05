import fs from "node:fs/promises"
import path from "node:path"
import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import { createChatClient } from "./agent/client"
import { buildEvaluator, readRiskConfig } from "./agent/risk-config"
import { createToolRegistry } from "./agent/tools"
import { App } from "./app"
import { ConfigError, loadConfig } from "./config"
import { Session } from "./core/session"
import { SnapshotBinder } from "./snapshot/binder"
import { openSnapshotStore } from "./snapshot/store"
import { openPersistence } from "./storage/db"
import { configFile, dataDir, sessionsFile } from "./storage/paths"
import { applySettings, parseSettings, type SettingsFile } from "./storage/settings"

const SYSTEM_PROMPT = [
  "你是一个运行在终端里的编程助手。",
  "回答简洁，必要时给出可直接执行的命令。",
  "需要看文件时调用 read_file，不要猜测文件内容。",
  "需要执行命令时调用 run_command。",
  "执行删除、覆盖、git 重置等破坏性操作前，先说明理由并等待确认；不确定就先问。",
  `当前平台：${process.platform}。命令由 ${process.platform === "win32" ? "cmd.exe" : "/bin/sh"} 执行，请使用该平台原生的命令语法，不要假定 Unix 工具存在。`,
].join("")

async function main(): Promise<void> {
  let config: ReturnType<typeof loadConfig>
  try {
    config = loadConfig()
  } catch (error) {
    if (error instanceof ConfigError) {
      console.error(`配置错误：${error.message}`)
      console.error("提示：复制 .env.example 为 .env，填入端点、密钥与模型名。")
      process.exit(1)
    }
    throw error
  }

  let risk = buildEvaluator(null)
  try {
    risk = buildEvaluator(await readRiskConfig(configFile()))
  } catch (error) {
    console.error(`风险规则配置有误：${error instanceof Error ? error.message : String(error)}`)
    console.error(`请检查 ${configFile()}，或删除该文件以使用默认规则。`)
    process.exit(1)
  }

  // 用户目录里的设置优先于 .env：界面里改过就按改过的来
  const settingsPath = path.join(dataDir(), "settings.json")
  let saved: SettingsFile | null = null
  try {
    const raw = await fs.readFile(settingsPath, "utf8").catch(() => null)
    if (raw) saved = parseSettings(JSON.parse(raw))
  } catch (error) {
    console.error(`设置文件有误，已忽略：${error instanceof Error ? error.message : String(error)}`)
  }

  let client = createChatClient(applySettings(config, saved))

  const renderer = await createCliRenderer({ exitOnCtrlC: true, targetFps: 30 })
  const root = createRoot(renderer)

  const workspace = process.cwd()

  // 一个工作区可以有多条会话；启动时装最近一条，没有就建一条
  let persistence: Awaited<ReturnType<typeof openPersistence>> | undefined
  let sessionId: string | undefined
  let session = new Session()
  let restored: { session: Session; snapshots: Map<string, string> } | null = null

  try {
    persistence = await openPersistence(sessionsFile())
    sessionId = persistence.latestSessionId(workspace) ?? persistence.createSession(workspace)
    restored = persistence.load(sessionId)
    if (restored) session = restored.session
  } catch (error) {
    console.error(
      `读取历史会话失败，本次从空白开始：${error instanceof Error ? error.message : String(error)}`,
    )
  }

  // 快照不可用（没装 git、目录不可写）时降级为「切换分支不动文件」，并说清原因
  let store: Awaited<ReturnType<typeof openSnapshotStore>> | undefined
  try {
    store = await openSnapshotStore({ root: workspace })
  } catch (error) {
    console.error(
      `文件快照不可用，切换分支时不会回退文件：${error instanceof Error ? error.message : String(error)}`,
    )
  }

  let snapshots = store ? new SnapshotBinder(store, session) : undefined
  if (snapshots && restored) snapshots.hydrate(restored.snapshots)

  const renderApp = () => {
    root.render(
      <App
        key={sessionId ?? "blank"}
        session={session}
        systemPrompt={SYSTEM_PROMPT}
        tools={createToolRegistry()}
        workspaceRoot={workspace}
        risk={risk}
        contextLimitTokens={client.config.contextLimitTokens}
        snapshots={snapshots}
        persistence={
          persistence && sessionId
            ? {
                save: (current) =>
                  persistence.save(sessionId as string, current, snapshots?.bindings()),
              }
            : undefined
        }
        sessions={persistence?.listSessions(workspace) ?? []}
        activeSessionId={sessionId}
        onSwitchSession={(id) => {
          if (!persistence || id === sessionId) return
          try {
            // 先把当前会话落盘，再换一棵树
            persistence.save(sessionId as string, session, snapshots?.bindings())
            const loaded = persistence.load(id)
            if (!loaded) return
            session = loaded.session
            snapshots = store ? new SnapshotBinder(store, session) : undefined
            snapshots?.hydrate(loaded.snapshots)
            sessionId = id
            // 切会话也把磁盘对齐到该会话当时的文件状态（没有快照则不动）
            void snapshots?.restoreFor(session.currentUserNode()).catch(() => {})
            renderApp()
          } catch (error) {
            console.error(`切换会话失败：${error instanceof Error ? error.message : String(error)}`)
          }
        }}
        onCreateSession={() => {
          if (!persistence) return
          try {
            persistence.save(sessionId as string, session, snapshots?.bindings())
            sessionId = persistence.createSession(workspace)
            session = new Session()
            snapshots = store ? new SnapshotBinder(store, session) : undefined
            renderApp()
          } catch (error) {
            console.error(`新建会话失败：${error instanceof Error ? error.message : String(error)}`)
          }
        }}
        settings={{
          baseUrl: client.config.baseUrl,
          apiKey: client.config.apiKey,
          model: client.config.model,
        }}
        listModels={() => client.listModels()}
        onSaveSettings={async (next) => {
          const merged: SettingsFile = {
            baseUrl: next.baseUrl.trim(),
            apiKey: next.apiKey.trim(),
            model: next.model.trim(),
          }
          await fs.mkdir(path.dirname(settingsPath), { recursive: true })
          await fs.writeFile(settingsPath, `${JSON.stringify(merged, null, 2)}\n`, "utf8")
          // 热切换：后面的请求直接用新客户端，无需重启
          client = createChatClient(applySettings(config, merged))
        }}
        summarize={(transcript) => client.summarize(transcript)}
        send={(messages, tools) => client.send(messages, tools)}
      />,
    )
  }

  renderApp()
}

await main()
