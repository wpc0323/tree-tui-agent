import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { type SerializedNode, Session } from "../core/session"

/**
 * 会话持久化。
 *
 * 只做一件事：把会话树原样存下来、下次启动原样取回来。
 * 快照绑定也存，否则重启后「节点↔文件树」的关系断了，切换分支就不会回退文件。
 */
export class SessionPersistence {
  readonly #db: Database
  readonly #root: string
  readonly #sessionId: string

  constructor(file: string, root: string) {
    this.#root = path.resolve(root)
    this.#sessionId = createHash("sha256").update(this.#root).digest("hex").slice(0, 12)
    this.#db = new Database(file, { create: true })
    this.#migrate()
  }

  #migrate(): void {
    this.#db.run(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        root TEXT NOT NULL,
        leaf_id TEXT,
        updated_at INTEGER NOT NULL
      );
    `)
    this.#db.run(`
      CREATE TABLE IF NOT EXISTS nodes (
        session_id TEXT NOT NULL,
        id TEXT NOT NULL,
        parent_id TEXT,
        kind TEXT NOT NULL,
        payload TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        seq INTEGER NOT NULL,
        PRIMARY KEY (session_id, id)
      );
    `)
    this.#db.run(`
      CREATE TABLE IF NOT EXISTS snapshots (
        session_id TEXT NOT NULL,
        node_id TEXT NOT NULL,
        tree TEXT NOT NULL,
        PRIMARY KEY (session_id, node_id)
      );
    `)
  }

  /** 读回该项目最近一次会话；没有则返回 null */
  load(): { session: Session; snapshots: Map<string, string> } | null {
    const row = this.#db
      .query("SELECT leaf_id FROM sessions WHERE id = ?")
      .get(this.#sessionId) as { leaf_id: string | null } | null
    if (!row) return null

    const nodes = this.#db
      .query("SELECT payload FROM nodes WHERE session_id = ? ORDER BY seq ASC")
      .all(this.#sessionId) as { payload: string }[]

    const serialized = nodes.map((item) => JSON.parse(item.payload) as SerializedNode)
    const session = Session.restore(serialized, row.leaf_id)

    const snapshotRows = this.#db
      .query("SELECT node_id, tree FROM snapshots WHERE session_id = ?")
      .all(this.#sessionId) as { node_id: string; tree: string }[]

    return {
      session,
      snapshots: new Map(snapshotRows.map((item) => [item.node_id, item.tree])),
    }
  }

  /**
   * 增量写：节点只增不改，用 upsert 而不是「先删后插」。
   * 每轮对话都会触发多次保存，全量重写会把节点表反复清空重建，长会话下开销可观。
   */
  save(session: Session, snapshots: ReadonlyMap<string, string> = new Map()): void {
    const rows = session.serialize()

    const write = this.#db.transaction(() => {
      this.#db
        .query(
          "INSERT INTO sessions (id, root, leaf_id, updated_at) VALUES (?, ?, ?, ?) " +
            "ON CONFLICT(id) DO UPDATE SET leaf_id = excluded.leaf_id, updated_at = excluded.updated_at",
        )
        .run(this.#sessionId, this.#root, session.leafId, Date.now())

      const insert = this.#db.query(
        "INSERT INTO nodes (session_id, id, parent_id, kind, payload, created_at, seq) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(session_id, id) DO UPDATE SET parent_id = excluded.parent_id, " +
          "kind = excluded.kind, payload = excluded.payload, seq = excluded.seq",
      )
      rows.forEach((row, index) => {
        insert.run(
          this.#sessionId,
          row.id,
          row.parentId,
          row.kind,
          JSON.stringify(row),
          row.createdAt,
          index,
        )
      })

      const insertSnapshot = this.#db.query(
        "INSERT INTO snapshots (session_id, node_id, tree) VALUES (?, ?, ?) " +
          "ON CONFLICT(session_id, node_id) DO UPDATE SET tree = excluded.tree",
      )
      for (const [nodeId, tree] of snapshots) {
        insertSnapshot.run(this.#sessionId, nodeId, tree)
      }
    })

    write()
  }

  close(): void {
    this.#db.close()
  }
}

export async function openPersistence(file: string, root: string): Promise<SessionPersistence> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  return new SessionPersistence(file, root)
}
