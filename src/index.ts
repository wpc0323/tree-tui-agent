import { chat, LlmError } from "./agent/llm"
import { type Config, ConfigError, loadConfig } from "./config"

const DEFAULT_PROMPT = "用一句话说明你是什么模型，以及你能做什么。"

function reportConfigError(error: ConfigError): void {
  console.error(`配置错误：${error.message}`)
  console.error("提示：复制 .env.example 为 .env，填入端点、密钥与模型名。")
}

async function main(): Promise<number> {
  const prompt = process.argv.slice(2).join(" ").trim() || DEFAULT_PROMPT

  let config: Config
  try {
    config = loadConfig()
  } catch (error) {
    if (error instanceof ConfigError) {
      reportConfigError(error)
      return 1
    }
    throw error
  }

  try {
    const response = await chat(config, [{ role: "user", content: prompt }])
    console.log(response.message.content ?? "(模型未返回文本内容)")
    if (response.usage) {
      console.error(
        `[${config.model}] 输入 ${response.usage.promptTokens} / 输出 ${response.usage.completionTokens} tokens`,
      )
    }
    return 0
  } catch (error) {
    if (error instanceof LlmError) {
      console.error(error.message)
      return 1
    }
    throw error
  }
}

process.exit(await main())
