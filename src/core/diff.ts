/**
 * 生成标准 unified diff，供 OpenTUI 的 `<diff>` 组件直接渲染。
 *
 * 限制：LCS 表大小有上限（默认 400 万格）。超出时退化为「整文件替换」的单一 hunk——
 * 输出依然合法、依然能看出改了什么，只是不精确到行。宁可粗，也不要因为超大文件卡死进程。
 */

export interface UnifiedDiffOptions {
  /** 文件路径，写进 --- / +++ 头 */
  path: string
  /** 每个 hunk 的上下文行数 */
  contextLines?: number
  /** LCS 表的格子上限，超过则退化 */
  maxCells?: number
}

type Op = { type: "equal" | "delete" | "insert"; text: string }

const DEFAULT_CONTEXT = 3
const DEFAULT_MAX_CELLS = 4_000_000

export function unifiedDiff(oldText: string, newText: string, options: UnifiedDiffOptions): string {
  if (oldText === newText) return ""

  const context = Math.max(0, options.contextLines ?? DEFAULT_CONTEXT)
  const maxCells = options.maxCells ?? DEFAULT_MAX_CELLS
  const a = splitLines(oldText)
  const b = splitLines(newText)
  const header = `--- a/${options.path}\n+++ b/${options.path}\n`

  if ((a.length + 1) * (b.length + 1) > maxCells) {
    return `${header}${renderCoarseHunk(a, b)}`
  }

  const ops = diffOps(a, b)
  const hunks = buildHunks(ops, context)
  if (hunks.length === 0) return ""
  return `${header}${hunks.join("\n")}\n`
}

export function countChanges(patch: string): { added: number; removed: number } {
  let added = 0
  let removed = 0
  for (const line of patch.split("\n")) {
    if (line.startsWith("+") && !line.startsWith("+++")) added += 1
    else if (line.startsWith("-") && !line.startsWith("---")) removed += 1
  }
  return { added, removed }
}

function splitLines(text: string): string[] {
  if (text === "") return []
  const lines = text.split("\n")
  // 与 read_file 保持一致：以换行结尾不额外算一条空行
  if (lines.length > 1 && lines.at(-1) === "") lines.pop()
  return lines
}

function diffOps(a: string[], b: string[]): Op[] {
  const n = a.length
  const m = b.length
  const width = m + 1
  const table = new Int32Array((n + 1) * width)

  for (let i = 1; i <= n; i += 1) {
    for (let j = 1; j <= m; j += 1) {
      table[i * width + j] =
        a[i - 1] === b[j - 1]
          ? (table[(i - 1) * width + (j - 1)] as number) + 1
          : Math.max(table[(i - 1) * width + j] as number, table[i * width + (j - 1)] as number)
    }
  }

  const reversed: Op[] = []
  let i = n
  let j = m
  while (i > 0 && j > 0) {
    if (a[i - 1] === b[j - 1]) {
      reversed.push({ type: "equal", text: a[i - 1] as string })
      i -= 1
      j -= 1
    } else if ((table[(i - 1) * width + j] as number) >= (table[i * width + (j - 1)] as number)) {
      reversed.push({ type: "delete", text: a[i - 1] as string })
      i -= 1
    } else {
      reversed.push({ type: "insert", text: b[j - 1] as string })
      j -= 1
    }
  }
  while (i > 0) {
    reversed.push({ type: "delete", text: a[i - 1] as string })
    i -= 1
  }
  while (j > 0) {
    reversed.push({ type: "insert", text: b[j - 1] as string })
    j -= 1
  }

  return reversed.reverse()
}

function buildHunks(ops: Op[], context: number): string[] {
  const changed: number[] = []
  ops.forEach((op, index) => {
    if (op.type !== "equal") changed.push(index)
  })
  if (changed.length === 0) return []

  const groups: Array<[number, number]> = []
  let start = changed[0] as number
  let end = start
  for (const index of changed.slice(1)) {
    if (index - end <= context * 2 + 1) {
      end = index
    } else {
      groups.push([start, end])
      start = index
      end = index
    }
  }
  groups.push([start, end])

  const hunks: string[] = []
  for (const [first, last] of groups) {
    const from = Math.max(0, first - context)
    const to = Math.min(ops.length - 1, last + context)

    let oldStart = 1
    let newStart = 1
    for (let index = 0; index < from; index += 1) {
      const type = (ops[index] as Op).type
      if (type !== "insert") oldStart += 1
      if (type !== "delete") newStart += 1
    }

    let oldCount = 0
    let newCount = 0
    const body: string[] = []
    for (let index = from; index <= to; index += 1) {
      const op = ops[index] as Op
      if (op.type === "equal") {
        oldCount += 1
        newCount += 1
        body.push(` ${op.text}`)
      } else if (op.type === "delete") {
        oldCount += 1
        body.push(`-${op.text}`)
      } else {
        newCount += 1
        body.push(`+${op.text}`)
      }
    }

    // 计数为 0 时起始行号按惯例写 0（`-0,0`），与 git 的输出一致
    const oldFrom = oldCount === 0 ? oldStart - 1 : oldStart
    const newFrom = newCount === 0 ? newStart - 1 : newStart
    hunks.push(`@@ -${oldFrom},${oldCount} +${newFrom},${newCount} @@\n${body.join("\n")}`)
  }

  return hunks
}

function renderCoarseHunk(a: string[], b: string[]): string {
  const body = [...a.map((line) => `-${line}`), ...b.map((line) => `+${line}`)]
  return `@@ -1,${a.length} +1,${b.length} @@\n${body.join("\n")}\n`
}
