# DraftWeave

<!-- impeccable:product-schema 1 -->

## Platform
web

## Stack
Next.js, React, TypeScript, Tiptap, Yjs, Hocuspocus, SQLite, Playwright (specified by the project brief).

## Users
A fictional two-person design team, Alex and Sam, jointly editing a design brief in separate browser sessions.

## Product Purpose
Keep concurrent edits to one shared document visible and durable through reconnects and restarts.

## Operating Context
The demo starts with two accounts and one shared design brief. People create and open documents from a list, format text, and see who is present and where they are editing.

## Capabilities and Constraints
V1 includes a document list, editor, formatting toolbar, presence, connection state, server-side document access checks, and SQLite persistence. Invitations, comments, history, and full offline editing are out of scope. Account switching is a local demo affordance, not production authentication.

## Brand Commitments
The name is DraftWeave. All content and mockups are original and fictional.

## Product Principles
- The document is the center of attention.
- Collaboration state is understandable at a glance.
- A reconnect must retain existing content and merge later edits.
- Keyboard access is part of the core workflow.
