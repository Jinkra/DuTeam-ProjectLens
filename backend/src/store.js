import { mkdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import Database from 'better-sqlite3'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const dataDir = path.join(root, 'data')
const databaseFile = path.join(dataDir, 'database.db')
const legacyDataFile = path.join(dataDir, 'store.json')
const initialData = { users: [], projects: [], aiProviders: {} }

let database

async function openDatabase() {
  if (database) return database
  await mkdir(dataDir, { recursive: true })
  database = new Database(databaseFile)
  database.pragma('journal_mode = WAL')
  database.exec(`
    CREATE TABLE IF NOT EXISTS app_state (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      data TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `)

  const existing = database.prepare('SELECT id FROM app_state WHERE id = 1').get()
  if (!existing) {
    let data = structuredClone(initialData)
    try {
      data = JSON.parse(await readFile(legacyDataFile, 'utf8'))
      console.log('Migrated backend/data/store.json to backend/data/database.db')
    } catch (error) {
      if (error.code !== 'ENOENT') throw error
    }
    database.prepare('INSERT INTO app_state (id, data, updated_at) VALUES (1, ?, ?)').run(JSON.stringify(data), new Date().toISOString())
  }

  return database
}

export async function readStore() {
  const db = await openDatabase()
  const row = db.prepare('SELECT data FROM app_state WHERE id = 1').get()
  return row ? JSON.parse(row.data) : structuredClone(initialData)
}

export async function writeStore(data) {
  const db = await openDatabase()
  db.prepare(`
    INSERT INTO app_state (id, data, updated_at) VALUES (1, ?, ?)
    ON CONFLICT(id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at
  `).run(JSON.stringify(data), new Date().toISOString())
}

export async function updateStore(mutator) {
  const data = await readStore()
  const result = await mutator(data)
  await writeStore(data)
  return result
}

/**
 * 集成状态（如 MCP 客户端接入记录）。使用独立的表按 key 存储，
 * 避免 MCP 进程与 API 进程同时整体写入 app_state 时互相覆盖。
 */
async function integrationTable() {
  const db = await openDatabase()
  db.prepare('CREATE TABLE IF NOT EXISTS integrations (key TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at TEXT NOT NULL)').run()
  return db
}
export async function readIntegration(key) {
  const db = await integrationTable()
  const row = db.prepare('SELECT data FROM integrations WHERE key = ?').get(key)
  return row ? JSON.parse(row.data) : null
}
export async function recordIntegration(key, patch) {
  const db = await integrationTable()
  const current = (await readIntegration(key)) || {}
  const next = typeof patch === 'function' ? patch(current) : { ...current, ...patch }
  db.prepare(`INSERT INTO integrations (key, data, updated_at) VALUES (?, ?, ?)
    ON CONFLICT(key) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at`).run(key, JSON.stringify(next), new Date().toISOString())
  return next
}
