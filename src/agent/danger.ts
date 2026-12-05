/**
 * 危险操作识别。
 *
 * 定位：不是拦截器，是**提示分级器**。真正的把关是工具自身的确认（D23），
 * 这里只负责告诉用户「这次操作和平时不一样」。
 *
 * 规则是**声明式的**（正则 + 等级 + 原因），不是提示词、也不是可执行脚本：
 * - 用提示词让模型自评不可靠——同一命令两次判定可能不同，且模型倾向于为自己的行为辩护；
 * - 允许脚本等于把执行权限交给配置文件，而我们没有插件沙箱。
 * 正则的漏报（`for f in *; do rm "$f"; done`）比误报好治：加规则、加测试就行。
 *
 * 误报的代价更高：日常命令频繁亮黄灯，用户会养成无脑按 y，真正危险时警告就失效了。
 * 因此规则只匹配「命令位置」上的危险动词。
 */

export type RiskLevel = "safe" | "warn" | "danger"

export type RiskTarget = "command" | "write"

export interface RiskRule {
  id: string
  level: RiskLevel
  reason: string
  target: RiskTarget
  /** 正则源。target=command 时对命令文本匹配；target=write 时对路径匹配 */
  pattern: string
  /** 正则标志，例如 "i" */
  flags?: string
  /** 仅 target=write：只在覆盖已有文件时生效（新建不构成「覆盖风险」） */
  onlyWhenOverwriting?: boolean
}

export interface RiskFinding {
  id: string
  level: RiskLevel
  reason: string
}

export interface RiskAssessment {
  level: RiskLevel
  findings: RiskFinding[]
  /** 一句话汇总，供确认框展示 */
  summary: string
}

export interface RiskEvaluator {
  readonly enabled: boolean
  assessCommand(command: string): RiskAssessment
  assessWrite(path: string, isNew: boolean): RiskAssessment
}

export interface RiskEvaluatorOptions {
  /** 关闭后仍保留确认，只是不再标注风险 */
  enabled?: boolean
  rules?: RiskRule[]
}

/** 危险动词必须出现在命令位置：行首，或 ; & | 之后 */
const AT_COMMAND = "(?:^|[;&|]|\\n)\\s*"

export const BUILT_IN_RULES: RiskRule[] = [
  {
    id: "rm-recursive",
    level: "danger",
    reason: "递归删除文件",
    target: "command",
    pattern: `${AT_COMMAND}rm\\s+(?:-[a-zA-Z]+\\s+)*-[a-zA-Z]*[rR]`,
  },
  {
    id: "del-recursive",
    level: "danger",
    reason: "递归删除文件（Windows del/erase）",
    target: "command",
    pattern: `${AT_COMMAND}(?:del|erase)\\s+(?:/[a-zA-Z]+\\s+)*/[sq]`,
    flags: "i",
  },
  {
    id: "rmdir-recursive",
    level: "danger",
    reason: "递归删除目录",
    target: "command",
    pattern: `${AT_COMMAND}(?:rmdir|rd)\\s+(?:/[a-zA-Z]+\\s+)*/s`,
    flags: "i",
  },
  {
    id: "remove-item-recurse",
    level: "danger",
    reason: "递归删除（PowerShell Remove-Item -Recurse）",
    target: "command",
    pattern: `${AT_COMMAND}Remove-Item\\b[^\\n]*-Recurse`,
    flags: "i",
  },
  {
    id: "format-disk",
    level: "danger",
    reason: "格式化磁盘分区",
    target: "command",
    pattern: `${AT_COMMAND}format\\s+[a-zA-Z]:`,
    flags: "i",
  },
  {
    id: "raw-disk-write",
    level: "danger",
    reason: "直接写裸设备，可能毁坏分区",
    target: "command",
    pattern: `${AT_COMMAND}(?:mkfs(?:\\.\\w+)?|dd\\s+if=)`,
    flags: "i",
  },
  {
    id: "system-level",
    level: "danger",
    reason: "修改系统级配置（分区表 / 引导 / 关机）",
    target: "command",
    pattern: `${AT_COMMAND}(?:diskpart|bcdedit|shutdown|reboot)\\b`,
    flags: "i",
  },
  {
    id: "registry-delete",
    level: "danger",
    reason: "删除注册表项",
    target: "command",
    pattern: `${AT_COMMAND}reg\\s+delete\\b`,
    flags: "i",
  },
  {
    id: "git-reset-hard",
    level: "danger",
    reason: "丢弃所有未提交改动（git reset --hard）",
    target: "command",
    pattern: `${AT_COMMAND}git\\s+reset\\s+--hard`,
    flags: "i",
  },
  {
    id: "git-clean-force",
    level: "danger",
    reason: "删除未跟踪文件（git clean -f）",
    target: "command",
    pattern: `${AT_COMMAND}git\\s+clean\\b[^\\n]*-[a-zA-Z]*f`,
    flags: "i",
  },
  {
    id: "git-force-push",
    level: "danger",
    reason: "强制推送，会覆盖远端历史",
    target: "command",
    pattern: `${AT_COMMAND}git\\s+push\\b[^\\n]*--force`,
    flags: "i",
  },
  {
    id: "pipe-to-shell",
    level: "danger",
    reason: "把网络下载的内容直接交给 shell 执行",
    target: "command",
    pattern: `${AT_COMMAND}(?:curl|wget)\\b[^\\n|]*\\|\\s*(?:sudo\\s+)?(?:sh|bash|zsh|pwsh|powershell|iex)\\b`,
    flags: "i",
  },
  {
    id: "git-discard-worktree",
    level: "warn",
    reason: "丢弃工作区改动（git checkout -- .）",
    target: "command",
    pattern: `${AT_COMMAND}git\\s+checkout\\s+--\\s+`,
    flags: "i",
  },
  {
    id: "chmod-broad",
    level: "warn",
    reason: "把权限放开到 777",
    target: "command",
    pattern: `${AT_COMMAND}chmod\\s+(?:-[a-zA-Z]+\\s+)*777`,
    flags: "i",
  },
  {
    id: "sudo",
    level: "warn",
    reason: "使用管理员权限执行",
    target: "command",
    pattern: `${AT_COMMAND}sudo\\s+`,
    flags: "i",
  },
  {
    id: "write-git-internals",
    level: "danger",
    reason: "写入版本库内部文件，可能损坏仓库",
    target: "write",
    pattern: "(^|[\\\\/])\\.git[\\\\/]",
  },
  {
    id: "write-secret-file",
    level: "danger",
    reason: "覆盖密钥类文件",
    target: "write",
    pattern: "(^|[\\\\/])(id_rsa|id_ed25519|id_dsa|\\.git-credentials)$|\\.(pem|key|pfx)$",
    flags: "i",
    onlyWhenOverwriting: true,
  },
  {
    id: "write-env-file",
    level: "warn",
    reason: "写入本地环境变量文件，可能覆盖你的密钥配置",
    target: "write",
    pattern: "(^|[\\\\/])\\.env(?!\\.example)(\\.[^\\\\/]+)?$",
    onlyWhenOverwriting: true,
  },
  {
    id: "write-npm-auth",
    level: "warn",
    reason: "写入包管理器凭据文件",
    target: "write",
    pattern: "(^|[\\\\/])\\.(npmrc|pypirc)$",
    flags: "i",
    onlyWhenOverwriting: true,
  },
]

interface CompiledRule extends RiskRule {
  regex: RegExp
}

export function compileRules(rules: RiskRule[]): CompiledRule[] {
  return rules.map((rule) => {
    try {
      return { ...rule, regex: new RegExp(rule.pattern, rule.flags ?? "") }
    } catch (error) {
      const detail = error instanceof Error ? error.message : String(error)
      throw new Error(`风险规则 "${rule.id}" 的正则无效：${detail}`)
    }
  })
}

const SAFE: RiskAssessment = { level: "safe", findings: [], summary: "" }

export function createRiskEvaluator(options: RiskEvaluatorOptions = {}): RiskEvaluator {
  const enabled = options.enabled ?? true
  const compiled = compileRules(options.rules ?? BUILT_IN_RULES)

  const evaluate = (target: RiskTarget, text: string, isNew: boolean): RiskAssessment => {
    if (!enabled) return SAFE
    const findings = compiled
      .filter((rule) => rule.target === target)
      .filter((rule) => !(rule.onlyWhenOverwriting === true && isNew))
      .filter((rule) => rule.regex.test(text))
      .map((rule) => ({ id: rule.id, level: rule.level, reason: rule.reason }))
    return summarise(findings)
  }

  return {
    enabled,
    assessCommand: (command) => evaluate("command", command, false),
    assessWrite: (filePath, isNew) => evaluate("write", filePath, isNew),
  }
}

function summarise(findings: RiskFinding[]): RiskAssessment {
  const level: RiskLevel = findings.some((f) => f.level === "danger")
    ? "danger"
    : findings.some((f) => f.level === "warn")
      ? "warn"
      : "safe"

  return { level, findings, summary: findings.map((f) => f.reason).join("；") }
}

/** 内置规则的默认评估器，供「忘了接线」时兜底——默认开启，而不是默认不管 */
export const defaultRiskEvaluator = createRiskEvaluator()

export function assessCommand(command: string): RiskAssessment {
  return defaultRiskEvaluator.assessCommand(command)
}

export function assessWrite(path: string, isNew: boolean): RiskAssessment {
  return defaultRiskEvaluator.assessWrite(path, isNew)
}

/**
 * 合并规则：同 id 覆盖内置，新 id 追加。
 * 覆盖而不是并存，是为了让用户能用一条自定义规则改掉某条内置规则的等级或文案。
 */
export function mergeRules(base: RiskRule[], custom: RiskRule[]): RiskRule[] {
  const byId = new Map(base.map((rule) => [rule.id, rule]))
  for (const rule of custom) byId.set(rule.id, rule)
  return [...byId.values()]
}
