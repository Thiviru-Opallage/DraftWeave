import { createServer } from 'node:http'
import next from 'next'
import { Server as Hocuspocus } from '@hocuspocus/server'
import { DatabaseSync } from 'node:sqlite'
import { createHmac, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import * as Y from 'yjs'

const port = Number(process.env.PORT || 3000)
const wsPort = Number(process.env.WS_PORT || 1234)
const dbPath = process.env.DATABASE_PATH || 'data/workspace.sqlite'
mkdirSync(dirname(dbPath), { recursive: true })
const db = new DatabaseSync(dbPath)
db.exec(`PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (document_id TEXT NOT NULL, user_id TEXT NOT NULL, PRIMARY KEY(document_id,user_id));
CREATE TABLE IF NOT EXISTS y_states (document_id TEXT PRIMARY KEY, state BLOB NOT NULL);`)
db.prepare('INSERT OR IGNORE INTO users VALUES (?,?,?)').run('alex', 'Alex Morgan', '#b84735')
db.prepare('INSERT OR IGNORE INTO users VALUES (?,?,?)').run('sam', 'Sam Rivera', '#356f91')
const seededId = 'northstar-brief'
const now = new Date().toISOString()
db.prepare('INSERT OR IGNORE INTO documents VALUES (?,?,?,?)').run(seededId, 'Northstar identity brief', now, now)
for (const userId of ['alex', 'sam']) db.prepare('INSERT OR IGNORE INTO memberships VALUES (?,?)').run(seededId, userId)

function seedState() {
  const doc = new Y.Doc()
  const fragment = doc.getXmlFragment('default')
  const add = (type, content, attrs = {}) => {
    const node = new Y.XmlElement(type)
    for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, value)
    const text = new Y.XmlText()
    text.insert(0, content)
    node.insert(0, [text])
    fragment.push([node])
  }
  add('heading', 'The idea', { level: 2 })
  add('paragraph', 'Northstar is a fictional wayfinding studio for people who move through cities on foot. This brief gives the team a shared starting point for its new identity.')
  add('heading', 'What we need to say', { level: 2 })
  add('paragraph', 'Make the unfamiliar feel navigable. The voice should be direct, generous, and grounded in the details of a place.')
  add('heading', 'Working notes', { level: 2 })
  add('paragraph', 'Alex: refine the story and tone. Sam: explore the visual language and first applications.')
  return Buffer.from(Y.encodeStateAsUpdate(doc))
}
db.prepare('INSERT OR IGNORE INTO y_states VALUES (?,?)').run(seededId, seedState())

const secret = process.env.SESSION_SECRET || 'draftweave-local-demo-only-change-before-deploying'
function sign(userId) { return `${userId}.${createHmac('sha256', secret).update(userId).digest('hex')}` }
function verify(token = '') {
  const [id, signature] = token.split('.')
  if (!id || !signature || !['alex', 'sam'].includes(id)) return null
  const expected = sign(id).split('.')[1]
  const a = Buffer.from(signature, 'hex'), b = Buffer.from(expected, 'hex')
  return a.length === b.length && timingSafeEqual(a, b) ? id : null
}
const readBody = async request => { let body = ''; for await (const chunk of request) body += chunk; return JSON.parse(body || '{}') }
const json = (response, code, value) => { response.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); response.end(JSON.stringify(value)) }
const cookieUser = request => verify((request.headers.cookie || '').match(/(?:^|; )dw_session=([^;]+)/)?.[1])
const hasAccess = (docId, userId) => !!db.prepare('SELECT 1 FROM memberships WHERE document_id=? AND user_id=?').get(docId, userId)

const hocuspocus = new Hocuspocus({
  port: wsPort,
  address: '127.0.0.1',
  debounce: 500,
  async onAuthenticate({ token, documentName }) {
    const userId = verify(token)
    if (!userId || !hasAccess(documentName, userId)) throw new Error('Access denied')
    return { userId }
  },
  async onLoadDocument({ documentName }) {
    const state = db.prepare('SELECT state FROM y_states WHERE document_id=?').get(documentName)
    if (!state) throw new Error('Document not found')
    const doc = new Y.Doc()
    Y.applyUpdate(doc, new Uint8Array(state.state))
    return doc
  },
  async onStoreDocument({ documentName, document }) {
    db.prepare('INSERT INTO y_states VALUES (?,?) ON CONFLICT(document_id) DO UPDATE SET state=excluded.state').run(documentName, Buffer.from(Y.encodeStateAsUpdate(document)))
    db.prepare('UPDATE documents SET updated_at=? WHERE id=?').run(new Date().toISOString(), documentName)
  }
})

const httpServer = createServer(async (request, response) => {
  const pathname = new URL(request.url, `http://localhost:${port}`).pathname
  try {
    if (pathname === '/api/session' && request.method === 'POST') {
      const { userId } = await readBody(request)
      if (!['alex', 'sam'].includes(userId)) return json(response, 400, { error: 'Unknown demo account' })
      response.setHeader('Set-Cookie', `dw_session=${sign(userId)}; Path=/; HttpOnly; SameSite=Lax`)
      return json(response, 200, { userId })
    }
    const userId = cookieUser(request)
    if (pathname === '/api/session' && request.method === 'GET') {
      const activeId = userId || 'alex'
      if (!userId) response.setHeader('Set-Cookie', `dw_session=${sign(activeId)}; Path=/; HttpOnly; SameSite=Lax`)
      const user = db.prepare('SELECT * FROM users WHERE id=?').get(activeId)
      return json(response, 200, { user, token: sign(activeId), wsPort })
    }
    if (pathname === '/api/documents' && request.method === 'GET') {
      if (!userId) return json(response, 401, { error: 'Sign in to view documents' })
      const documents = db.prepare('SELECT d.* FROM documents d JOIN memberships m ON d.id=m.document_id WHERE m.user_id=? ORDER BY d.updated_at DESC').all(userId)
      return json(response, 200, { documents })
    }
    if (pathname === '/api/documents' && request.method === 'POST') {
      if (!userId) return json(response, 401, { error: 'Sign in to create documents' })
      const { title } = await readBody(request)
      const id = crypto.randomUUID()
      const cleanTitle = typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : 'Untitled document'
      const time = new Date().toISOString()
      db.prepare('INSERT INTO documents VALUES (?,?,?,?)').run(id, cleanTitle, time, time)
      db.prepare('INSERT INTO memberships VALUES (?,?)').run(id, userId)
      db.prepare('INSERT INTO y_states VALUES (?,?)').run(id, Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())))
      return json(response, 201, { document: { id, title: cleanTitle, created_at: time, updated_at: time } })
    }
    const match = pathname.match(/^\/api\/documents\/([^/]+)$/)
    if (match && request.method === 'GET') {
      if (!userId || !hasAccess(match[1], userId)) return json(response, 403, { error: 'You do not have access to this document' })
      const document = db.prepare('SELECT * FROM documents WHERE id=?').get(match[1])
      const members = db.prepare('SELECT u.* FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.document_id=?').all(match[1])
      return json(response, 200, { document, members })
    }
    if (match && request.method === 'PATCH') {
      if (!userId || !hasAccess(match[1], userId)) return json(response, 403, { error: 'Access denied' })
      const { title } = await readBody(request)
      if (typeof title !== 'string' || !title.trim()) return json(response, 400, { error: 'Title is required' })
      db.prepare('UPDATE documents SET title=?, updated_at=? WHERE id=?').run(title.trim().slice(0,120), new Date().toISOString(), match[1])
      return json(response, 200, { ok: true })
    }
    return handle(request, response)
  } catch (error) { console.error(error); return json(response, 500, { error: 'Something went wrong' }) }
})
const app = next({ dev: !process.argv.includes('--production') && process.env.NODE_ENV !== 'production', httpServer, hostname: '127.0.0.1', port })
await app.prepare()
const handle = app.getRequestHandler()
httpServer.on('upgrade', app.getUpgradeHandler())
httpServer.listen(port, '127.0.0.1', () => console.log(`DraftWeave http://127.0.0.1:${port}`))
await hocuspocus.listen()
