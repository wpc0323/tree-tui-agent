import { describe, expect, it } from "bun:test"
import { Session } from "../src/core/session"
import { buildTreeRows, labelOf, pathIdsOf } from "../src/ui/tree-rows"

const user = (content: string) => ({ role: "user" as const, content })
const assistant = (content: string) => ({ role: "assistant" as const, content })

describe("树行拍平", () => {
  it("按深度优先顺序输出，并标出当前节点", () => {
    const session = new Session()
    const q = session.append(user("问题"))
    const a = session.append(assistant("回答"))
    const b = session.appendTo(q.id, assistant("另一种回答"))
    session.setLeaf(b.id)

    const rows = buildTreeRows(session, new Set())
    expect(rows.map((row) => row.id)).toEqual([q.id, a.id, b.id])
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 1])
    expect(rows.filter((row) => row.isLeaf).map((row) => row.id)).toEqual([b.id])
  })

  it("折叠父节点后其子树不再出现", () => {
    const session = new Session()
    const q = session.append(user("问题"))
    session.append(assistant("回答"))
    session.append(user("追问"))

    const full = buildTreeRows(session, new Set())
    expect(full).toHaveLength(3)

    const collapsed = buildTreeRows(session, new Set([q.id]))
    expect(collapsed).toHaveLength(1)
    expect(collapsed[0]?.collapsed).toBe(true)
  })

  it("标记哪些节点在当前路径上，供界面淡显其他分支", () => {
    const session = new Session()
    const q = session.append(user("问题"))
    const a = session.append(assistant("回答"))
    const side = session.appendTo(q.id, assistant("旁支"))
    session.setLeaf(a.id)

    const rows = buildTreeRows(session, new Set())
    const onPath = rows.filter((row) => row.onPath).map((row) => row.id)
    expect(onPath).toContain(q.id)
    expect(onPath).toContain(a.id)
    expect(onPath).not.toContain(side.id)
  })

  it("压缩节点也生成一行，标签带覆盖条数", () => {
    const session = new Session()
    session.append(user("很早的问题"))
    session.appendCompaction("聊了很久")

    const rows = buildTreeRows(session, new Set())
    const last = rows.at(-1)
    expect(last?.kind).toBe("compaction")
    expect(last?.label).toContain("摘要")
  })

  it("路径 id 用于切换后自动展开", () => {
    const session = new Session()
    session.append(user("一"))
    const a = session.append(assistant("二"))
    const rows = pathIdsOf(session)
    expect(rows).toContain(a.id)
  })
})

describe("标签生成", () => {
  it("用户消息带「你：」前缀，过长截断", () => {
    const session = new Session()
    const node = session.append(user("这是一段相当长的用户输入内容，足够触发标签截断逻辑了"))
    expect(labelOf(node)).toStartWith("你：")
    expect(labelOf(node)).toContain("…")
  })

  it("助手只发起工具调用时显示工具名", () => {
    const session = new Session()
    const node = session.append({
      role: "assistant",
      content: null,
      tool_calls: [
        { id: "c1", type: "function", function: { name: "read_file", arguments: "{}" } },
      ],
    })
    expect(labelOf(node)).toContain("read_file")
  })

  it("助手既无内容也无工具调用时给出占位", () => {
    const session = new Session()
    const node = session.append({ role: "assistant", content: null })
    expect(labelOf(node)).toContain("无内容")
  })
})
