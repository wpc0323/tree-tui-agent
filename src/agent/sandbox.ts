import fs from "node:fs/promises"
import path from "node:path"

export class SandboxError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SandboxError"
  }
}

/**
 * 把模型给来的路径解析为工作目录内的绝对路径。
 *
 * 只做字符串前缀比较是不够的：`..` 能绕过字面判断，软链能把访问点甩到目录外。
 * 因此先做字面校验快速失败，再解析真实路径二次校验。
 */
export async function resolveInside(root: string, input: string): Promise<string> {
  const raw = input.trim()
  if (!raw) throw new SandboxError("路径不能为空。")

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

function isInside(root: string, target: string): boolean {
  const normalizeForCompare = (value: string) =>
    process.platform === "win32" ? value.toLowerCase() : value
  const rootCmp = normalizeForCompare(root)
  const targetCmp = normalizeForCompare(target)

  if (targetCmp === rootCmp) return true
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
