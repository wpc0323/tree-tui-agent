import fs from "node:fs/promises"
import path from "node:path"
import { countChanges, unifiedDiff } from "../../core/diff"
import { defaultRiskEvaluator } from "../danger"
import { resolveInside, SandboxError } from "../sandbox"
import type { Tool } from "./types"

const MAX_CONTENT_BYTES = 256 * 1024

export const writeFileTool: Tool = {
  name: "write_file",
  description:
    "把完整内容写入工作目录内的文件：文件不存在则新建，存在则整体覆盖。写入前会展示 diff 并请用户确认，用户拒绝时不会改动文件。不要用它做局部替换，请给出完整的新内容。",
  parameters: {
    type: "object",
    properties: {
      path: { type: "string", description: "相对于工作目录的路径" },
      content: { type: "string", description: "文件的完整新内容" },
    },
    required: ["path", "content"],
    additionalProperties: false,
  },

  async execute(args, context) {
    const rawPath = args.path
    const content = args.content
    if (typeof rawPath !== "string") throw new SandboxError("参数 path 必须是字符串。")
    if (typeof content !== "string") throw new SandboxError("参数 content 必须是字符串。")

    const byteLength = new TextEncoder().encode(content).byteLength
    if (byteLength > MAX_CONTENT_BYTES) {
      throw new Error(
        `内容过大（${Math.round(byteLength / 1024)} KB，上限 ${MAX_CONTENT_BYTES / 1024} KB）。请拆分后分次写入。`,
      )
    }

    const absolute = await resolveInside(context.root, rawPath)
    const relative = path.relative(context.root, absolute) || path.basename(absolute)

    const stat = await fs.stat(absolute).catch(() => null)
    if (stat?.isDirectory()) throw new Error(`${relative} 是目录，不能写入。`)

    const previous = stat ? (await fs.readFile(absolute)).toString("utf8") : null
    if (previous?.includes("\0")) {
      throw new Error(`${relative} 是二进制文件，拒绝覆盖。`)
    }

    if (previous === content) {
      return `内容没有变化，未写入 ${relative}。`
    }

    const patch = unifiedDiff(previous ?? "", content, { path: relative })
    const { added, removed } = countChanges(patch)
    const isNew = previous === null

    const approved = context.approve
      ? await context.approve({
          kind: "file-write",
          title: `${isNew ? "新建" : "覆盖"} ${relative}`,
          detail: isNew ? `新增 ${added} 行` : `+${added} / -${removed} 行`,
          preview: patch,
          risk: (context.risk ?? defaultRiskEvaluator).assessWrite(relative, isNew),
        })
      : false

    if (!approved) {
      return `用户拒绝了写入 ${relative}，文件未改动。`
    }

    await fs.mkdir(path.dirname(absolute), { recursive: true })
    await fs.writeFile(absolute, content, "utf8")

    return isNew
      ? `已新建 ${relative}（${added} 行）`
      : `已覆盖 ${relative}（+${added} / -${removed} 行）`
  },
}
