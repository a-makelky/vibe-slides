# Architecture

## Product split

`vibe-slides` deliberately separates low-latency interaction from durable deck mutation.

1. Browser session
   Captures microphone input, streams audio to the OpenAI Realtime API, renders partial transcripts, and reacts to interruption quickly.
2. Local server
   Mints ephemeral realtime sessions, defines tool manifests, validates risky operations, and serializes deck changes.
3. Deck engine
   Converts model intent into structured operations before touching markdown.
4. Slidev addon
   Renders overlays, presenter cues, and voice-aware deck components inside Slidev.

## Realtime flow

1. Studio requests a short-lived session from the local server.
2. Browser establishes a Realtime API session over WebRTC for low-latency audio.
3. Realtime model emits transcript and intent signals.
4. Safe tool calls such as presenter navigation round-trip through the local server.
5. Deck edits stage as previews first, then become markdown patches through the deck engine only after approval.
6. Approved writes become named revisions in a hidden sidecar history file beside the deck.
7. Saved revisions can be compared against the current deck before restore.
8. Slidev reloads the deck and the presenter surface stays synchronized.

## Current control-plane endpoints

- `GET /health`
  Returns server health, configured model and voice, and whether OpenAI credentials are present.
- `GET /api/studio/snapshot`
  Returns the in-memory studio snapshot that drives the current UI, including slide titles, note previews, bullet lists, and section headings derived from the active Slidev deck.
- `POST /api/presenter/command`
  Applies a safe presenter command such as `next`, `previous`, `go_to_slide`, or `set_mode`.
- `POST /api/realtime/session`
  Mints an ephemeral Realtime client secret when `OPENAI_API_KEY` is available, otherwise returns a mock-mode response.
- `POST /api/deck/patch`
  Accepts structured deck operations and stages a preview by default, or writes immediately only when `dryRun` is explicitly `false`.
  Current operations include title replacement, generic text replacement, bullet replacement, bullet append, section body replacement, presenter-note replacement or append, and slide append.
- `POST /api/deck/approve`
  Applies the currently staged deck preview if the underlying deck file has not drifted since preview time.
- `POST /api/deck/undo`
  Restores the most recent server-applied deck patch when the current deck still matches that latest applied revision.
- `GET /api/deck/history`
  Returns the named revision history for the current deck and identifies the current revision id.
- `POST /api/deck/compare`
  Compares the current deck source against a specific saved revision and returns a line-level diff summary plus context hunks.
- `POST /api/deck/restore`
  Restores the deck to a specific named revision by id without requiring that it be the latest change.

## Safety model

- The model should not write deck files directly from the browser.
- Presenter navigation is safe-by-default and server-authoritative in the current implementation.
- Deck mutation tools now exist, but they default to preview mode and should move through explicit approval before writing.
- Revision state is persisted in a hidden sidecar file, so restore targets survive server restarts.
- Restore decisions can be inspected with a safe compare path before any write occurs.
- Theme mutation tools should still be gated and validated.
- Session instructions should remain stable during a live run to preserve cache efficiency and predictable behavior.

## Initial package boundaries

- `@vibe-slides/studio`
  Main shell for editing and presenting.
- `@vibe-slides/brand`
  Shared tokens, typography, and baseline CSS.
- `@vibe-slides/ui`
  Vue components that should not know about transport details.
- `@vibe-slides/sdk`
  Shared contracts for snapshot state, intents, and tools.
- `@vibe-slides/deck-engine`
  Source transforms and operation application.
- `@vibe-slides/realtime-browser`
  Browser-facing session client and event mapping.
- `@vibe-slides/realtime-server`
  Session policy, tool definitions, and backend helpers.
- `slidev-addon-vibe-slides`
  Slidev-native components and overlays.
