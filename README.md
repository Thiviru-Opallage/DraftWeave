# DraftWeave

A collaborative editor for shared drafts. People create verified accounts, share documents with other registered members, edit together with live carets, and download Word or PDF copies.

![DraftWeave editor preview](docs/editor-preview.png)

## Run locally

Requires Node.js 22 or newer. Install dependencies and start the HTTP and WebSocket servers:

```bash
npm ci
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Create two accounts in separate browser profiles. With no SMTP configured, the local sign-up screen displays a verification link. Create a document in one account, then use **Share** to add the other account's verified email. Both accounts can edit; the owner controls membership. **Export** downloads the current draft as `.docx` or `.pdf`.

If ports 3000 or 1234 are in use, stop the existing DraftWeave process or set `PORT` and `WS_PORT`. Set `APP_ORIGIN` and `PUBLIC_WS_URL` to match those local ports. The default SQLite database is `data/workspace.sqlite`; `DATABASE_PATH` changes it.

## Checks

```bash
npx playwright install chromium
npm run typecheck
npm run test:e2e
npm run build
```

Playwright starts an isolated test server on ports 3100 and 1235 with a disposable database. It checks account verification, document sharing, concurrent edits, reconnect and catch-up, persisted content in a fresh session, unauthorized HTTP and WebSocket access, keyboard toolbar use, Word and PDF downloads, password reset, and logout.

## Deploying

Build with `npm run build`, then start with `npm start`. Set the variables in [`.env.example`](.env.example) as private deployment secrets. `APP_ORIGIN` must be the public HTTPS origin and `PUBLIC_WS_URL` the public WSS address. Route the WebSocket endpoint to `WS_PORT`, serve the HTTP app on `PORT`, and configure working SMTP delivery. Generate a random `SESSION_SECRET` with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Production startup rejects missing TLS URLs, mail settings, or a short placeholder secret.

This is a single-server deployment baseline. Use durable storage, regular SQLite backups including the write-ahead log, TLS, email delivery monitoring, and operational monitoring before accepting real user data. Multiple app instances require a shared database and a Hocuspocus scaling design. Existing local demo users have no passwords and cannot sign in; create new verified accounts. Existing demo documents remain in the local database but are not automatically assigned to new accounts.

The application hashes passwords with Argon2id, uses opaque HttpOnly session cookies and short-lived document-bound WebSocket credentials, checks membership on HTTP routes and the WebSocket server, and keeps awareness state ephemeral. Document metadata and Yjs updates are stored in separate SQLite tables. Password reset revokes sessions. StarterKit undo is disabled so Tiptap collaboration owns undo.

The `docx`, `pdfkit`, and Argon2 libraries have no per-export license fee. Hosting, a domain, storage, backups, TLS termination, and SMTP service may have charges.

## Repository files

Source, configuration, `package-lock.json`, tests, mockup, and [task brief](docs/TASK_BRIEF.md) belong in Git. Generated `next-env.d.ts`, `.next/`, `node_modules/`, local SQLite files, browser test results, and `.env.local` belong in `.gitignore`. Commit `.env.example` as documentation, never a real secret.

- [Original mockup](docs/mockup.svg)
- [Current editor preview](docs/editor-preview.png) and [two-window demo](docs/demo/two-window-demo.webm)
- [Reconnect task brief](docs/TASK_BRIEF.md)
- [Playwright suite](tests/collaboration.spec.ts)
- [Two-window recording script](scripts/record-demo.mjs)

The original document-list and mobile previews in `docs/` show the earlier fictional demo. The current app uses verified accounts and starts with an empty workspace.
