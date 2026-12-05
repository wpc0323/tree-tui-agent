import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import { chat } from "./agent/llm"
import { buildEvaluator, readRiskConfig } from "./agent/risk-config"
import { createToolRegistry } from "./agent/tools"
import { App } from "./app"
import { ConfigError, loadConfig } from "./config"
import { Session } from "./core/session"
import { SnapshotBinder } from "./snapshot/binder"
import { openSnapshotStore } from "./snapshot/store"
import { openPersistence } from "./storage/db"
import { configFile, sessionsFile } from "./storage/paths"

const SUMMARY_PROMPT = [
  "把下面的对话压缩成中文要点，供后续对话继续使用。",
  "保留：已确认的结论、用户的要求与偏好、改过的文件与关键代码要点、未完成的事项。",
  "丢弃：寒暄、重复内容、已被推翻的方案、工具的完整原始输出。",
  "只输出摘要正文，不要加任何前后缀。",
].join("")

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

  const renderer = await createCliRenderer({ exitOnCtrlC: true, targetFps: 30 })
  const root = createRoot(renderer)

  // 先把上次的会话读回来，再建快照绑定（绑定要按恢复后的节点树装回）
  let persistence: Awaited<ReturnType<typeof openPersistence>> | undefined
  let session = new Session()
  try {
    persistence = await openPersistence(sessionsFile(), process.cwd())
    const restored = persistence.load()
    if (restored) session = restored.session
  } catch (error) {
    console.error(
      `读取历史会话失败，本次从空白开始：${error instanceof Error ? error.message : String(error)}`,
    )
  }

  // 快照不可用（没装 git、目录不可写）时降级为「切换分支不动文件」，并说清原因
  let snapshots: SnapshotBinder | undefined
  try {
    const store = await openSnapshotStore({ root: process.cwd() })
    snapshots = new SnapshotBinder(store, session)
    if (persistence) {
      const restored = persistence.load()
      if (restored) snapshots.hydrate(restored.snapshots)
    }
  } catch (error) {
    console.error(
      `文件快照不可用，切换分支时不会回退文件：${error instanceof Error ? error.message : String(error)}`,
    )
  }

  root.render(
    <App
      session={session}
      systemPrompt={SYSTEM_PROMPT}
      tools={createToolRegistry()}
      workspaceRoot={process.cwd()}
      risk={risk}
      contextLimitTokens={config.contextLimitTokens}
      snapshots={snapshots}
      persistence={
        persistence && snapshots
          ? { save: (current) => persistence.save(current, snapshots.bindings()) }
          : persistence
            ? { save: (current) => persistence.save(current) }
            : undefined
      }
      summarize={async (transcript) => {
        const result = await chat(config, [
          { role: "system", content: SUMMARY_PROMPT },
          { role: "user", content: transcript },
        ])
        return result.message.content ?? ""
      }}
      send={(messages, tools) => chat(config, messages, { tools })}
    />,
  )
}

await main()
