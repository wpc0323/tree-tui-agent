import path from "node:path"
import { defaultRiskEvaluator } from "../danger"
import { resolveInside, SandboxError } from "../sandbox"
import type { Tool } from "./types"

const DEFAULT_TIMEOUT_MS = 30_000
const MAX_TIMEOUT_MS = 120_000
/** 两个输出流共享这一份预算，避免 yes 这类命令把内存吃满 */
const MAX_OUTPUT_BYTES = 64 * 1024

const IS_WINDOWS = process.platform === "win32"
/** 杀掉进程后给管道关闭留的宽限期，避免读取永远挂住 */
const KILL_GRACE_MS = 3000

interface Captured {
  text: string
  truncated: boolean
}

interface Budget {
  used: number
}

export const runCommandTool: Tool = {
  name: "run_command",
  description:
    "在工作目录内执行一条 shell 命令并返回输出。出于安全考虑，每次执行前都会请用户确认；用户拒绝时命令不会运行。命令会超时终止，输出过多会被截断。",
  parameters: {
    type: "object",
    properties: {
      command: { type: "string", description: "要执行的命令，单行" },
      cwd: { type: "string", description: "相对工作目录的运行位置，默认工作目录本身" },
      timeoutMs: {
        type: "number",
        description: `超时毫秒数，默认 ${DEFAULT_TIMEOUT_MS}，上限 ${MAX_TIMEOUT_MS}`,
      },
    },
    required: ["command"],
    additionalProperties: false,
  },

  async execute(args, context) {
    const command = typeof args.command === "string" ? args.command.trim() : ""
    if (!command) throw new SandboxError("参数 command 必须是非空字符串。")

    const cwd = await resolveInside(context.root, typeof args.cwd === "string" ? args.cwd : ".")
    const timeoutMs = clampTimeout(args.timeoutMs)

    const approved = context.approve
      ? await context.approve({
          kind: "command",
          title: `执行命令：${command}`,
          detail: `工作目录：${path.relative(context.root, cwd) || "."}`,
          risk: (context.risk ?? defaultRiskEvaluator).assessCommand(command),
        })
      : false

    if (!approved) {
      return "用户拒绝了这次命令执行。如果确实需要，请换一种方式，或先说明为什么要跑它。"
    }

    const outcome = await spawnCommand(command, cwd, timeoutMs)
    return formatOutcome(command, outcome)
  },
}

function clampTimeout(value: unknown): number {
  if (value === undefined || value === null) return DEFAULT_TIMEOUT_MS
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed <= 0) return DEFAULT_TIMEOUT_MS
  return Math.min(Math.floor(parsed), MAX_TIMEOUT_MS)
}

interface Outcome {
  stdout: string
  stderr: string
  exitCode: number | null
  truncated: boolean
  timedOut: boolean
}

async function spawnCommand(command: string, cwd: string, timeoutMs: number): Promise<Outcome> {
  const argv = IS_WINDOWS ? ["cmd.exe", "/d", "/s", "/c", command] : ["/bin/sh", "-c", command]

  const proc = Bun.spawn(argv, {
    cwd,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    // POSIX 下独立进程组，kill(-pid) 才能连子进程一起收掉
    detached: !IS_WINDOWS,
  })

  let timedOut = false
  const budget: Budget = { used: 0 }
  let overflow = false

  const abort = () => {
    void killTree(proc.pid)
  }

  const onOverflow = () => {
    overflow = true
    abort()
  }

  const timer = setTimeout(() => {
    timedOut = true
    abort()
  }, timeoutMs)

  const stdoutCapture: Captured = { text: "", truncated: false }
  const stderrCapture: Captured = { text: "", truncated: false }

  try {
    const reading = Promise.all([
      pump(proc.stdout, stdoutCapture, budget, onOverflow),
      pump(proc.stderr, stderrCapture, budget, onOverflow),
    ])

    // 万一子进程杀不干净、管道迟迟不关，也不能让这里无限等待
    await Promise.race([reading, delay(KILL_GRACE_MS)])
    const exitCode = await Promise.race([proc.exited, delay(500).then(() => null)])

    return {
      stdout: stdoutCapture.text,
      stderr: stderrCapture.text,
      exitCode,
      truncated: overflow || stdoutCapture.truncated || stderrCapture.truncated,
      timedOut,
    }
  } finally {
    clearTimeout(timer)
  }
}

/**
 * 杀进程树。
 * 只 kill 外层 shell 不够：Windows 上 cmd 的子进程会继续持有管道，导致读取挂住。
 */
async function killTree(pid: number): Promise<void> {
  if (IS_WINDOWS) {
    Bun.spawn(["taskkill", "/pid", String(pid), "/t", "/f"], {
      stdout: "ignore",
      stderr: "ignore",
    })
    return
  }
  try {
    process.kill(-pid, "SIGKILL")
  } catch {
    try {
      process.kill(pid, "SIGKILL")
    } catch {
      // 已经退出
    }
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

async function pump(
  stream: ReadableStream<Uint8Array> | undefined,
  capture: Captured,
  budget: Budget,
  onOverflow: () => void,
): Promise<void> {
  if (!stream) return

  const reader = stream.getReader()
  const decoder = new TextDecoder()

  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break

      const remaining = MAX_OUTPUT_BYTES - budget.used
      if (value.byteLength > remaining) {
        if (remaining > 0) {
          capture.text += decoder.decode(value.subarray(0, remaining))
          budget.used += remaining
        }
        capture.truncated = true
        // 停止读取后管道会反压住子进程，直接取消并杀进程树
        onOverflow()
        await reader.cancel().catch(() => {})
        break
      }

      budget.used += value.byteLength
      capture.text += decoder.decode(value, { stream: true })
    }
  } catch {
    // 进程被杀时读取会抛错，已捕获的内容仍然有效
  } finally {
    capture.text += decoder.decode()
  }
}

function formatOutcome(command: string, outcome: Outcome): string {
  const lines: string[] = [`$ ${command}`]

  if (outcome.timedOut) {
    lines.push("⚠ 命令超时，已被终止。")
  }
  lines.push(`退出码：${outcome.exitCode ?? "(被终止)"}`)

  const stdout = outcome.stdout.trimEnd()
  const stderr = outcome.stderr.trimEnd()

  if (stdout) {
    lines.push("", "--- 标准输出 ---", stdout)
  }
  if (stderr) {
    lines.push("", "--- 标准错误 ---", stderr)
  }
  if (!stdout && !stderr) {
    lines.push("(无输出)")
  }
  if (outcome.truncated) {
    lines.push("", `(输出超过 ${MAX_OUTPUT_BYTES / 1024} KB，已截断并终止命令)`)
  }

  return lines.join("\n")
}
