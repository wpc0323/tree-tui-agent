import type { ChatMessage } from "./types"

export interface MessageNode {
  readonly kind: "message"
  readonly id: string
  readonly parentId: string | null
  readonly message: ChatMessage
  readonly createdAt: number
}

/**
 * 压缩节点：把「自己之前的整条历史」替换成一段摘要。
 * 它也是树上的节点，不是旁挂状态——否则切换分支时祖先关系会算错。
 */
export interface CompactionNode {
  readonly kind: "compaction"
  readonly id: string
  readonly parentId: string | null
  readonly summary: string
  /** 被这段摘要覆盖的节点数，仅用于界面说明 */
  readonly coveredCount: number
  readonly createdAt: number
}

export type SessionNode = MessageNode | CompactionNode

export interface PathItem {
  id: string
  message: ChatMessage
  kind: "message" | "compaction"
}

export interface SerializedNode {
  id: string
  parentId: string | null
  kind: "message" | "compaction"
  message?: ChatMessage
  summary?: string
  coveredCount?: number
  createdAt: number
}

export interface SessionOptions {
  generateId?: () => string
  now?: () => number
}

export class SessionError extends Error {
  constructor(message: string) {
    super(message)
    this.name = "SessionError"
  }
}

let counter = 0

function defaultGenerateId(): string {
  counter += 1
  return `n${counter.toString(36).padStart(4, "0")}`
}

const ROOT_KEY = "\u0000root"

/**
 * 会话树。
 *
 * 关键不变量（见 AGENTS.md 第 5 节、decisions D10/D18）：
 * - 每个节点只有一个父节点，parentId 为 null 即根；
 * - 上下文不取全表，而是从 leaf 沿 parentId 回溯到根再反转，
 *   因此兄弟分支在结构上就不可能被读到；
 * - 回溯途中碰到压缩节点就停止，其上方历史由摘要代表；
 * - reasoning_content 永不进入上下文。
 */
export class Session {
  readonly #nodes = new Map<string, SessionNode>()
  readonly #children = new Map<string, string[]>()
  readonly #generateId: () => string
  readonly #now: () => number
  #leafId: string | null = null

  constructor(options: SessionOptions = {}) {
    this.#generateId = options.generateId ?? defaultGenerateId
    this.#now = options.now ?? Date.now
  }

  get leafId(): string | null {
    return this.#leafId
  }

  get size(): number {
    return this.#nodes.size
  }

  getNode(id: string): SessionNode | undefined {
    return this.#nodes.get(id)
  }

  /** 当前节点的祖先链，顺序为 leaf → root */
  ancestry(id: string = this.#requireLeaf()): SessionNode[] {
    const chain: SessionNode[] = []
    const seen = new Set<string>()
    let cursor: string | null = id
    while (cursor !== null) {
      if (seen.has(cursor)) {
        throw new SessionError(`节点 ${cursor} 处检测到环，会话树已损坏。`)
      }
      seen.add(cursor)
      const node = this.#nodes.get(cursor)
      if (!node) throw new SessionError(`节点 ${cursor} 不存在。`)
      chain.push(node)
      cursor = node.parentId
    }
    return chain
  }

  /** 子节点 id，按插入顺序（同一提问的多条回答即兄弟节点） */
  childrenOf(parentId: string | null): string[] {
    return [...(this.#children.get(parentId ?? ROOT_KEY) ?? [])]
  }

  /**
   * 当前分支上最近的用户消息节点。
   * 树只列用户消息，快照也按它绑定——这样一个节点代表
   * 「我提了需求、助手做完」的完整状态，切过去才对得上。
   */
  currentUserNode(): string | null {
    if (this.#leafId === null) return null
    for (const node of this.ancestry()) {
      if (node.kind === "message" && node.message.role === "user") return node.id
    }
    return null
  }

  /** 全部节点，供校验与序列化使用 */
  allNodes(): SessionNode[] {
    return [...this.#nodes.values()]
  }

  /** 在当前 leaf 之后追加一条消息，返回新节点。leaf 为空时成为根 */
  append(message: ChatMessage): MessageNode {
    return this.#insertMessage(this.#leafId, message)
  }

  /** 在指定节点之后追加，用于分叉；parentId 为 null 表示新建根 */
  appendTo(parentId: string | null, message: ChatMessage): MessageNode {
    if (parentId !== null && !this.#nodes.has(parentId)) {
      throw new SessionError(`无法在节点 ${parentId} 下追加：该节点不存在。`)
    }
    return this.#insertMessage(parentId, message)
  }

  /**
   * 追加一个压缩节点：它的摘要覆盖「自己之上」的全部历史。
   * 调用方应把「当前上下文」喂给模型生成摘要，而不是原始全量历史——
   * 这样对已经压缩过的历史再次压缩时，摘要会自然叠加。
   */
  appendCompaction(summary: string): CompactionNode {
    const text = summary.trim()
    if (!text) throw new SessionError("摘要内容不能为空。")

    const coveredCount = this.#leafId === null ? 0 : this.ancestry(this.#leafId).length
    const node: CompactionNode = Object.freeze({
      kind: "compaction",
      id: this.#nextId(),
      parentId: this.#leafId,
      summary: text,
      coveredCount,
      createdAt: this.#now(),
    })

    this.#register(node)
    this.#leafId = node.id
    return node
  }

  /** 移动光标。只改指针，不拷贝、不删除历史 */
  setLeaf(id: string | null): void {
    if (id !== null && !this.#nodes.has(id)) {
      throw new SessionError(`无法切换到节点 ${id}：该节点不存在。`)
    }
    this.#leafId = id
  }

  /**
   * 重建发给模型的 messages：root → leaf。
   * 回溯途中遇到压缩节点即停止，其上面的历史由摘要代替。
   * system prompt 由调用方提供，永远在最前。
   */
  buildContext(systemPrompt?: string): ChatMessage[] {
    const messages = this.#walkAndCollapse()
    return systemPrompt ? [{ role: "system", content: systemPrompt }, ...messages] : messages
  }

  /**
   * 当前路径上的条目，供界面渲染。
   * 与 buildContext 保持同一套「碰到压缩节点就停」的规则——
   * 界面上展示了模型看不到的消息，会让人误判上下文。
   */
  pathItems(): PathItem[] {
    if (this.#leafId === null) return []

    const items: PathItem[] = []
    for (const node of this.ancestry(this.#leafId)) {
      if (node.kind === "compaction") {
        items.push({
          id: node.id,
          kind: "compaction",
          message: { role: "user", content: compactionLabel(node) },
        })
        break
      }
      items.push({ id: node.id, kind: "message", message: node.message })
    }
    return items.reverse()
  }

  /** 序列化为可存库的扁平结构，顺序即创建顺序 */
  serialize(): SerializedNode[] {
    return this.allNodes().map((node) =>
      node.kind === "compaction"
        ? {
            id: node.id,
            parentId: node.parentId,
            kind: "compaction" as const,
            summary: node.summary,
            coveredCount: node.coveredCount,
            createdAt: node.createdAt,
          }
        : {
            id: node.id,
            parentId: node.parentId,
            kind: "message" as const,
            message: node.message,
            createdAt: node.createdAt,
          },
    )
  }

  /**
   * 从扁平结构重建会话。
   * 传入的 rows 必须按创建顺序排列——子节点序遍历依赖父子插入先后，
   * 顺序错了会让「同一父节点下的回答顺序」颠倒。
   */
  static restore(rows: SerializedNode[], leafId: string | null): Session {
    const session = new Session()

    for (const row of rows) {
      if (row.parentId !== null && !session.#nodes.has(row.parentId)) {
        throw new SessionError(
          `无法恢复节点 ${row.id}：父节点 ${row.parentId} 尚未恢复，数据顺序有误。`,
        )
      }
      let node: SessionNode
      if (row.kind === "compaction") {
        node = Object.freeze({
          kind: "compaction",
          id: row.id,
          parentId: row.parentId,
          summary: row.summary ?? "",
          coveredCount: row.coveredCount ?? 0,
          createdAt: row.createdAt,
        })
      } else {
        const fallback: ChatMessage = { role: "user", content: "" }
        node = Object.freeze({
          kind: "message",
          id: row.id,
          parentId: row.parentId,
          message: row.message ?? fallback,
          createdAt: row.createdAt,
        })
      }
      session.#register(node)
    }

    if (leafId !== null && !session.#nodes.has(leafId)) {
      throw new SessionError(`恢复失败：leaf 指向不存在的节点 ${leafId}`)
    }
    session.#leafId = leafId
    return session
  }

  #walkAndCollapse(): ChatMessage[] {
    if (this.#leafId === null) return []

    const chain = this.ancestry(this.#leafId)
    const collected: ChatMessage[] = []
    let summary: ChatMessage | null = null

    for (const node of chain) {
      if (node.kind === "compaction") {
        summary = { role: "user", content: compactionLabel(node) }
        break
      }
      collected.push(toContextMessage(node.message))
    }

    collected.reverse()
    return summary ? [summary, ...collected] : collected
  }

  #insertMessage(parentId: string | null, message: ChatMessage): MessageNode {
    const node: MessageNode = Object.freeze({
      kind: "message",
      id: this.#nextId(),
      parentId,
      message: { ...message },
      createdAt: this.#now(),
    })
    this.#register(node)
    this.#leafId = node.id
    return node
  }

  #register(node: SessionNode): void {
    if (this.#nodes.has(node.id)) {
      throw new SessionError(`节点 id 重复：${node.id}。`)
    }
    this.#nodes.set(node.id, node)
    const key = node.parentId ?? ROOT_KEY
    const siblings = this.#children.get(key) ?? []
    siblings.push(node.id)
    this.#children.set(key, siblings)
  }

  #nextId(): string {
    const id = this.#generateId()
    if (this.#nodes.has(id)) throw new SessionError(`节点 id 重复：${id}。`)
    return id
  }

  #requireLeaf(): string {
    if (this.#leafId === null) throw new SessionError("会话为空，没有当前节点。")
    return this.#leafId
  }
}

function compactionLabel(node: CompactionNode): string {
  return `〔前文摘要·覆盖 ${node.coveredCount} 条〕\n${node.summary}`
}

/**
 * 生成上下文用的消息副本。
 * assistant 的 reasoning_content 属于端点私有扩展，回传会被拒或浪费 token，这里一律剥掉。
 */
function toContextMessage(message: ChatMessage): ChatMessage {
  if (message.role !== "assistant") {
    return { ...message }
  }
  return message.tool_calls
    ? { role: "assistant", content: message.content, tool_calls: message.tool_calls }
    : { role: "assistant", content: message.content }
}
