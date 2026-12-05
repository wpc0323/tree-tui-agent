import fs from "node:fs/promises"
import {
  BUILT_IN_RULES,
  createRiskEvaluator,
  mergeRules,
  type RiskEvaluator,
  type RiskLevel,
  type RiskRule,
} from "./danger"

/**
 * 用户配置里的风险规则。
 *
 * 刻意只支持声明式规则（正则），不加载任何可执行内容——
 * 配置文件一旦能跑代码，它就变成了一个没人审的执行面，而我们没有插件沙箱。
 */
export interface RiskConfig {
  /** 是否显示风险提示。默认 true：安全能力的默认值不该是关闭 */
  enabled?: boolean
  /** 自定义规则，同 id 覆盖内置，新 id 追加 */
  rules?: RiskRule[]
}

const LEVELS: RiskLevel[] = ["warn", "danger"]
const TARGETS: RiskRule["target"][] = ["command", "write"]

export function parseRiskConfig(raw: unknown): RiskConfig {
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error("配置文件根节点必须是对象。")
  }
  const source = raw as Record<string, unknown>

  if (source.enabled !== undefined && typeof source.enabled !== "boolean") {
    throw new Error("enabled 必须是布尔值。")
  }
  if (source.rules !== undefined && !Array.isArray(source.rules)) {
    throw new Error("rules 必须是数组。")
  }

  const rules = (source.rules ?? []).map((item, index) => parseRule(item, index))
  return { enabled: source.enabled as boolean | undefined, rules }
}

function parseRule(raw: unknown, index: number): RiskRule {
  const where = `rules[${index}]`
  if (raw === null || typeof raw !== "object" || Array.isArray(raw)) {
    throw new Error(`${where} 必须是对象。`)
  }
  const rule = raw as Record<string, unknown>

  for (const key of ["id", "reason", "pattern"] as const) {
    if (typeof rule[key] !== "string" || (rule[key] as string).trim() === "") {
      throw new Error(`${where}.${key} 必须是非空字符串。`)
    }
  }
  if (!LEVELS.includes(rule.level as RiskLevel)) {
    throw new Error(`${where}.level 只能是 warn 或 danger。`)
  }
  if (!TARGETS.includes(rule.target as RiskRule["target"])) {
    throw new Error(`${where}.target 只能是 command 或 write。`)
  }
  if (rule.flags !== undefined && typeof rule.flags !== "string") {
    throw new Error(`${where}.flags 必须是字符串。`)
  }
  if (rule.onlyWhenOverwriting !== undefined && typeof rule.onlyWhenOverwriting !== "boolean") {
    throw new Error(`${where}.onlyWhenOverwriting 必须是布尔值。`)
  }

  return {
    id: rule.id as string,
    level: rule.level as RiskLevel,
    reason: rule.reason as string,
    target: rule.target as RiskRule["target"],
    pattern: rule.pattern as string,
    ...(rule.flags ? { flags: rule.flags as string } : {}),
    ...(rule.onlyWhenOverwriting === true ? { onlyWhenOverwriting: true } : {}),
  }
}

/** 读配置文件；文件不存在时返回 null（视为使用默认规则） */
export async function readRiskConfig(file: string): Promise<RiskConfig | null> {
  let text: string
  try {
    text = await fs.readFile(file, "utf8")
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null
    throw error
  }

  let parsed: unknown
  try {
    parsed = JSON.parse(text)
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error)
    throw new Error(`配置文件不是合法 JSON（${file}）：${detail}`)
  }
  return parseRiskConfig(parsed)
}

export function buildEvaluator(config: RiskConfig | null): RiskEvaluator {
  if (!config) return createRiskEvaluator()
  return createRiskEvaluator({
    enabled: config.enabled ?? true,
    rules: mergeRules(BUILT_IN_RULES, config.rules ?? []),
  })
}
