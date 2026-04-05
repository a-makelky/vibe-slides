# vibe-slides

`vibe-slides` is an open-source presentation studio built around [Slidev](https://sli.dev) and the OpenAI Realtime API. The product goal is straightforward: edit, present, and steer a deck with live voice while preserving the authoring clarity that makes Slidev attractive in the first place.

This repository starts as a modular greenfield monorepo:

- `apps/studio`: the main authoring and presentation shell
- `packages/brand`: Aaron Makelky brand tokens translated into reusable app primitives
- `packages/ui`: shared Vue UI components
- `packages/sdk`: shared product and protocol types
- `packages/deck-engine`: deck patching and document transform primitives
- `packages/realtime-browser`: low-latency browser client boundaries
- `packages/realtime-server`: session orchestration and tool manifests
- `packages/slidev-addon-vibe-slides`: Slidev addon surface for voice-aware overlays and components
- `examples/basic-deck`: local Slidev example wired to the addon

## Product Thesis

`vibe-slides` should feel like one system:

- Slide authoring remains markdown-first and Git-friendly.
- Voice is not a gimmick layer. It becomes a first-class control plane for editing, presenting, and redirecting flow.
- Low-latency speech lives close to the browser. Deliberate deck mutations and file writes stay server-controlled.
- The UI stays calm, premium, and legible during live presenting.

## Initial Architecture

The current repo is a first scaffold for that shape:

1. Browser voice session uses the OpenAI Realtime API over WebRTC for low-latency audio.
2. A local server mints ephemeral session credentials, owns tool manifests, and validates deck mutations.
3. Slide operations are represented as typed commands before becoming markdown edits.
4. A Slidev addon exposes overlays, helpers, and presentation-aware UI inside decks.

More detail lives in [docs/architecture.md](docs/architecture.md) and [docs/roadmap.md](docs/roadmap.md).

## Design Direction

The visual system in this repo is based on Aaron Makelky's personal brand design language:

- Navy `#000957` as the anchor color
- Electric teal `#2DD4BF` as the sole accent
- Off-white `#F8FAFC` as the default light surface
- `Syne` for display typography
- `DM Sans` for interface and body copy

## Local Development

Copy `.env.example` to `.env.local` if you want live OpenAI Realtime sessions. `.env.local` is gitignored and is the recommended place for a local `OPENAI_API_KEY`. Without that key, the local control plane stays in mock mode but the studio UI and presenter routing still work.

```bash
npm install
npm run dev:full
```

Useful commands:

```bash
npm run dev:studio
npm run dev:server
npm run dev:deck
npm run dev:lab
npm run dev:deck:lab
npm run build:deck
npm run build:deck:lab
npm run typecheck
npm run build
```

Key local env vars:

- `VIBE_SLIDES_DECK_PATH` points the control plane at the Slidev deck file it should read and patch
- `VIBE_SLIDES_DECK_PORT` controls which port the Slidev deck uses in the combined launcher
- `VITE_VIBE_SLIDES_API_BASE` tells the studio UI where the local control plane lives
- `OPENAI_API_KEY` enables live ephemeral Realtime sessions instead of mock mode

## Live Voice Testing

The best place to test `vibe-slides` right now is your local laptop. That keeps microphone permissions, browser WebRTC, local deck writes, and the control-plane server in one environment.

Recommended local setup:

1. Copy `.env.example` to `.env.local`.
2. Set `OPENAI_API_KEY` in `.env.local`.
3. Run `npm run dev:lab`.
4. Open the studio at `http://127.0.0.1:5173`.
5. Open the voice lab deck at `http://127.0.0.1:3040`.
6. Open the presenter route at `http://127.0.0.1:3040/presenter` if you want to test synced presentation flow.
7. In the studio, confirm the right rail shows `Realtime: live` before you press `Connect voice`.

The included lab deck at `examples/voice-lab/slides.md` is designed to exercise:

- presenter navigation
- staged deck edits and approval
- revision compare before restore
- presenter notes rewrites

There is a more detailed checklist in [docs/live-testing.md](docs/live-testing.md).

## Phase 1 status

The repo now includes:

- a local realtime control-plane server at `http://127.0.0.1:8787`
- live studio snapshot, presenter command, and deck patch endpoints
- safe `presenter.get_state` and `presenter.navigate` tool definitions
- a browser Realtime WebRTC client scaffold that requests an ephemeral client secret from the local server and handles tool calls
- a real deck parser and patcher that reads and writes Slidev markdown decks
- notes, bullets, and section-heading extraction from the active Slidev deck for richer studio and voice context
- structured deck patch operations for titles, bullets, section bodies, presenter notes, and slide append
- preview-first deck staging with explicit approval and one-step undo for server-applied writes
- persistent named revision history stored in a hidden sidecar file next to each deck
- revision compare/diff controls so saved states can be inspected before restore
- restore-by-revision controls in the studio and corresponding realtime tools for revision lookup and rollback
- presenter-route sync inside the Slidev addon so deck navigation stays aligned with the local control plane
- runnable Slidev example deck workflows through `npm run dev:deck` and `npm run build:deck`

Current limitations:

- deck mutation is still intentionally bounded: edits are typed and local-first, but there is still no branching or merge-aware revision model
- the Slidev addon is still a lightweight shell rather than a full mirrored presenter runtime
- voice connection requires a local `OPENAI_API_KEY`
