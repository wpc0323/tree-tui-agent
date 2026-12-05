import { afterEach, describe, expect, it } from "bun:test"
import fs from "node:fs/promises"
import os from "node:os"
import path from "node:path"
import { buildEvaluator, parseRiskConfig, readRiskConfig } from "../src/agent/risk-config"

const created: string[] = []

async function tempFile(content: string): Promise<string> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), "tta-risk-"))
  created.push(dir)
  const file = path.join(dir, "config.json")
  await fs.writeFile(file, content, "utf8")
  return file
}

afterEach(async () => {
  for (const dir of created.splice(0)) {
    await fs.rm(dir, { recursive: true, force: true })
  }
})

describe("配置读取", () => {
  it("文件不存在时返回 null，表示使用默认规则", async () => {
    expect(await readRiskConfig(path.join(os.tmpdir(), "不存在的配置.json"))).toBeNull()
  })

  it("读取合法配置", async () => {
    const file = await tempFile(
      JSON.stringify({
        enabled: false,
        rules: [
          {
            id: "no-touch-dist",
            level: "danger",
            reason: "别动构建产物",
            target: "command",
            pattern: "\\bdist\\b",
          },
        ],
      }),
    )
    const config = await readRiskConfig(file)
    expect(config?.enabled).toBe(false)
    expect(config?.rules?.[0]?.id).toBe("no-touch-dist")
  })

  it("JSON 破损时报错并指出文件", async () => {
    const file = await tempFile("{ 这不是 json")
    await expect(readRiskConfig(file)).rejects.toThrow(/不是合法 JSON/)
  })
})

describe("配置校验", () => {
  const invalid: Array<[string, unknown]> = [
    ["根节点不是对象", []],
    ["enabled 不是布尔", { enabled: "yes" }],
    ["rules 不是数组", { rules: {} }],
    ["缺少 pattern", { rules: [{ id: "a", level: "warn", reason: "x", target: "command" }] }],
    [
      "level 非法",
      { rules: [{ id: "a", level: "info", reason: "x", target: "command", pattern: "a" }] },
    ],
    [
      "target 非法",
      { rules: [{ id: "a", level: "warn", reason: "x", target: "read", pattern: "a" }] },
    ],
  ]

  for (const [label, raw] of invalid) {
    it(`拒绝：${label}`, () => {
      expect(() => parseRiskConfig(raw)).toThrow()
    })
  }

  it("正则写错时在构建评估器阶段报出规则 id", () => {
    expect(() =>
      buildEvaluator({
        rules: [
          { id: "broken-rule", level: "warn", reason: "x", target: "command", pattern: "([未闭合" },
        ],
      }),
    ).toThrow(/broken-rule/)
  })
})

describe("规则合并", () => {
  it("新 id 追加，同 id 覆盖内置", () => {
    const evaluator = buildEvaluator({
      rules: [
        {
          id: "no-dist",
          level: "danger",
          reason: "别动 dist",
          target: "command",
          pattern: "\\bdist\\b",
        },
        {
          id: "sudo",
          level: "danger",
          reason: "改用我自己的说法",
          target: "command",
          pattern: "(?:^|\\n)\\s*sudo\\s",
        },
      ],
    })

    // 新规则生效
    expect(evaluator.assessCommand("mkdir dist").level).toBe("danger")
    // 内置规则仍在
    expect(evaluator.assessCommand("rm -rf build").level).toBe("danger")
    // 同 id 覆盖：文案换成用户的
    const sudo = evaluator.assessCommand("sudo ls")
    expect(sudo.findings.find((f) => f.id === "sudo")?.reason).toBe("改用我自己的说法")
  })

  it("关闭后不再标注，但评估器仍然可用（确认框还在）", () => {
    const evaluator = buildEvaluator({ enabled: false })
    expect(evaluator.enabled).toBe(false)
    expect(evaluator.assessCommand("rm -rf build").level).toBe("safe")
    expect(evaluator.assessWrite(".env", false).level).toBe("safe")
  })

  it("不传配置时用内置规则，默认开启", () => {
    const evaluator = buildEvaluator(null)
    expect(evaluator.enabled).toBe(true)
    expect(evaluator.assessCommand("rm -rf build").level).toBe("danger")
  })
})
