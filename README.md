# DraftWeave

A small, fictional design team's shared writing space. Alex and Sam can edit the same brief at once, see each other's carets, and recover from a dropped connection without losing either person's work.

![DraftWeave editor](docs/editor-preview.png)

## Run locally

Requires Node.js 22 or newer. The app uses Node's built-in SQLite module.

```bash
npm install
npm run dev
```

Open [http://127.0.0.1:3000](http://127.0.0.1:3000). Use the account switch on the document list to open separate browser profiles as Alex and Sam. The HTTP app runs on port 3000 and Hocuspocus on port 1234; set `PORT` and `WS_PORT` to change them. SQLite lives in `data/draftweave.sqlite` by default, or at `DATABASE_PATH`.

## Checks

```bash
npx playwright install chromium
npm run typecheck
npm run test:e2e
npm run build
```

The Playwright suite uses separate browser contexts for Alex and Sam. It verifies concurrent edits in different parts of the brief, a controlled WebSocket interruption and catch-up, a fresh session loading saved content, server-side membership rejection, and keyboard toolbar operation. A manual server restart was also checked against the saved SQLite state.

## How it works

- Next.js renders the document list and editor shell; Tiptap handles headings, bold, lists, and keyboard input.
- Tiptap Collaboration binds to a Yjs document. StarterKit undo is disabled so collaboration has the only undo history.
- Hocuspocus checks the signed demo session and membership in `onAuthenticate` **before** loading the Yjs document. A user without access cannot sync over the socket even if they bypass the UI.
- SQLite keeps `documents` metadata and `memberships` apart from binary `y_states`. Hocuspocus stores the merged Yjs state. Carets and presence live only in awareness and are not saved.
- The editor keeps its Yjs instance during a disconnect and changes status to **Reconnecting**. It returns to **Live** only after the provider syncs.

This is a local work sample. Account switching intentionally has no password, and the development signing secret is a fallback. Replace demo account selection with real authentication, configure `SESSION_SECRET`, and serve the WebSocket through TLS before exposing it publicly.

## Work sample assets

- [Original editor mockup](docs/mockup.svg)
- [Document list preview](docs/workspace-preview.png), [desktop editor](docs/editor-preview.png), and [mobile editor](docs/editor-mobile-preview.png)
- [Short task brief: reconnect indicator](docs/TASK_BRIEF.md)
- [Two-window demo](docs/demo/two-window-demo.webm)
- [Reproducible Playwright tests](tests/collaboration.spec.ts)
- [Demo recording script](scripts/record-demo.mjs)

The seeded Northstar identity brief and all names and copy are fictional. V1 omits invitations, comments, history, and full offline editing.
