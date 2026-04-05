# Live Testing

## Recommended environment

Use your local laptop for live testing.

Why:

- microphone permission prompts behave predictably in a real local browser session
- the local server can safely hold `OPENAI_API_KEY` and mint ephemeral Realtime client secrets
- deck writes and revision history stay attached to a local Slidev file
- the studio, deck, and presenter route can all be observed at once

## Secure local key placement

Put `OPENAI_API_KEY` in `.env.local` at the repo root.

That file is gitignored and is the intended local-only config path for live testing.

Example:

```env
OPENAI_API_KEY=sk-...
VIBE_SLIDES_SERVER_HOST=127.0.0.1
VIBE_SLIDES_SERVER_PORT=8787
VIBE_SLIDES_DECK_PATH=examples/voice-lab/slides.md
VIBE_SLIDES_DECK_PORT=3040
VITE_VIBE_SLIDES_API_BASE=http://127.0.0.1:8787
VIBE_SLIDES_REALTIME_MODEL=gpt-realtime
VIBE_SLIDES_REALTIME_VOICE=marin
```

## Launch flow

```bash
npm install
npm run dev:lab
```

Open:

- studio: `http://127.0.0.1:5173`
- deck: `http://127.0.0.1:3040`
- presenter: `http://127.0.0.1:3040/presenter`

Before connecting voice, confirm the studio health panel shows that the local server has an OpenAI key loaded and is in live mode.

## Suggested test loop

1. In the deck, verify the dock shows the current slide and can navigate with `Prev` and `Next`.
2. In the studio, press `Connect voice`.
3. Say `next slide` and `previous slide`.
4. Say `go to slide four`.
5. Ask for a staged title rewrite on the active slide.
6. Approve the staged patch from the studio.
7. Compare the current deck against `Revision 001`.
8. Restore `Revision 001`.
9. Ask to replace presenter notes on the final slide.

## Good prompts for the current build

- `Next slide.`
- `Go to slide three.`
- `Stage a title rewrite for this slide to say Deck mutation checks.`
- `Append a bullet about preview-first safety.`
- `Compare the current deck against Revision 001.`
- `Restore Revision 001.`
- `Replace the presenter notes with a tighter closing cue.`

## Current boundaries

- voice-triggered deck writes still respect preview-first approval
- restore is linearly revisioned, not branch-aware
- the studio remains the clearest approval surface for risky mutations
