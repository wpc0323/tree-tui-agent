/**
 * 键位集中定义。新增键位必须同步更新这里与界面提示（AGENTS.md 第 3 节）。
 */
export const KEYMAP = {
  /** 在输入框与会话树之间切换焦点 */
  focusTree: "ctrl+b",
  /** 提交输入内容 */
  submit: "return",
  /** 退出（由 renderer 的 exitOnCtrlC 处理，这里仅登记） */
  quit: "ctrl+c",
  /** 会话树内：上下移动选中 */
  moveUp: "up",
  moveDown: "down",
  /** 会话树内：折叠 / 展开 */
  fold: "left",
  unfold: "right",
  /** 会话树内：切到选中节点 */
  switchLeaf: "return",
  /** 会话树内：回到输入框 */
  backToComposer: "escape",
} as const

export const HINTS = {
  composer: "Enter 发送 · Ctrl+B 进会话树 · Ctrl+C 退出",
  tree: "↑↓ 移动 · ←→ 折叠 · Enter 切换 · Ctrl+B 返回",
} as const
