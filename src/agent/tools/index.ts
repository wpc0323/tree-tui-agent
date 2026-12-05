import { readFileTool } from "./read"
import { runCommandTool } from "./shell"
import { ToolRegistry } from "./types"
import { writeFileTool } from "./write"

/** 内置工具清单。新增工具必须同时更新 AGENTS.md 与本文件 */
export function createToolRegistry(): ToolRegistry {
  return new ToolRegistry([readFileTool, writeFileTool, runCommandTool])
}

export * from "./types"
export { readFileTool, runCommandTool, writeFileTool }
