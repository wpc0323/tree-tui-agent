import { describe, expect, it } from "bun:test"
import { Session } from "../src/core/session"
import {
  buildTreeRows,
  currentUserNodeId,
  pathIdsOf,
  previewLine,
  rowLine,
  spineLine,
} from "../src/ui/tree-rows"

const user = (content: string) => ({ role: "user" as const, content })
const assistant = (content: string) => ({ role: "assistant" as const, content })

describe("树只列我的消息", () => {
  it("助手回复不单独成行，用户消息环环相扣", () => {
    const session = new Session()
    const q1 = session.append(user("第一问"))
    session.append(assistant("第一答"))
    const q2 = session.append(user("第二问"))
    session.append(assistant("第二答"))

    const rows = buildTreeRows(session, new Set())
    expect(rows.map((row) => row.label)).toEqual(["你", "你"])
    expect(rows.map((row) => row.depth)).toEqual([0, 1])
    expect(rows.map((row) => row.id)).toEqual([q1.id, q2.id])
    expect(rows[1]?.preview).toBe("第二问")
  })

  it("当前节点是 leaf 的最近用户消息", () => {
    const session = new Session()
    const q1 = session.append(user("第一问"))
    session.append(assistant("第一答"))
    expect(currentUserNodeId(session)).toBe(q1.id)

    const q2 = session.append(user("第二问"))
    expect(currentUserNodeId(session)).toBe(q2.id)
  })

  it("压缩节点不出现在树里", () => {
    const session = new Session()
    session.append(user("问"))
    session.appendCompaction("摘要")
    const rows = buildTreeRows(session, new Set())
    expect(rows).toHaveLength(1)
    expect(rows[0]?.label).toBe("你")
  })
})

describe("竖线主干（git 图风格）", () => {
  it("分支用 ├─ / └─，祖先有后续兄弟时画竖线", () => {
    const session = new Session()
    const q1 = session.append(user("根问题"))
    const branchA = session.append(user("分支 A"))
    session.append(assistant("A 的回答"))
    const deep = session.append(user("A 下的追问"))
    const branchB = session.appendTo(q1.id, user("分支 B"))

    const rows = buildTreeRows(session, new Set())
    expect(rows.map((row) => row.id)).toEqual([q1.id, branchA.id, deep.id, branchB.id])

    const lines = rows.map((row) => rowLine(row))
    // 光标在最后追加的「分支 B」上，所以 ● 出现在它那一行
    expect(lines[0]).toBe("○ 你")
    expect(lines[3]).toContain("●")
    expect(lines[1]).toContain("├─")
    expect(lines[2]).toContain("│")
    expect(lines[3]).toContain("└─")
  })

  it("有子节点时输出一条贯穿竖线，折叠后消失", () => {
    const session = new Session()
    const q1 = session.append(user("根问题"))
    session.append(assistant("答"))
    session.append(user("追问"))

    const rows = buildTreeRows(session, new Set())
    expect(spineLine(rows[0] as (typeof rows)[number])).toBe("│")

    const collapsed = buildTreeRows(session, new Set([q1.id]))
    expect(spineLine(collapsed[0] as (typeof collapsed)[number])).toBeNull()
  })

  it("折叠父节点后子树不再出现", () => {
    const session = new Session()
    const q1 = session.append(user("一"))
    session.append(assistant("答"))
    session.append(user("二"))

    expect(buildTreeRows(session, new Set())).toHaveLength(2)
    expect(buildTreeRows(session, new Set([q1.id]))).toHaveLength(1)
  })
})

describe("正文与标签分离", () => {
  it("标签恒为「你」，正文进 preview", () => {
    const session = new Session()
    session.append(user("帮我改一下 package.json"))
    const rows = buildTreeRows(session, new Set())
    expect(rows[0]?.label).toBe("你")
    expect(rows[0]?.preview).toBe("帮我改一下 package.json")
  })

  it("选中行的正文按可用宽度截断", () => {
    const session = new Session()
    session.append(user("这是一段相当长的用户输入内容，用来验证截断逻辑是否生效"))
    const rows = buildTreeRows(session, new Set())
    const line = previewLine(rows[0] as (typeof rows)[number], 20)
    expect(line).toContain("…")
    expect((line ?? "").trim().length).toBeLessThanOrEqual(20)
  })

  it("路径 id 用于切换后自动展开", () => {
    const session = new Session()
    session.append(user("一"))
    const second = session.append(user("二"))
    expect(pathIdsOf(session)).toContain(second.id)
  })
})
