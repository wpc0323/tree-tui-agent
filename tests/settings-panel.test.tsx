import { describe, expect, it } from "bun:test"
import { testRender } from "@opentui/react/test-utils"
import { act } from "react"
import { ToolRegistry } from "../src/agent/tools/types"
import { App, type SendFn } from "../src/app"
import { Session } from "../src/core/session"
import type { ModelSettingsInput } from "../src/storage/settings"

type Setup = Awaited<ReturnType<typeof testRender>>

const send: SendFn = async () => ({ message: { role: "assistant", content: "好" } })

async function mount(options: {
  listModels?: () => Promise<string[]>
  onSaveSettings?: (next: ModelSettingsInput) => Promise<void>
  withoutSaver?: boolean
}): Promise<Setup> {
  const setup = await testRender(
    <App
      session={new Session()}
      send={send}
      tools={new ToolRegistry([])}
      workspaceRoot={process.cwd()}
      settings={{ baseUrl: "https://api.deepseek.com", apiKey: "sk-old", model: "deepseek-flash" }}
      listModels={options.listModels}
      onSaveSettings={
        options.withoutSaver ? undefined : (options.onSaveSettings ?? (async () => {}))
      }
    />,
    { width: 100, height: 26 },
  )
  await setup.renderOnce()
  return setup
}

async function press(setup: Setup, key: string, modifiers?: { ctrl?: boolean }): Promise<void> {
  await act(async () => {
    setup.mockInput.pressKey(key, modifiers)
    await new Promise((resolve) => setTimeout(resolve, 10))
  })
  await setup.flush()
}

describe("模型设置面板", () => {
  it("Ctrl+P 打开面板，输入框预填当前配置", async () => {
    const setup = await mount({ listModels: async () => ["deepseek-flash", "deepseek-v4-pro"] })
    await press(setup, "p", { ctrl: true })

    const frame = setup.captureCharFrame()
    expect(frame).toContain("Tab 切换字段")
    expect(frame).toContain("https://api.deepseek.com")
    expect(frame).toContain("deepseek-flash")
    // 模型列表是打开的瞬间拉取的
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()
    expect(setup.captureCharFrame()).toContain("deepseek-v4-pro")
    await setup.dispose()
  })

  it("再按一次 Ctrl+P 关闭面板并恢复输入框", async () => {
    const setup = await mount({ listModels: async () => [] })
    await press(setup, "p", { ctrl: true })
    expect(setup.captureCharFrame()).toContain("Tab 切换字段")

    await press(setup, "p", { ctrl: true })
    const frame = setup.captureCharFrame()
    expect(frame).not.toContain("Tab 切换字段")
    expect(frame).toContain("输入")
    await setup.dispose()
  })

  it("Tab 切换字段后编辑，Enter 保存改后的值", async () => {
    const saved: ModelSettingsInput[] = []
    const setup = await mount({
      listModels: async () => [],
      onSaveSettings: async (next) => {
        saved.push(next)
      },
    })

    await press(setup, "p", { ctrl: true })
    // 端点 → 密钥 → 模型
    await press(setup, "TAB")
    await press(setup, "TAB")
    await act(async () => {
      await setup.mockInput.typeText("-v4")
    })
    await press(setup, "RETURN")

    expect(saved).toHaveLength(1)
    expect(saved[0]?.model).toBe("deepseek-flash-v4")
    expect(saved[0]?.apiKey).toBe("sk-old")
    await setup.dispose()
  })

  it("拉取模型列表失败时在面板内提示原因", async () => {
    const setup = await mount({
      listModels: async () => {
        throw new Error("找不到 /models 接口")
      },
    })
    await press(setup, "p", { ctrl: true })
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20))
    })
    await setup.flush()

    expect(setup.captureCharFrame()).toContain("找不到 /models 接口")
    await setup.dispose()
  })

  it("没有保存通道时 Ctrl+P 不打开面板（避免开了关不掉）", async () => {
    const setup = await mount({ withoutSaver: true })
    await press(setup, "p", { ctrl: true })
    expect(setup.captureCharFrame()).not.toContain("Tab 切换字段")
    await setup.dispose()
  })
})
