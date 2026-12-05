import type { InputRenderable } from "@opentui/core"
import { useEffect, useRef } from "react"

export interface ComposerProps {
  onSubmit: (value: string) => void
  disabled?: boolean
  placeholder?: string
  /** 由外部填入的草稿（编辑重发时把选中消息放回输入框） */
  draft?: string
}

export function Composer({ onSubmit, disabled, placeholder, draft }: ComposerProps) {
  const inputRef = useRef<InputRenderable>(null)

  useEffect(() => {
    if (draft === undefined) return
    if (inputRef.current) inputRef.current.value = draft
  }, [draft])

  return (
    <input
      ref={inputRef}
      focused={!disabled}
      placeholder={placeholder ?? (disabled ? "等待模型回复…" : "说点什么，Enter 发送")}
      onSubmit={(value) => {
        // 提交后必须清空，否则下一轮会把上一轮的文字接在前面
        if (inputRef.current) inputRef.current.value = ""
        onSubmit(value)
      }}
    />
  )
}
