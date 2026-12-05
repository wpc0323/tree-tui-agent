import type { Config } from "../config"

/**
 * 运行时可改的设置。与 .env 的关系：
 * .env 是「默认值」，config.json 是「用户在界面里改过的值」，后者优先。
 * 这样用户既可以用环境变量一次配好，也可以在程序里临时切模型。
 */
export interface SettingsFile {
  baseUrl?: string
  apiKey?: string
  model?: string
  thinking?: "enabled" | "disabled"
}

export interface ModelSettingsInput {
  baseUrl: string
  apiKey: string
  model: string
}

export function applySettings(config: Config, settings: SettingsFile | null): Config {
  if (!settings) return config

  const baseUrl = settings.baseUrl?.trim().replace(/\/+$/, "")
  return {
    ...config,
    ...(baseUrl ? { baseUrl } : {}),
    ...(settings.apiKey?.trim() ? { apiKey: settings.apiKey.trim() } : {}),
    ...(settings.model?.trim() ? { model: settings.model.trim() } : {}),
    ...(settings.thinking ? { thinking: settings.thinking } : {}),
  }
}

export function parseSettings(raw: unknown): SettingsFile {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("设置文件根节点必须是对象。")
  }
  const source = raw as Record<string, unknown>
  const result: SettingsFile = {}

  for (const key of ["baseUrl", "apiKey", "model"] as const) {
    const value = source[key]
    if (value === undefined) continue
    if (typeof value !== "string") throw new Error(`${key} 必须是字符串。`)
    result[key] = value
  }
  if (source.thinking !== undefined) {
    if (source.thinking !== "enabled" && source.thinking !== "disabled") {
      throw new Error("thinking 只能是 enabled 或 disabled。")
    }
    result.thinking = source.thinking
  }
  return result
}
