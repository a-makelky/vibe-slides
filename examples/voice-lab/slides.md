---
theme: default
addons:
  - ../packages/slidev-addon-vibe-slides
title: vibe-slides voice lab
---

# vibe-slides voice lab

Use this deck to test live presenter control, markdown mutation, revision compare, and restore flows.

---

layout: center
class: text-center
---

## Presenter checks

- Say "next slide" and "previous slide"
- Ask to jump to slide four
- Switch between compose, edit, and present

<!--
- Confirm that the studio state and Slidev presenter route stay aligned.
- Use the dock to verify that control-plane sync still works without voice.
-->

---

## Deck write checks

- Rewrite this title to "Deck mutation checks"
- Append a bullet about preview-first safety
- Replace one bullet to prove typed operations flow through the server

<!--
- Stage the patch first.
- Approve it only after the preview in the studio looks correct.
-->

---

<VibeVoiceDock />

## Revision compare checks

- Compare the current deck against Revision 001
- Restore Revision 001 after inspecting the diff
- Re-apply a small change and compare again

<!--
- Verify that added lines are what would appear after restore.
- Verify that removed lines are what would disappear from the current deck.
-->

---

## Notes checks

- Replace these presenter notes with a tighter live cue
- Append a note about closing with the open-source roadmap

<!--
- Mention latency, approval gates, and local server authority.
- End with the fact that the deck source stays Git-friendly.
-->
