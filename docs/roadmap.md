# Roadmap

## Phase 0

- Establish workspace layout
- Translate the Aaron Makelky brand system into reusable tokens
- Ship a branded studio shell
- Document the package seams and open-source direction

## Phase 1

- Add a local dev server for ephemeral session creation
- Connect browser voice transport with the OpenAI Realtime API
- Stream partial transcripts into the studio shell
- Add safe presenter navigation tools

Current status:

- local server and presenter routes are implemented
- browser Realtime WebRTC client scaffold is implemented
- safe presenter tool handling is implemented
- transcript display is wired in the studio shell
- basic deck patch preview and write operations are implemented against a real Slidev deck file
- the studio snapshot now reflects deck notes, bullets, and section headings from the real Slidev source
- the Slidev addon syncs presenter navigation through the same local control plane used by the studio
- staged deck previews now require explicit approval before write, and the latest server-applied patch can be undone
- approved writes now produce persistent named revisions that can be restored later by id
- saved revisions can now be compared against the current deck before restore
- the example deck can now run and build through local Slidev scripts

## Phase 2

- Represent edits as structured commands before markdown changes
- Build guarded markdown patch generation for Slidev decks
- Expand revision history into branching and merge-aware workflows
- Mirror active session state into the Slidev addon overlay

## Phase 3

- Live branch deck variants during presentation
- Presenter notes as a voice-aware side channel
- Theme and export adaptation controls
- Multi-user collaboration and remote co-presenting

## Open-source priorities

- Keep the package seams publishable
- Document local-first workflows clearly
- Prefer plain markdown and typed contracts over hidden state
- Make it easy to use the addon without adopting the full studio
