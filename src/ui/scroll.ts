/**
 * 视口跟随：让选中的那一行尽量落在可视区**中间 50%** 里。
 *
 * 只在越出中带时才滚动——每移动一格就重算居中会让画面不停抖动，
 * 而固定「中间 50%」能让远处的节点自然滑出、原本在画面外的节点自然滑入。
 */
export const MIDDLE_BAND = { start: 0.25, end: 0.75 } as const

export interface ScrollInput {
  /** 选中行在内容中的起始行号 */
  offset: number
  /** 选中行占几行（正文展开、竖线都会增加行数） */
  rowHeight: number
  /** 当前滚动位置 */
  scrollTop: number
  /** 可视区高度（行） */
  viewport: number
  /** 可滚动的最大位置 */
  maxScroll: number
}

export function ensureVisibleCentered(input: ScrollInput): number {
  const { offset, rowHeight, scrollTop, viewport, maxScroll } = input
  if (viewport <= 0) return scrollTop

  const bandTop = scrollTop + viewport * MIDDLE_BAND.start
  const bandBottom = scrollTop + viewport * MIDDLE_BAND.end
  const rowTop = offset
  const rowBottom = offset + rowHeight

  // 完全落在中带里就不动，避免小幅抖动
  if (rowTop >= bandTop && rowBottom <= bandBottom) return scrollTop

  const target = Math.round(offset - viewport / 2 + rowHeight / 2)
  return Math.max(0, Math.min(target, Math.max(0, maxScroll)))
}

/** 根据「哪些行有展开正文 / 竖线」算出每行的实际高度 */
export function rowHeights(
  rows: Array<{ id: string; hasChildren: boolean; collapsed: boolean; preview: string }>,
  selectedId: string | null,
): number[] {
  return rows.map((row) => {
    const preview = selectedId === row.id && row.preview.length > 0 ? 1 : 0
    const spine = row.hasChildren && !row.collapsed ? 1 : 0
    return 1 + preview + spine
  })
}
