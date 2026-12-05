import fs from "node:fs/promises"
import path from "node:path"

export class SandboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SandboxError"
  }
}

const IS_WINDOWS = process.platform === "win32"

/** Windows 保留设备名：读写这些名字会命中设备而非文件，`CON` 甚至会把终端当文件 */
const RESERVED_DEVICE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i

/**
 * 把模型给来的路径解析为工作目录内的绝对路径。
 *
 * 只做字符串前缀比较不够：`..` 能绕过字面判断，软链能把访问点甩到目录外，
 * `\\?\` 前缀能让 Windows 跳过路径规范化。因此分三层：
 *   1. 语法层：拒绝空字节、UNC、长路径前缀、保留设备名；
 *   2. 字面层：规范化后比较，快速失败；
 *   3. 真实层：解析 realpath 再比较，拦软链逃逸。
 */
export async function resolveInside(root: string, input: string): Promise<string> {
  const raw = input.trim()
  if (!raw) throw new SandboxError("路径不能为空。")
  assertSafeSyntax(raw)

  const rootAbs = path.resolve(root)
  const target = path.isAbsolute(raw) ? path.normalize(raw) : path.resolve(rootAbs, raw)

  if (!isInside(rootAbs, target)) {
    throw new SandboxError(`路径越出工作目录，已拒绝：${raw}。工作目录是 ${rootAbs}。`)
  }

  const realRoot = await realpathOrSelf(rootAbs)
  const realTarget = await realpathOrSelf(target)
  if (!isInside(realRoot, realTarget)) {
    throw new SandboxError(`路径经软链指向工作目录之外，已拒绝：${raw}。`)
  }

  return realTarget
}

function assertSafeSyntax(raw: string): void {
  if (raw.includes("\0")) {
    throw new SandboxError("路径包含空字节，已拒绝。")
  }
  if (!IS_WINDOWS) return

  if (/^\\\\[?.]\\/.test(raw)) {
    throw new SandboxError("不支持 \\\\?\\ 或 \\\\.\\ 形式的长路径——它们会绕过路径规范化。")
  }
  if (/^\\\\/.test(raw)) {
    throw new SandboxError("不支持 UNC 网络路径。")
  }

  const base = raw.split(/[\\/]/).at(-1) ?? ""
  const stem = base.split(".")[0] ?? ""
  if (RESERVED_DEVICE.test(stem)) {
    throw new SandboxError(`"${base}" 是 Windows 保留设备名，已拒绝。`)
  }
}

function isInside(root: string, target: string): boolean {
  const forCompare = (value: string) => (IS_WINDOWS ? value.toLowerCase() : value)
  const rootCmp = forCompare(root)
  const targetCmp = forCompare(target)

  if (targetCmp === rootCmp) return true
  // 必须是「根 + 分隔符」前缀，否则 C:\proj 会误判 C:\proj-other 为内部
  return targetCmp.startsWith(rootCmp.endsWith(path.sep) ? rootCmp : `${rootCmp}${path.sep}`)
}

/** 目标可能尚不存在（新建文件场景），逐级向上找到存在的祖先再拼回剩余部分 */
async function realpathOrSelf(target: string): Promise<string> {
  try {
    return await fs.realpath(target)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code !== "ENOENT" && code !== "ENOTDIR") throw error
    const parent = path.dirname(target)
    if (parent === target) return target
    return path.join(await realpathOrSelf(parent), path.basename(target))
  }
}
