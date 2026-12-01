import Database from 'better-sqlite3'
import { mkdirSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createHash } from 'node:crypto'

const DB_PATH = process.env.LUKA_MEMORY_DB_PATH || resolve(process.cwd(), 'data', 'luka-group-memory.sqlite')
const SENSITIVE_TEXT = /(?:\bpassword\b|\bpasscode\b|\btoken\b|\bapi[_ -]?key\b|\bsecret\b|كلمة\s*(?:السر|المرور)|رمز\s*(?:التحقق|الدخول|التفعيل)|مفتاح\s*(?:api|الواجهة)|توكن)/iu
const STOP_WORDS = new Set([
  'هذا', 'هذه', 'ذلك', 'تلك', 'الذي', 'التي', 'على', 'الى', 'إلى', 'من', 'في', 'عن', 'مع', 'كان', 'كانت', 'يكون', 'تكون',
  'انا', 'أنا', 'انت', 'أنت', 'انتي', 'أنتِ', 'هو', 'هي', 'هم', 'نحن', 'بس', 'طيب', 'يعني', 'ماذا', 'كيف', 'ليش', 'لماذا',
  'what', 'when', 'where', 'which', 'who', 'how', 'the', 'and', 'for', 'with', 'that', 'this', 'from', 'about', 'please',
])

let database

function getDatabase() {
  if (database) return database
  mkdirSync(dirname(DB_PATH), { recursive: true })
  database = new Database(DB_PATH)
  database.pragma('journal_mode = WAL')
  database.pragma('synchronous = NORMAL')
  database.pragma('busy_timeout = 3000')
  database.exec(`
    CREATE TABLE IF NOT EXISTS luka_group_messages (
      group_id TEXT NOT NULL,
      message_id TEXT NOT NULL,
      sender_name TEXT NOT NULL DEFAULT '',
      body TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      PRIMARY KEY (group_id, message_id)
    );
    CREATE INDEX IF NOT EXISTS luka_group_messages_recent
      ON luka_group_messages (group_id, created_at DESC);
    CREATE VIRTUAL TABLE IF NOT EXISTS luka_group_messages_fts USING fts5(
      group_id UNINDEXED,
      message_id UNINDEXED,
      sender_name,
      body,
      tokenize = 'unicode61 remove_diacritics 2'
    );
  `)
  process.once('exit', () => {
    try { database?.close() } catch {}
  })
  return database
}

function cleanText(value, max = 3000) {
  return String(value || '')
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '')
    .replace(/\s+/gu, ' ')
    .trim()
    .slice(0, max)
}

export function shouldArchiveGroupText({ groupId, body, fromMe = false } = {}) {
  const group = String(groupId || '')
  const text = cleanText(body)
  if (!group.endsWith('@g.us') || fromMe || !text) return false
  if (SENSITIVE_TEXT.test(text)) return false
  return true
}

export function appendGroupMessage({ groupId, messageId, senderName = '', body, createdAt = Date.now(), fromMe = false } = {}) {
  const group = String(groupId || '').trim()
  const text = cleanText(body)
  if (!shouldArchiveGroupText({ groupId: group, body: text, fromMe })) return false
  const sender = cleanText(senderName, 80) || 'عضو'
  const timestamp = Number.isFinite(Number(createdAt)) ? Number(createdAt) : Date.now()
  const id = cleanText(messageId, 200) || createHash('sha256').update(`${group}\0${sender}\0${timestamp}\0${text}`).digest('hex')
  const db = getDatabase()
  const save = db.transaction(() => {
    const inserted = db.prepare(`
      INSERT OR IGNORE INTO luka_group_messages (group_id, message_id, sender_name, body, created_at)
      VALUES (?, ?, ?, ?, ?)
    `).run(group, id, sender, text, timestamp)
    if (!inserted.changes) return false
    db.prepare(`
      INSERT INTO luka_group_messages_fts (group_id, message_id, sender_name, body)
      VALUES (?, ?, ?, ?)
    `).run(group, id, sender, text)
    return true
  })
  return save()
}

function rowToMessage(row) {
  return {
    messageId: row.message_id,
    senderName: row.sender_name,
    text: row.body,
    createdAt: Number(row.created_at),
  }
}

export function getRecentGroupMessages(groupId, limit = 8) {
  const group = String(groupId || '').trim()
  if (!group.endsWith('@g.us')) return []
  const safeLimit = Math.max(1, Math.min(20, Math.trunc(Number(limit) || 8)))
  try {
    return getDatabase().prepare(`
      SELECT message_id, sender_name, body, created_at
      FROM luka_group_messages WHERE group_id = ?
      ORDER BY created_at DESC LIMIT ?
    `).all(group, safeLimit).reverse().map(rowToMessage)
  } catch {
    return []
  }
}

export function searchGroupMessages(groupId, query, limit = 6) {
  const group = String(groupId || '').trim()
  if (!group.endsWith('@g.us')) return []
  const safeLimit = Math.max(1, Math.min(12, Math.trunc(Number(limit) || 6)))
  const tokens = [...new Set((cleanText(query, 1000).match(/[\p{L}\p{N}]{2,}/gu) || [])
    .map(token => token.toLocaleLowerCase())
    .filter(token => !STOP_WORDS.has(token)))].slice(0, 10)
  if (!tokens.length) return getRecentGroupMessages(group, safeLimit)
  const match = tokens.map(token => `"${token.replace(/"/g, '""')}"`).join(' OR ')
  try {
    const rows = getDatabase().prepare(`
      SELECT m.message_id, m.sender_name, m.body, m.created_at
      FROM luka_group_messages_fts AS f
      JOIN luka_group_messages AS m
        ON m.group_id = f.group_id AND m.message_id = f.message_id
      WHERE luka_group_messages_fts MATCH ? AND f.group_id = ?
      ORDER BY bm25(luka_group_messages_fts), m.created_at DESC
      LIMIT ?
    `).all(match, group, safeLimit)
    return rows.map(rowToMessage)
  } catch {
    return getRecentGroupMessages(group, safeLimit)
  }
}

export function countGroupMessages(groupId) {
  const group = String(groupId || '').trim()
  if (!group.endsWith('@g.us')) return 0
  try {
    return Number(getDatabase().prepare('SELECT COUNT(*) AS count FROM luka_group_messages WHERE group_id = ?').get(group)?.count || 0)
  } catch {
    return 0
  }
}

export function clearGroupMessages(groupId) {
  const group = String(groupId || '').trim()
  if (!group.endsWith('@g.us')) return 0
  const db = getDatabase()
  const clear = db.transaction(() => {
    db.prepare('DELETE FROM luka_group_messages_fts WHERE group_id = ?').run(group)
    return Number(db.prepare('DELETE FROM luka_group_messages WHERE group_id = ?').run(group).changes || 0)
  })
  return clear()
}
