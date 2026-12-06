# Work sample task: reconnect indicator

Add a reconnect indicator to the DraftWeave editor. When its WebSocket connection drops, the visible status must change from **Live** to **Reconnecting**. Once the provider has synchronized again, it must return to **Live**. The editor must keep its existing Yjs document during the interruption and merge changes made by another participant after the connection returns; it must never replace the document with a blank editor.

## Acceptance checks

1. Open the seeded brief as Alex and Sam in separate browser contexts.
2. Confirm edits in different paragraphs appear in both sessions.
3. Take Alex offline while Sam adds text; Alex sees **Reconnecting** with the current document still visible.
4. Restore Alex's network; Alex sees **Live** and Sam's text.
5. Open a fresh session and confirm both edits load from the server.

The corresponding reproducible check is `tests/collaboration.spec.ts`.
