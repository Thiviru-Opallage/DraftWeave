# Work sample task: reconnect indicator

Add a reconnect indicator to the DraftWeave editor. When its WebSocket connection drops, the visible status must change from **Live** to **Reconnecting**. Once the provider has synchronized again, it must return to **Live**. The editor must keep its existing Yjs document during the interruption and merge changes made by another participant after the connection returns; it must never replace the document with a blank editor.

## Acceptance checks

1. Create and verify two accounts, then share a document between them.
2. Open the document in separate browser contexts; confirm each person's edits appear in both.
3. Interrupt one browser's WebSocket while the other adds text. The disconnected browser shows **Reconnecting** and retains its document.
4. Restore the connection. The status returns to **Live** and the new text appears.
5. Open a fresh authenticated session and confirm both edits load from the server.

The corresponding reproducible check is in [the Playwright suite](../tests/collaboration.spec.ts).
