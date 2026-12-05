import type { ChatMessage } from "./types"

export interface SessionNode {
  readonly id: string
  readonly parentId: string | null
  readonly message: ChatMessage
  readonly createdAt: number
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

/**
 * 会话树。
 *
 * 关键不变量（见 AGENTS.md 第 5 节、decisions D10/D18）：
 * - 每个节点只有一个父节点，parentId 为 null 即根；
 * - 上下文不取全表，而是从 leaf 沿 parentId 回溯到根再反转，
 *   因此兄弟分支在结构上就不可能被读到；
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

  /** 全部节点，供校验与序列化使用 */
  allNodes(): SessionNode[] {
    return [...this.#nodes.values()]
  }

  /** 在当前 leaf 之后追加，返回新节点。leaf 为空时成为根 */
  append(message: ChatMessage): SessionNode {
    return this.#insert(this.#leafId, message)
  }

  /** 在指定节点之后追加，用于分叉；parentId 为 null 表示新建根 */
  appendTo(parentId: string | null, message: ChatMessage): SessionNode {
    if (parentId !== null && !this.#nodes.has(parentId)) {
      throw new SessionError(`无法在节点 ${parentId} 下追加：该节点不存在。`)
    }
    return this.#insert(parentId, message)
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
   * system prompt 由调用方提供，永远在最前。
   */
  buildContext(systemPrompt?: string): ChatMessage[] {
    const chain = this.#leafId === null ? [] : this.ancestry(this.#leafId).reverse()
    const messages = chain.map((node) => toContextMessage(node.message))
    return systemPrompt ? [{ role: "system", content: systemPrompt }, ...messages] : messages
  }

  #insert(parentId: string | null, message: ChatMessage): SessionNode {
    const node: SessionNode = Object.freeze({
      id: this.#generateId(),
      parentId,
      message: { ...message },
      createdAt: this.#now(),
    })
    if (this.#nodes.has(node.id)) {
      throw new SessionError(`节点 id 重复：${node.id}。`)
    }
    this.#nodes.set(node.id, node)
    const key = parentId ?? ROOT_KEY
    const siblings = this.#children.get(key) ?? []
    siblings.push(node.id)
    this.#children.set(key, siblings)
    this.#leafId = node.id
    return node
  }

  #requireLeaf(): string {
    if (this.#leafId === null) throw new SessionError("会话为空，没有当前节点。")
    return this.#leafId
  }
}

const ROOT_KEY = "\u0000root"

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
