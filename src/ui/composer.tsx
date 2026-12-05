import type { InputRenderable } from "@opentui/core"
import { useRef } from "react"

export interface ComposerProps {
  onSubmit: (value: string) => void
  busy?: boolean
}

export function Composer({ onSubmit, busy }: ComposerProps) {
  const inputRef = useRef<InputRenderable>(null)

  return (
    <input
      ref={inputRef}
      focused={!busy}
      placeholder={busy ? "等待模型回复…" : "说点什么，Enter 发送"}
      onSubmit={(value) => {
        // 提交后必须清空，否则下一轮会把上一轮的文字接在前面
        if (inputRef.current) inputRef.current.value = ""
        onSubmit(value)
      }}
    />
  )
}
