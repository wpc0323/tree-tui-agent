import type { Session } from "../core/session"
import type { SnapshotStore } from "./store"

/**
 * 把「节点」和「文件树」绑起来。
 *
 * 规则：
 * - 每个节点可以没有自己的快照，此时沿用**最近祖先**的快照；
 * - 切换前先把当前工作区存到当前节点，保证「切走时不丢改动」；
 * - 恢复只认绑过的节点，没有绑定就不要凭空动磁盘。
 */
export class SnapshotBinder {
  readonly #store: SnapshotStore
  readonly #session: Session
  /** nodeId → tree hash */
  readonly #captured = new Map<string, string>()

  constructor(store: SnapshotStore, session: Session) {
    this.#store = store
    this.#session = session
  }

  get store(): SnapshotStore {
    return this.#store
  }

  /** 该节点或其最近祖先绑定的 tree；没有则 null */
  treeFor(nodeId: string | null): string | null {
    if (nodeId === null) return null
    const chain = this.#session.ancestry(nodeId)
    for (const node of chain) {
      const tree = this.#captured.get(node.id)
      if (tree) return tree
    }
    return null
  }

  /** 该节点或其最近祖先里有快照的那个节点 id */
  ownerFor(nodeId: string | null): string | null {
    if (nodeId === null) return null
    for (const node of this.#session.ancestry(nodeId)) {
      if (this.#captured.has(node.id)) return node.id
    }
    return null
  }

  /**
   * 把当前工作区拍成快照并绑到当前 leaf。
   * 返回值表示与「切换前」相比文件是否真的变了——没变就不必提示用户。
   */
  async captureLeaf(): Promise<"unchanged" | "changed" | "empty"> {
    // 绑到「最近的用户消息节点」而不是 raw leaf：树只列用户消息，
    // 一个节点代表「我提需求 + 助手做完」的完整状态，切过去才对得上。
    const nodeId = this.#session.currentUserNode()
    if (nodeId === null) return "empty"

    // 比较基准是「这个节点上次的快照」，没有才回落到祖先
    const previous =
      this.#captured.get(nodeId) ?? this.treeFor(this.#session.getNode(nodeId)?.parentId ?? null)
    const tree = await this.#store.capture(nodeId)
    this.#captured.set(nodeId, tree)

    return previous !== null && previous === tree ? "unchanged" : "changed"
  }

  /** 把工作区对齐到该节点（或最近有快照的祖先） */
  async restoreFor(nodeId: string | null): Promise<"restored" | "no-snapshot"> {
    const ownerId = this.ownerFor(nodeId)
    if (ownerId === null) return "no-snapshot"
    await this.#store.restore(ownerId)
    return "restored"
  }

  has(nodeId: string): boolean {
    return this.#captured.has(nodeId)
  }

  /** 当前全部绑定，供持久化保存 */
  bindings(): ReadonlyMap<string, string> {
    return this.#captured
  }

  /** 启动时把上次存下的绑定装回来，否则重启后切换分支不会回退文件 */
  hydrate(bindings: ReadonlyMap<string, string>): void {
    for (const [nodeId, tree] of bindings) this.#captured.set(nodeId, tree)
  }
}
