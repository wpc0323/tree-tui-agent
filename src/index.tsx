import { createCliRenderer } from "@opentui/core"
import { createRoot } from "@opentui/react"
import { chat } from "./agent/llm"
import { App } from "./app"
import { ConfigError, loadConfig } from "./config"
import { Session } from "./core/session"

const SYSTEM_PROMPT = "你是一个运行在终端里的编程助手。回答简洁，必要时给出可直接执行的命令。"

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

  const renderer = await createCliRenderer({ exitOnCtrlC: true, targetFps: 30 })
  const root = createRoot(renderer)
  const session = new Session()

  root.render(
    <App
      session={session}
      systemPrompt={SYSTEM_PROMPT}
      send={(messages) => chat(config, messages)}
    />,
  )
}

await main()
