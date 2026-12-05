import fs from "node:fs/promises"
import path from "node:path"
import { resolveInside, SandboxError } from "../sandbox"
import type { Tool } from "./types"

const DEFAULT_LIMIT = 400
const MAX_LIMIT = 2000
const MAX_BYTES = 256 * 1024

export const readFileTool: Tool = {
  name: "read_file",
  description:
    "读取工作目录内的文本文件，返回带行号的内容。大文件用 offset/limit 分段读取，offset 从 1 开始。",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对于工作目录的路径，也可用工作目录内的绝对路径" },
      offset: { type: "number", description: "起始行号，从 1 开始，默认 1" },
      limit: {
        type: "number",
        description: `本次最多读取多少行，默认 ${DEFAULT_LIMIT}，上限 ${MAX_LIMIT}`,
      },
    },
    required: ["path"],
    additionalProperties: false,
  },

  async execute(args, context) {
    const rawPath = args.path
    if (typeof rawPath !== "string") throw new SandboxError("参数 path 必须是字符串。")

    const offset = toPositiveInt(args.offset, 1)
    const limit = Math.min(toPositiveInt(args.limit, DEFAULT_LIMIT), MAX_LIMIT)

    const absolute = await resolveInside(context.root, rawPath)
    const stat = await fs.stat(absolute).catch(() => null)
    if (!stat) throw new Error(`文件不存在：${rawPath}`)
    if (stat.isDirectory()) throw new Error(`${rawPath} 是目录，不是文件。`)

    if (stat.size > MAX_BYTES) {
      throw new Error(
        `文件过大（${Math.round(stat.size / 1024)} KB，上限 ${MAX_BYTES / 1024} KB）。请改用其他方式读取。`,
      )
    }

    const buffer = await fs.readFile(absolute)
    if (buffer.includes(0)) throw new Error(`${rawPath} 看起来是二进制文件，不予读取。`)

    const text = buffer.toString("utf8")
    const lines = text.split(/\r?\n/)
    // 以换行结尾的文件不该多出一条空行，否则行号与编辑器对不上
    if (lines.length > 1 && lines.at(-1) === "") lines.pop()
    const total = lines.length
    const start = Math.min(offset, total === 0 ? 1 : total)
    const end = Math.min(start + limit - 1, total)
    const slice = lines.slice(start - 1, end)
    const relative = path.relative(context.root, absolute) || path.basename(absolute)

    const header = `# ${relative}（第 ${start}-${end} 行，共 ${total} 行）`
    const numbered = slice.map((line, index) => `${String(start + index).padStart(5)}| ${line}`)
    const truncated = end < total

    return [
      header,
      ...numbered,
      truncated ? `（未读完，剩余 ${total - end} 行。继续读取请用 offset=${end + 1}）` : "",
    ]
      .filter((line) => line !== "")
      .join("\n")
  },
}

function toPositiveInt(value: unknown, fallback: number): number {
  if (value === undefined || value === null) return fallback
  const parsed = typeof value === "number" ? value : Number(value)
  if (!Number.isFinite(parsed) || parsed < 1) return fallback
  return Math.floor(parsed)
}
