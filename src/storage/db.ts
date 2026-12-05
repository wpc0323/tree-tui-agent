import { Database } from "bun:sqlite"
import { createHash } from "node:crypto"
import fs from "node:fs/promises"
import path from "node:path"
import { type SerializedNode, Session } from "../core/session"

export interface SessionSummary {
  id: string
  title: string
  updatedAt: number
  createdAt: number
  nodeCount: number
}

export interface LoadedSession {
  session: Session
  snapshots: Map<string, string>
}

/**
 * 会话持久化。
 *
 * 一个工作区可以有**多条**会话：id 是随机生成的，靠 root 关联到项目。
 * 节点与快照绑定都按 session_id 隔离，切会话等于换一棵树 + 一套快照。
 */
export class SessionPersistence {
  readonly #db: Database

  constructor(file: string) {
    this.#db = new Database(file, { create: true })
    this.#migrate()
  }

  #migrate(): void {
    this.#db.run(`
      CREATE TABLE IF NOT EXISTS sessions (
        id TEXT PRIMARY KEY,
        root TEXT NOT NULL,
        title TEXT NOT NULL DEFAULT '',
        leaf_id TEXT,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
    `)

    // 早期版本一个工作区只能有一条会话（id 由路径哈希得出），且没有 title / created_at
    const columns = new Set(
      (this.#db.query("PRAGMA table_info(sessions)").all() as { name: string }[]).map(
        (row) => row.name,
      ),
    )
    if (!columns.has("title")) {
      this.#db.run("ALTER TABLE sessions ADD COLUMN title TEXT NOT NULL DEFAULT ''")
    }
    if (!columns.has("created_at")) {
      this.#db.run("ALTER TABLE sessions ADD COLUMN created_at INTEGER NOT NULL DEFAULT 0")
      this.#db.run("UPDATE sessions SET created_at = updated_at WHERE created_at = 0")
    }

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
    this.#db.run("CREATE INDEX IF NOT EXISTS idx_sessions_root ON sessions(root, updated_at DESC)")
  }

  /** 某个工作区下的全部会话，按最近使用排序 */
  listSessions(root: string): SessionSummary[] {
    const rows = this.#db
      .query(
        "SELECT s.id, s.title, s.created_at, s.updated_at, " +
          "(SELECT COUNT(*) FROM nodes n WHERE n.session_id = s.id) AS node_count " +
          "FROM sessions s WHERE s.root = ? ORDER BY s.updated_at DESC",
      )
      .all(path.resolve(root)) as {
      id: string
      title: string
      created_at: number
      updated_at: number
      node_count: number
    }[]

    return rows.map((row) => ({
      id: row.id,
      title: row.title,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      nodeCount: row.node_count,
    }))
  }

  /** 最近一次使用的会话 id；没有则 null */
  latestSessionId(root: string): string | null {
    const row = this.#db
      .query("SELECT id FROM sessions WHERE root = ? ORDER BY updated_at DESC LIMIT 1")
      .get(path.resolve(root)) as { id: string } | null
    return row?.id ?? null
  }

  createSession(root: string, title = ""): string {
    const id = createHash("sha256")
      .update(`${path.resolve(root)}:${Date.now()}:${Math.random()}`)
      .digest("hex")
      .slice(0, 16)
    const now = Date.now()
    this.#db
      .query(
        "INSERT INTO sessions (id, root, title, leaf_id, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)",
      )
      .run(id, path.resolve(root), title, now, now)
    return id
  }

  load(sessionId: string): LoadedSession | null {
    const row = this.#db.query("SELECT leaf_id FROM sessions WHERE id = ?").get(sessionId) as {
      leaf_id: string | null
    } | null
    if (!row) return null

    const nodes = this.#db
      .query("SELECT payload FROM nodes WHERE session_id = ? ORDER BY seq ASC")
      .all(sessionId) as { payload: string }[]

    const serialized = nodes.map((item) => JSON.parse(item.payload) as SerializedNode)
    const session = Session.restore(serialized, row.leaf_id)

    const snapshotRows = this.#db
      .query("SELECT node_id, tree FROM snapshots WHERE session_id = ?")
      .all(sessionId) as { node_id: string; tree: string }[]

    return {
      session,
      snapshots: new Map(snapshotRows.map((item) => [item.node_id, item.tree])),
    }
  }

  /**
   * 增量写：节点只增不改，用 upsert 而不是「先删后插」。
   * 每轮对话都会触发多次保存，全量重写会把节点表反复清空重建，长会话下开销可观。
   */
  save(
    sessionId: string,
    session: Session,
    snapshots: ReadonlyMap<string, string> = new Map(),
  ): void {
    const rows = session.serialize()
    const title = deriveTitle(session)

    const write = this.#db.transaction(() => {
      this.#db
        .query(
          "UPDATE sessions SET leaf_id = ?, updated_at = ?, title = CASE WHEN title = '' THEN ? ELSE title END " +
            "WHERE id = ?",
        )
        .run(session.leafId, Date.now(), title, sessionId)

      const insert = this.#db.query(
        "INSERT INTO nodes (session_id, id, parent_id, kind, payload, created_at, seq) " +
          "VALUES (?, ?, ?, ?, ?, ?, ?) " +
          "ON CONFLICT(session_id, id) DO UPDATE SET parent_id = excluded.parent_id, " +
          "kind = excluded.kind, payload = excluded.payload, seq = excluded.seq",
      )
      rows.forEach((row, index) => {
        insert.run(
          sessionId,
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
      for (const [nodeId, tree] of snapshots) insertSnapshot.run(sessionId, nodeId, tree)
    })

    write()
  }

  close(): void {
    this.#db.close()
  }
}

/** 用第一条用户消息当标题，够区分「哪个会话」即可 */
export function deriveTitle(session: Session, limit = 24): string {
  for (const node of session.allNodes()) {
    if (node.kind === "message" && node.message.role === "user") {
      const flat = node.message.content.replace(/\s+/g, " ").trim()
      if (flat) return flat.length > limit ? `${flat.slice(0, limit)}…` : flat
    }
  }
  return ""
}

export async function openPersistence(file: string): Promise<SessionPersistence> {
  await fs.mkdir(path.dirname(file), { recursive: true })
  return new SessionPersistence(file)
}
