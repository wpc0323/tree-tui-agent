/**
 * 键位集中定义。新增键位必须同步更新这里与界面提示（AGENTS.md 第 3 节）。
 */
export const KEYMAP = {
  /** 在输入框与会话树之间切换焦点 */
  focusTree: "ctrl+b",
  /** 打开模型设置面板（注意不要用 ctrl+m：终端里等同回车） */
  settings: "ctrl+p",
  /** 打开会话列表 */
  sessions: "ctrl+l",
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
  /** 会话树内：切到选中节点（回到该消息的时刻） */
  switchLeaf: "return",
  /** 会话树内：编辑重发选中消息（退回父节点并回填原文） */
  editResend: "e",
  /** 会话树内：回到输入框 */
  backToComposer: "escape",
} as const

export const HINTS = {
  composer: "Enter 发送 · ^B 树 · ^L 会话 · ^P 模型 · ^C 退出",
  settings: "Tab 切换字段 · Enter 保存 · Esc 取消",
  sessions: "↑↓ 选择 · Enter 切换 · ^N 新建 · ^L 关闭",
  tree: "Enter 全屏 · ↑↓ 移动 · ←→ 折叠 · e 编辑 · ^B 返回",
  treeFullscreen: "↑↓ 移动 · ←→ 折叠 · Enter 切换 · e 编辑 · ^B 返回",
} as const
