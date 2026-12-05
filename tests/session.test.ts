import { describe, expect, it } from "bun:test"
import { assertTreeIntegrity, InvariantError } from "../src/core/invariants"
import { Session, SessionError, type SessionNode } from "../src/core/session"
import type { ChatMessage } from "../src/core/types"

const user = (content: string): ChatMessage => ({ role: "user", content })
const assistant = (content: string): ChatMessage => ({ role: "assistant", content })

function fixedIds(count: number) {
  let n = 0
  return () => {
    n += 1
    if (n > count) throw new Error("生成的 id 超出预期数量")
    return `n${n}`
  }
}

describe("Session 基本信息", () => {
  it("空会话没有 leaf，上下文为空", () => {
    const session = new Session()
    expect(session.leafId).toBeNull()
    expect(session.size).toBe(0)
    expect(session.buildContext()).toEqual([])
  })

  it("空会话传 systemPrompt 时只有 system", () => {
    const session = new Session()
    expect(session.buildContext("你是助手")).toEqual([{ role: "system", content: "你是助手" }])
  })

  it("追加后 leaf 跟随新节点", () => {
    const session = new Session({ generateId: fixedIds(2) })
    const first = session.append(user("一"))
    expect(session.leafId).toBe(first.id)
    const second = session.append(assistant("二"))
    expect(session.leafId).toBe(second.id)
    expect(session.size).toBe(2)
  })
})

describe("上下文重建", () => {
  it("按 root → leaf 顺序输出，system 在最前", () => {
    const session = new Session()
    session.append(user("问题"))
    session.append(assistant("回答"))
    session.append(user("追问"))

    const context = session.buildContext("你是助手")
    expect(context.map((m) => m.role)).toEqual(["system", "user", "assistant", "user"])
    expect(context.map((m) => m.content)).toEqual(["你是助手", "问题", "回答", "追问"])
  })

  it("工具消息也在上下文里", () => {
    const session = new Session()
    session.append(user("读文件"))
    session.append({
      role: "assistant",
      content: null,
      tool_calls: [{ id: "c1", type: "function", function: { name: "read", arguments: "{}" } }],
    })
    session.append({ role: "tool", content: "文件内容", tool_call_id: "c1" })

    const context = session.buildContext()
    expect(context.map((m) => m.role)).toEqual(["user", "assistant", "tool"])
  })

  it("reasoning_content 永不进入上下文", () => {
    const session = new Session()
    session.append(user("问题"))
    session.append({ role: "assistant", content: "答案", reasoning_content: "先想一想" })

    const context = session.buildContext()
    const assistantMessage = context[1]
    expect(assistantMessage).toBeDefined()
    expect(assistantMessage).not.toHaveProperty("reasoning_content")
    expect(assistantMessage?.content).toBe("答案")
  })

  it("返回的是副本，改动它不影响会话", () => {
    const session = new Session()
    session.append(user("原始"))
    const context = session.buildContext()
    const first = context[0]
    if (first) first.content = "被篡改"
    expect(session.buildContext()[0]?.content).toBe("原始")
  })
})

describe("分支：切回旧节点后读不到后续", () => {
  it("setLeaf 到中间节点后，上下文被截断", () => {
    const session = new Session()
    const q1 = session.append(user("问题一"))
    const a1 = session.append(assistant("回答一"))
    session.append(user("问题二"))
    session.append(assistant("回答二"))

    session.setLeaf(a1.id)

    expect(session.buildContext().map((m) => m.content)).toEqual(["问题一", "回答一"])
    expect(session.ancestry().map((node) => node.id)).toEqual([a1.id, q1.id])
  })

  it("从中间节点分叉，两条分支共享祖先但互不可见", () => {
    const session = new Session()
    session.append(user("问题"))
    const a1 = session.append(assistant("方案 A"))

    const b1 = session.appendTo(a1.id, assistant("方案 B 的回答"))
    expect(session.leafId).toBe(b1.id)

    session.setLeaf(a1.id)
    const contextA = session.buildContext().map((m) => m.content)
    expect(contextA).toEqual(["问题", "方案 A"])

    session.setLeaf(b1.id)
    const contextB = session.buildContext().map((m) => m.content)
    expect(contextB).toEqual(["问题", "方案 A", "方案 B 的回答"])
    expect(contextB).not.toContain("方案 A 分支后续")
  })

  it("同一父节点下的多条回答作为兄弟并存，按插入顺序返回", () => {
    const session = new Session()
    const q = session.append(user("同一个问题"))
    const first = session.appendTo(q.id, assistant("回答一"))
    const second = session.appendTo(q.id, assistant("回答二"))

    expect(session.childrenOf(q.id)).toEqual([first.id, second.id])
    expect(session.childrenOf(null)).toEqual([q.id])
  })

  it("setLeaf(null) 回到空会话，上下文为空", () => {
    const session = new Session()
    session.append(user("问题"))
    session.setLeaf(null)
    expect(session.buildContext()).toEqual([])
  })
})

describe("Session 错误处理", () => {
  it("切到不存在的节点会报错", () => {
    const session = new Session()
    expect(() => session.setLeaf("不存在")).toThrow(SessionError)
  })

  it("在不存在的父节点下追加会报错", () => {
    const session = new Session()
    expect(() => session.appendTo("不存在", user("x"))).toThrow(SessionError)
  })

  it("id 冲突会报错，避免覆盖已有历史", () => {
    const session = new Session({ generateId: () => "same" })
    session.append(user("一"))
    expect(() => session.append(user("二"))).toThrow(/节点 id 重复/)
  })
})

describe("结构校验", () => {
  const node = (id: string, parentId: string | null): SessionNode => ({
    kind: "message",
    id,
    parentId,
    message: user(id),
    createdAt: 0,
  })

  it("合法树通过校验", () => {
    expect(() =>
      assertTreeIntegrity([node("a", null), node("b", "a"), node("c", "b")], "c"),
    ).not.toThrow()
  })

  it("父节点缺失时报错", () => {
    expect(() => assertTreeIntegrity([node("b", "missing")], "b")).toThrow(InvariantError)
  })

  it("存在环时报错", () => {
    expect(() => assertTreeIntegrity([node("a", "b"), node("b", "a")], "a")).toThrow(/环/)
  })

  it("leaf 指向不存在的节点时报错", () => {
    expect(() => assertTreeIntegrity([node("a", null)], "ghost")).toThrow(/leaf/)
  })

  it("真实会话在任意操作后都保持合法", () => {
    const session = new Session()
    const q = session.append(user("问题"))
    const a = session.append(assistant("回答"))
    session.appendTo(q.id, assistant("另一条回答"))
    session.setLeaf(a.id)

    expect(() => assertTreeIntegrity(session.allNodes(), session.leafId)).not.toThrow()
  })
})
