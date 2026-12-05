import type { InputRenderable, KeyEvent } from "@opentui/core"
import { useKeyboard } from "@opentui/react"
import { useEffect, useRef, useState } from "react"
import type { ModelSettingsInput } from "../storage/settings"

export interface SettingsPanelProps {
  initial: ModelSettingsInput
  /** 从端点拉到的模型名；为空表示没拉到 */
  models: string[]
  modelError?: string | null
  onSave: (next: ModelSettingsInput) => void
  onCancel: () => void
}

const FIELDS = [
  { key: "baseUrl", label: "端点", placeholder: "https://api.deepseek.com" },
  { key: "apiKey", label: "密钥", placeholder: "sk-..." },
  { key: "model", label: "模型", placeholder: "deepseek-flash" },
] as const

const MODEL_HINT_LIMIT = 8

export function SettingsPanel({
  initial,
  models,
  modelError,
  onSave,
  onCancel,
}: SettingsPanelProps) {
  const [active, setActive] = useState(0)
  const refs = useRef<Array<InputRenderable | null>>([])

  useEffect(() => {
    refs.current[active]?.focus()
  }, [active])

  useKeyboard((key: KeyEvent) => {
    const name = key.name?.toLowerCase()

    if (name === "tab") {
      setActive((current) => (current + 1) % FIELDS.length)
      return
    }
    if (name === "escape") {
      onCancel()
      return
    }
    if (name === "return") {
      onSave({
        baseUrl: refs.current[0]?.value ?? initial.baseUrl,
        apiKey: refs.current[1]?.value ?? initial.apiKey,
        model: refs.current[2]?.value ?? initial.model,
      })
    }
  })

  const hint =
    models.length > 0
      ? `可用：${models.slice(0, MODEL_HINT_LIMIT).join(", ")}${models.length > MODEL_HINT_LIMIT ? " …" : ""}`
      : (modelError ?? "正在获取模型列表…")

  return (
    <box
      border
      borderColor="#7aa2f7"
      title="模型设置"
      style={{ flexShrink: 0, flexDirection: "column", paddingLeft: 1, paddingRight: 1 }}
    >
      {FIELDS.map((field, index) => (
        <box key={field.key} style={{ flexDirection: "row" }}>
          <text fg={index === active ? "#ffffff" : "#8a8a8a"} content={`${field.label}  `} />
          <box style={{ flexGrow: 1 }}>
            <input
              ref={(element) => {
                refs.current[index] = element
              }}
              focused={index === active}
              value={initial[field.key]}
              placeholder={field.placeholder}
            />
          </box>
        </box>
      ))}

      <text fg={models.length > 0 ? "#9ece6a" : "#6b6b6b"} content={hint} />
      <text fg="#6b6b6b" content="Tab 切换字段 · Enter 保存 · Esc 取消" />
    </box>
  )
}
