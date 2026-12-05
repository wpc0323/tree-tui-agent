import path from "node:path"

const APP_DIR = "tree-tui-agent"

/**
 * 用户数据目录。会话、快照、配置文件都放这里，
 * 不写进项目目录——否则换一个仓库就要重配，也会把个人偏好带进别人的项目。
 */
export function dataDir(): string {
  if (process.platform === "win32") {
    const base = process.env.LOCALAPPDATA
    if (base) return path.join(base, APP_DIR)
    return path.join(process.env.USERPROFILE ?? ".", ".tree-tui-agent")
  }
  const base = process.env.XDG_CONFIG_HOME ?? path.join(process.env.HOME ?? ".", ".config")
  return path.join(base, APP_DIR)
}

export function configFile(): string {
  return path.join(dataDir(), "config.json")
}

export function sessionsFile(): string {
  return path.join(dataDir(), "sessions.db")
}

export function reposDir(): string {
  return path.join(dataDir(), "repos")
}
