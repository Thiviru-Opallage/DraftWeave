import { createServer } from 'node:http'
import { createHash, createHmac, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import next from 'next'
import nextEnv from '@next/env'
import { Server as Hocuspocus } from '@hocuspocus/server'
import { DatabaseSync } from 'node:sqlite'
import { hash, verify } from '@node-rs/argon2'
import nodemailer from 'nodemailer'
import * as Y from 'yjs'
import { validateDocument, wordBuffer, pdfBuffer } from './lib/export.mjs'

nextEnv.loadEnvConfig(process.cwd())
const production = process.argv.includes('--production') || process.env.NODE_ENV === 'production'
const port = Number(process.env.PORT || 3000)
const wsPort = Number(process.env.WS_PORT || 1234)
const host = process.env.HOST || '127.0.0.1'
const appOrigin = process.env.APP_ORIGIN || `http://127.0.0.1:${port}`
const publicWsUrl = process.env.PUBLIC_WS_URL || `ws://127.0.0.1:${wsPort}`
const sessionSecret = process.env.SESSION_SECRET || randomBytes(32).toString('hex')
if (production && (!process.env.APP_ORIGIN || !process.env.PUBLIC_WS_URL || !process.env.SESSION_SECRET || !process.env.SMTP_URL || !process.env.MAIL_FROM)) {
  throw new Error('Production requires APP_ORIGIN, PUBLIC_WS_URL, SESSION_SECRET, SMTP_URL, and MAIL_FROM')
}
if (production && (!appOrigin.startsWith('https://') || !publicWsUrl.startsWith('wss://'))) throw new Error('Production requires HTTPS and WSS public URLs')
if (production && (sessionSecret.length < 64 || sessionSecret.includes('replace'))) throw new Error('Use a randomly generated SESSION_SECRET of at least 64 characters')
const dbPath = process.env.DATABASE_PATH || 'data/workspace.sqlite'
mkdirSync(dirname(dbPath), { recursive: true })
const db = new DatabaseSync(dbPath)
db.exec(`PRAGMA journal_mode=WAL;
PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS users (id TEXT PRIMARY KEY, name TEXT NOT NULL, color TEXT NOT NULL, email TEXT, password_hash TEXT, verified_at INTEGER);
CREATE TABLE IF NOT EXISTS documents (id TEXT PRIMARY KEY, title TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS memberships (document_id TEXT NOT NULL, user_id TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'editor', PRIMARY KEY(document_id,user_id));
CREATE TABLE IF NOT EXISTS y_states (document_id TEXT PRIMARY KEY, state BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS one_time_tokens (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, purpose TEXT NOT NULL, expires_at INTEGER NOT NULL);`)
const columns = table => new Set(db.prepare(`PRAGMA table_info(${table})`).all().map(column => column.name))
for (const [name, definition] of Object.entries({ email: 'TEXT', password_hash: 'TEXT', verified_at: 'INTEGER' })) {
  if (!columns('users').has(name)) db.exec(`ALTER TABLE users ADD COLUMN ${name} ${definition}`)
}
if (!columns('memberships').has('role')) db.exec("ALTER TABLE memberships ADD COLUMN role TEXT NOT NULL DEFAULT 'editor'")
db.exec('CREATE UNIQUE INDEX IF NOT EXISTS users_email_unique ON users(email) WHERE email IS NOT NULL')

const mailer = process.env.SMTP_URL ? nodemailer.createTransport(process.env.SMTP_URL) : null
const digest = value => createHash('sha256').update(value).digest('hex')
const cleanEmail = value => typeof value === 'string' ? value.trim().toLowerCase() : ''
const validEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value) && value.length <= 254
const validPassword = value => typeof value === 'string' && value.length >= 12 && value.length <= 128
const colorFor = id => ['#b84735', '#356f91', '#5c6e47', '#8a5b83'][parseInt(id.slice(0, 2), 16) % 4]
const cookieName = production ? '__Host-dw_session' : 'dw_session'
function setSessionCookie(response, token) {
  response.setHeader('Set-Cookie', `${cookieName}=${token}; Path=/; HttpOnly; SameSite=Lax; Max-Age=604800${appOrigin.startsWith('https:') ? '; Secure' : ''}`)
}
function clearSessionCookie(response) {
  response.setHeader('Set-Cookie', `${cookieName}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${appOrigin.startsWith('https:') ? '; Secure' : ''}`)
}
function sessionFromRequest(request) {
  const token = (request.headers.cookie || '').split(';').map(part => part.trim()).find(part => part.startsWith(`${cookieName}=`))?.slice(cookieName.length + 1)
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  const session = db.prepare('SELECT s.token_hash, s.user_id, s.expires_at, u.name, u.email, u.color FROM sessions s JOIN users u ON u.id=s.user_id WHERE s.token_hash=? AND u.verified_at IS NOT NULL').get(digest(token))
  return session && session.expires_at > Date.now() ? session : null
}
function createSession(response, userId) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('INSERT INTO sessions VALUES (?,?,?)').run(digest(token), userId, Date.now() + 7 * 24 * 60 * 60 * 1000)
  setSessionCookie(response, token)
}
function membership(documentId, userId) {
  return db.prepare('SELECT role FROM memberships WHERE document_id=? AND user_id=?').get(documentId, userId)
}
function issueSocketToken(session, documentId) {
  const body = Buffer.from(JSON.stringify({ userId: session.user_id, documentId, sessionHash: session.token_hash, exp: Date.now() + 2 * 60 * 1000 })).toString('base64url')
  const signature = createHmac('sha256', sessionSecret).update(body).digest('base64url')
  return `${body}.${signature}`
}
function verifySocketToken(value, documentId) {
  if (typeof value !== 'string' || value.length > 1000) return null
  const [body, signature] = value.split('.')
  if (!body || !signature) return null
  const expected = createHmac('sha256', sessionSecret).update(body).digest()
  const provided = Buffer.from(signature, 'base64url')
  if (expected.length !== provided.length || !timingSafeEqual(expected, provided)) return null
  try {
    const payload = JSON.parse(Buffer.from(body, 'base64url').toString())
    if (payload.documentId !== documentId || payload.exp <= Date.now()) return null
    const session = db.prepare('SELECT 1 FROM sessions WHERE token_hash=? AND user_id=? AND expires_at>?').get(payload.sessionHash, payload.userId, Date.now())
    return session && membership(documentId, payload.userId) ? payload.userId : null
  } catch { return null }
}
async function sendOneTimeLink(user, purpose) {
  const token = randomBytes(32).toString('base64url')
  db.prepare('DELETE FROM one_time_tokens WHERE user_id=? AND purpose=?').run(user.id, purpose)
  db.prepare('INSERT INTO one_time_tokens VALUES (?,?,?,?)').run(digest(token), user.id, purpose, Date.now() + 30 * 60 * 1000)
  const path = purpose === 'verify' ? 'verify' : 'reset'
  const url = `${appOrigin}/auth?mode=${path}&token=${encodeURIComponent(token)}`
  if (mailer) await mailer.sendMail({ from: process.env.MAIL_FROM, to: user.email, subject: purpose === 'verify' ? 'Verify your DraftWeave email' : 'Reset your DraftWeave password', text: `Open this link within 30 minutes:\n\n${url}\n\nIf you did not request this, you can ignore this message.` })
  return production ? undefined : url
}
function consumeOneTimeToken(token, purpose) {
  if (typeof token !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  const tokenHash = digest(token)
  const row = db.prepare('SELECT * FROM one_time_tokens WHERE token_hash=? AND purpose=? AND expires_at>?').get(tokenHash, purpose, Date.now())
  if (!row) return null
  db.prepare('DELETE FROM one_time_tokens WHERE token_hash=?').run(tokenHash)
  return row.user_id
}
const attempts = new Map()
function allowAttempt(key) {
  const now = Date.now()
  if (attempts.size > 1000) for (const [savedKey, saved] of attempts) if (saved.until < now) attempts.delete(savedKey)
  const entry = attempts.get(key)
  if (!entry || entry.until < now) { attempts.set(key, { count: 1, until: now + 15 * 60 * 1000 }); return true }
  entry.count += 1
  return entry.count <= 10
}
function json(response, code, value) {
  response.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' })
  response.end(JSON.stringify(value))
}
function error(response, code, message) { return json(response, code, { error: message }) }
async function readJson(request, maxBytes = 64 * 1024) {
  if (!request.headers['content-type']?.startsWith('application/json')) throw new Error('Expected JSON')
  let body = ''
  for await (const chunk of request) { body += chunk; if (body.length > maxBytes) throw new Error('Request is too large') }
  return JSON.parse(body || '{}')
}
function safeFilename(title) { return title.replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/^-|-$/g, '').slice(0, 70) || 'document' }
function sameOrigin(request) {
  const origin = request.headers.origin
  if (origin && origin !== appOrigin) return false
  if (request.headers['sec-fetch-site'] === 'cross-site') return false
  return !production || origin === appOrigin
}

const hocuspocus = new Hocuspocus({
  port: wsPort, address: host, debounce: 500,
  async onAuthenticate({ token, documentName, requestHeaders }) {
    const origin = requestHeaders?.origin
    if (origin && origin !== appOrigin) throw new Error('Origin denied')
    if (production && origin !== appOrigin) throw new Error('Origin required')
    const userId = verifySocketToken(token, documentName)
    if (!userId) throw new Error('Access denied')
    return { userId }
  },
  async onLoadDocument({ documentName }) {
    const row = db.prepare('SELECT state FROM y_states WHERE document_id=?').get(documentName)
    if (!row) throw new Error('Document not found')
    const document = new Y.Doc()
    Y.applyUpdate(document, new Uint8Array(row.state))
    return document
  },
  async onStoreDocument({ documentName, document }) {
    db.prepare('INSERT INTO y_states VALUES (?,?) ON CONFLICT(document_id) DO UPDATE SET state=excluded.state').run(documentName, Buffer.from(Y.encodeStateAsUpdate(document)))
    db.prepare('UPDATE documents SET updated_at=? WHERE id=?').run(new Date().toISOString(), documentName)
  },
})

const httpServer = createServer(async (request, response) => {
  response.setHeader('X-Content-Type-Options', 'nosniff')
  response.setHeader('X-Frame-Options', 'DENY')
  response.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin')
  if (appOrigin.startsWith('https:')) response.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  const url = new URL(request.url, appOrigin)
  const path = url.pathname
  const method = request.method
  try {
    if (path === '/api/health' && method === 'GET') return json(response, 200, { ok: true })
    if (path.startsWith('/api/') && !['GET', 'HEAD', 'OPTIONS'].includes(method) && !sameOrigin(request)) return error(response, 403, 'Request origin denied')
    if (path === '/api/auth/register' && method === 'POST') {
      const body = await readJson(request)
      const email = cleanEmail(body.email), name = typeof body.name === 'string' ? body.name.trim() : ''
      if (!validEmail(email) || name.length < 2 || name.length > 80 || !validPassword(body.password)) return error(response, 400, 'Enter a name, valid email, and password of at least 12 characters')
      if (!allowAttempt(`register-ip:${request.socket.remoteAddress}`) || !allowAttempt(`register:${request.socket.remoteAddress}:${email}`)) return error(response, 429, 'Too many attempts. Try again later')
      if (db.prepare('SELECT 1 FROM users WHERE email=?').get(email)) return error(response, 409, 'An account with this email already exists')
      const id = randomUUID()
      const passwordHash = await hash(body.password, { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 })
      db.prepare('INSERT INTO users (id,name,color,email,password_hash,verified_at) VALUES (?,?,?,?,?,NULL)').run(id, name, colorFor(id), email, passwordHash)
      let verificationUrl
      try { verificationUrl = await sendOneTimeLink({ id, email }, 'verify') }
      catch (cause) { db.prepare('DELETE FROM one_time_tokens WHERE user_id=?').run(id); db.prepare('DELETE FROM users WHERE id=?').run(id); throw cause }
      return json(response, 201, { message: 'Check your email to verify your account', verificationUrl })
    }
    if (path === '/api/auth/resend' && method === 'POST') {
      const { email: rawEmail } = await readJson(request)
      const email = cleanEmail(rawEmail)
      if (!allowAttempt(`resend-ip:${request.socket.remoteAddress}`) || !allowAttempt(`resend:${request.socket.remoteAddress}:${email}`)) return error(response, 429, 'Too many attempts. Try again later')
      const user = db.prepare('SELECT id,email FROM users WHERE email=? AND verified_at IS NULL').get(email)
      const verificationUrl = user ? await sendOneTimeLink(user, 'verify') : undefined
      return json(response, 200, { message: 'If this account needs verification, a new link has been sent', verificationUrl })
    }
    if (path === '/api/auth/verify' && method === 'POST') {
      const { token } = await readJson(request)
      const userId = consumeOneTimeToken(token, 'verify')
      if (!userId) return error(response, 400, 'This verification link is invalid or expired')
      db.prepare('UPDATE users SET verified_at=? WHERE id=?').run(Date.now(), userId)
      return json(response, 200, { ok: true })
    }
    if (path === '/api/auth/login' && method === 'POST') {
      const { email: rawEmail, password } = await readJson(request)
      const email = cleanEmail(rawEmail)
      if (!allowAttempt(`login-ip:${request.socket.remoteAddress}`) || !allowAttempt(`login:${request.socket.remoteAddress}:${email}`)) return error(response, 429, 'Too many attempts. Try again later')
      const user = db.prepare('SELECT * FROM users WHERE email=?').get(email)
      if (!user?.password_hash || typeof password !== 'string' || !(await verify(user.password_hash, password))) return error(response, 401, 'Invalid email or password')
      if (!user.verified_at) return error(response, 403, 'Verify your email before signing in')
      createSession(response, user.id)
      attempts.delete(`login:${request.socket.remoteAddress}:${email}`)
      return json(response, 200, { user: { id: user.id, name: user.name, email: user.email, color: user.color } })
    }
    if (path === '/api/auth/forgot' && method === 'POST') {
      const { email: rawEmail } = await readJson(request)
      const email = cleanEmail(rawEmail)
      if (!allowAttempt(`forgot-ip:${request.socket.remoteAddress}`) || !allowAttempt(`forgot:${request.socket.remoteAddress}:${email}`)) return error(response, 429, 'Too many attempts. Try again later')
      const user = db.prepare('SELECT id,email FROM users WHERE email=? AND verified_at IS NOT NULL').get(email)
      const resetUrl = user ? await sendOneTimeLink(user, 'reset') : undefined
      return json(response, 200, { message: 'If that account exists, a reset link has been sent', resetUrl })
    }
    if (path === '/api/auth/reset' && method === 'POST') {
      const { token, password } = await readJson(request)
      if (!validPassword(password)) return error(response, 400, 'Use a password of at least 12 characters')
      const userId = consumeOneTimeToken(token, 'reset')
      if (!userId) return error(response, 400, 'This reset link is invalid or expired')
      const passwordHash = await hash(password, { memoryCost: 19456, timeCost: 2, parallelism: 1, algorithm: 2 })
      db.prepare('UPDATE users SET password_hash=? WHERE id=?').run(passwordHash, userId)
      db.prepare('DELETE FROM sessions WHERE user_id=?').run(userId)
      for (const row of db.prepare('SELECT document_id FROM memberships WHERE user_id=?').all(userId)) hocuspocus.closeConnections(row.document_id)
      return json(response, 200, { ok: true })
    }
    const session = sessionFromRequest(request)
    if (path === '/api/auth/logout' && method === 'POST') {
      if (session) {
        db.prepare('DELETE FROM sessions WHERE token_hash=?').run(session.token_hash)
        for (const row of db.prepare('SELECT document_id FROM memberships WHERE user_id=?').all(session.user_id)) hocuspocus.closeConnections(row.document_id)
      }
      clearSessionCookie(response)
      return json(response, 200, { ok: true })
    }
    if (path === '/api/session' && method === 'GET') {
      if (!session) return error(response, 401, 'Sign in to continue')
      return json(response, 200, { user: { id: session.user_id, name: session.name, email: session.email, color: session.color }, wsUrl: publicWsUrl })
    }
    if (path.startsWith('/api/documents') && !session) return error(response, 401, 'Sign in to continue')
    if (path === '/api/documents' && method === 'GET') {
      const documents = db.prepare('SELECT d.*, m.role FROM documents d JOIN memberships m ON d.id=m.document_id WHERE m.user_id=? ORDER BY d.updated_at DESC').all(session.user_id)
      return json(response, 200, { documents })
    }
    if (path === '/api/documents' && method === 'POST') {
      const body = await readJson(request)
      const id = randomUUID(), now = new Date().toISOString()
      const title = typeof body.title === 'string' && body.title.trim() ? body.title.trim().slice(0, 120) : 'Untitled document'
      db.prepare('INSERT INTO documents VALUES (?,?,?,?)').run(id, title, now, now)
      db.prepare('INSERT INTO memberships VALUES (?,?,?)').run(id, session.user_id, 'owner')
      db.prepare('INSERT INTO y_states VALUES (?,?)').run(id, Buffer.from(Y.encodeStateAsUpdate(new Y.Doc())))
      return json(response, 201, { document: { id, title, created_at: now, updated_at: now, role: 'owner' } })
    }
    const match = path.match(/^\/api\/documents\/([^/]+)(?:\/(socket-token|members|export))?$/)
    if (match) {
      const documentId = match[1], action = match[2]
      const access = membership(documentId, session.user_id)
      if (!access) return error(response, 403, 'You do not have access to this document')
      if (!action && method === 'GET') {
        const document = db.prepare('SELECT * FROM documents WHERE id=?').get(documentId)
        const members = db.prepare('SELECT u.id,u.name,u.email,u.color,m.role FROM users u JOIN memberships m ON m.user_id=u.id WHERE m.document_id=?').all(documentId)
        return json(response, 200, { document: { ...document, role: access.role }, members })
      }
      if (!action && method === 'PATCH') {
        const { title } = await readJson(request)
        if (typeof title !== 'string' || !title.trim()) return error(response, 400, 'Title is required')
        db.prepare('UPDATE documents SET title=?,updated_at=? WHERE id=?').run(title.trim().slice(0, 120), new Date().toISOString(), documentId)
        return json(response, 200, { ok: true })
      }
      if (action === 'socket-token' && method === 'GET') return json(response, 200, { token: issueSocketToken(session, documentId) })
      if (action === 'members' && method === 'POST') {
        if (access.role !== 'owner') return error(response, 403, 'Only the owner can share this document')
        const { email: rawEmail } = await readJson(request)
        const user = db.prepare('SELECT id,name,email,color FROM users WHERE email=? AND verified_at IS NOT NULL').get(cleanEmail(rawEmail))
        if (!user) return error(response, 404, 'Ask this person to create and verify an account first')
        db.prepare("INSERT OR IGNORE INTO memberships VALUES (?,?,'editor')").run(documentId, user.id)
        return json(response, 200, { member: { ...user, role: user.id === session.user_id ? 'owner' : 'editor' } })
      }
      if (action === 'members' && method === 'DELETE') {
        if (access.role !== 'owner') return error(response, 403, 'Only the owner can change access')
        const { userId } = await readJson(request)
        const target = membership(documentId, userId)
        if (!target || target.role === 'owner') return error(response, 400, 'Owner access cannot be removed')
        db.prepare('DELETE FROM memberships WHERE document_id=? AND user_id=?').run(documentId, userId)
        hocuspocus.closeConnections(documentId)
        return json(response, 200, { ok: true })
      }
      if (action === 'export' && method === 'POST') {
        const format = url.searchParams.get('format')
        if (!['docx', 'pdf'].includes(format)) return error(response, 400, 'Choose Word or PDF')
        const { content } = await readJson(request, 1024 * 1024)
        const document = validateDocument(content)
        const title = db.prepare('SELECT title FROM documents WHERE id=?').get(documentId).title
        const buffer = format === 'docx' ? await wordBuffer(title, document) : await pdfBuffer(title, document)
        response.writeHead(200, { 'Content-Type': format === 'docx' ? 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' : 'application/pdf', 'Content-Disposition': `attachment; filename="${safeFilename(title)}.${format}"`, 'Content-Length': buffer.length, 'Cache-Control': 'no-store' })
        response.end(buffer)
        return
      }
    }
    if (path.startsWith('/api/')) return error(response, 404, 'Not found')
    return handle(request, response)
  } catch (cause) {
    console.error(cause)
    if (response.headersSent) return response.end()
    return error(response, cause instanceof SyntaxError || cause.message?.includes('Invalid') || cause.message?.includes('Unsupported') || cause.message?.includes('large') || cause.message?.includes('JSON') ? 400 : 500, 'Unable to complete this request')
  }
})
const app = next({ dev: !production, httpServer, hostname: host, port })
await app.prepare()
const handle = app.getRequestHandler()
httpServer.on('upgrade', app.getUpgradeHandler())
httpServer.listen(port, host, () => console.log(`DraftWeave ${appOrigin}`))
await hocuspocus.listen()
