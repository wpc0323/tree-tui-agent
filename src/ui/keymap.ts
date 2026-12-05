/**
 * 键位集中定义。新增键位必须同步更新所在处的提示文字（AGENTS.md 第 3 节）。
 */
export const KEYMAP = {
  /** 提交输入内容 */
  submit: "return",
  /** 退出（由 renderer 的 exitOnCtrlC 处理，这里仅登记） */
  quit: "ctrl+c",
} as const

export const HINTS = {
  submit: "Enter 发送",
  quit: "Ctrl+C 退出",
} as const
