import { readFileTool } from "./read"
import { runCommandTool } from "./shell"
import { ToolRegistry } from "./types"

/** 内置工具清单。新增工具必须同时更新 AGENTS.md 与本文件 */
export function createToolRegistry(): ToolRegistry {
  return new ToolRegistry([readFileTool, runCommandTool])
}

export * from "./types"
export { readFileTool, runCommandTool }
