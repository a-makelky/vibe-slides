---
theme: default
addons:
  - ../packages/slidev-addon-vibe-slides
title: vibe-slides demo
---

# vibe-slides

Voice-native control for markdown-first slides.

---

layout: center
class: text-center
---

## Why this matters

- Keep Slidev authoring simple
- Add realtime voice for edits and presenting
- Preserve Git-friendly source and open extension points

<!--
- Mention that presenter notes are editable through the local control plane.
- Use the deck overlay to keep presenter context visible.
-->

---

<VibeVoiceDock />

### Live cue

The deck can expose realtime presenter signals through the addon surface.

<!--
- Explain that the deck surface can now issue presenter commands.
- Point out that server state and presenter route stay aligned.
-->
