<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, shallowRef } from "vue";
import { brandTokens } from "@vibe-slides/brand";
import { RealtimeBrowserClient, type BrowserCommandEvent } from "@vibe-slides/realtime-browser";
import type {
  ConnectionStatus,
  DeckCompareResponse,
  DeckPatchOperation,
  PresenterCommand,
  ServerHealth,
  StudioMode,
  StudioSnapshot,
} from "@vibe-slides/sdk";
import { MeterStrip, SectionHeader, SignalPill } from "@vibe-slides/ui";
import {
  apiBase,
  approvePendingDeckPatch,
  compareDeckRevision,
  fetchServerHealth,
  fetchStudioSnapshot,
  restoreDeckRevision,
  sendDeckPatch,
  sendPresenterCommand,
  undoLastDeckPatch,
} from "./lib/studio-api";

function createFallbackSnapshot(): StudioSnapshot {
  return {
    deckTitle: "vibe-slides architecture deck",
    deckPath: "examples/basic-deck/slides.md",
    mode: "edit",
    voiceStatus: "idle",
    realtimeMode: "mock",
    currentSlideId: "slide-03",
    slides: [
      {
        id: "slide-01",
        index: 1,
        title: "Why vibe-slides exists",
        state: "ready",
        notes: "Ground the product thesis fast.",
        bullets: ["Keep Slidev authoring clean", "Use voice for live direction changes"],
        sectionHeadings: ["Why now"],
      },
      {
        id: "slide-02",
        index: 2,
        title: "Voice as a control plane",
        state: "ready",
        notes: "Low-latency direction changes.",
        bullets: ["Browser transport stays realtime", "Deck writes stay server-authoritative"],
        sectionHeadings: ["Interaction loop"],
      },
      {
        id: "slide-03",
        index: 3,
        title: "Architecture for live editing",
        state: "live",
        notes: "Separate speech transport from deck writes.",
        bullets: ["Typed commands before markdown writes", "Preview-first mutations for deck safety"],
        sectionHeadings: ["Control plane"],
      },
      {
        id: "slide-04",
        index: 4,
        title: "Open-source package map",
        state: "draft",
        notes: "Explain how addons, SDK, and server fit.",
        bullets: ["Keep package seams publishable", "Make the addon usable by itself"],
        sectionHeadings: ["OSS shape"],
      },
    ],
    queuedIntents: [
      {
        id: "intent-01",
        label: "Rewrite slide three headline",
        scope: "slide",
        confidence: 0.93,
        transcript: "Tighten the architecture headline and make the subcopy more direct.",
      },
      {
        id: "intent-02",
        label: "Advance to next slide on applause",
        scope: "presenter",
        confidence: 0.71,
        transcript: "If the audience lands on the demo point, push to the open-source map automatically.",
      },
    ],
    meters: [
      { label: "Voice activity", value: 0.18 },
      { label: "Intent confidence", value: 0.76 },
      { label: "Tool safety window", value: 0.91 },
    ],
    tools: [
      {
        name: "presenter.get_state",
        description: "Return the current presenter mode, active slide, and navigation boundaries.",
        safeByDefault: true,
      },
      {
        name: "presenter.navigate",
        description: "Move the live deck safely by going next, previous, to a specific slide, or changing mode.",
        safeByDefault: true,
      },
      {
        name: "deck.patch_markdown",
        description: "Preview or apply structured markdown patches to the active deck.",
        safeByDefault: false,
      },
      {
        name: "deck.approve_pending_patch",
        description: "Apply the currently staged deck patch after the user explicitly approves it.",
        safeByDefault: false,
      },
      {
        name: "deck.list_revisions",
        description: "Return the available named deck revisions and identify the current one.",
        safeByDefault: true,
      },
      {
        name: "deck.compare_revision",
        description: "Compare the current deck against a saved revision before restoring it.",
        safeByDefault: true,
      },
      {
        name: "deck.restore_revision",
        description: "Restore the deck to a named revision after the user explicitly asks to go back.",
        safeByDefault: false,
      },
      {
        name: "deck.undo_last_patch",
        description: "Undo the most recent approved deck patch when the user explicitly asks to revert it.",
        safeByDefault: false,
      },
    ],
    presenter: {
      currentSlideId: "slide-03",
      currentSlideIndex: 3,
      totalSlides: 4,
      canGoPrevious: true,
      canGoNext: true,
      lastCommand: "Architecture for live editing",
    },
    deckWorkflow: {
      revisionHistory: [],
      canUndo: false,
    },
    updatedAt: new Date().toISOString(),
  };
}

function normalizePresenterCommand(input: unknown): PresenterCommand {
  const payload = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
  const action = payload.action;
  const mode = payload.mode;
  const slideIndex =
    typeof payload.slideIndex === "number"
      ? payload.slideIndex
      : typeof payload.slideIndex === "string"
        ? Number(payload.slideIndex)
        : undefined;

  const normalizedAction: PresenterCommand["action"] =
    action === "next" || action === "previous" || action === "go_to_slide" || action === "set_mode"
      ? action
      : "next";

  const normalizedMode: StudioMode | undefined =
    mode === "compose" || mode === "edit" || mode === "present" ? mode : undefined;

  return {
    action: normalizedAction,
    slideIndex: Number.isFinite(slideIndex) ? slideIndex : undefined,
    mode: normalizedMode,
    reason: typeof payload.reason === "string" ? payload.reason : undefined,
    source: "voice",
  };
}

const snapshot = ref<StudioSnapshot>(createFallbackSnapshot());
const health = ref<ServerHealth | null>(null);
const loading = ref(true);
const serverIssue = ref("");
const voiceConnection = ref<ConnectionStatus>("offline");
const voiceDetail = ref("Realtime session not connected.");
const voiceTranscript = ref(snapshot.value.queuedIntents[0]?.transcript ?? "");
const deckPatchStatus = ref("Deck patch path is ready.");
const deckPatchPreview = ref("");
const eventLog = ref<string[]>(["Studio shell initialized."]);
const revisionCompare = ref<DeckCompareResponse | null>(null);
const revisionCompareStatus = ref("Compare a saved revision before restoring it.");
const realtimeClient = shallowRef<RealtimeBrowserClient | null>(null);
let pollHandle: number | undefined;
let unsubscribeRealtime: (() => void) | undefined;

const currentSlide = computed(
  () => snapshot.value.slides.find((slide) => slide.id === snapshot.value.currentSlideId) ?? snapshot.value.slides[0],
);
const pendingPatch = computed(() => snapshot.value.deckWorkflow.pendingPatch);
const lastAppliedPatch = computed(() => snapshot.value.deckWorkflow.lastAppliedPatch);
const revisionHistory = computed(() => snapshot.value.deckWorkflow.revisionHistory.slice(0, 8));
const currentRevision = computed(() => revisionHistory.value.find((revision) => revision.isCurrent));
const visibleRevisionHunks = computed(() => revisionCompare.value?.hunks.slice(0, 4) ?? []);
const leadIntent = computed(() => snapshot.value.queuedIntents[0]);
const totalConfidence = computed(() =>
  leadIntent.value ? `${Math.round(leadIntent.value.confidence * 100)}%` : "0%",
);
const connectionLabel = computed(() => {
  if (voiceConnection.value === "connected") return "Connected";
  if (voiceConnection.value === "connecting") return "Connecting";
  if (voiceConnection.value === "error") return "Error";
  return "Offline";
});
const connectionTone = computed(() => {
  if (voiceConnection.value === "connected") return "accent";
  if (voiceConnection.value === "connecting") return "dark";
  return "neutral";
});
const serverRealtimeLabel = computed(() =>
  health.value?.hasOpenAIKey
    ? `${health.value.realtimeMode} · key loaded`
    : `${health.value?.realtimeMode ?? snapshot.value.realtimeMode} · no key`,
);
const serverRealtimeDetail = computed(() =>
  health.value?.hasOpenAIKey
    ? "OPENAI_API_KEY is loaded on the local server. Voice sessions can request a live client secret."
    : "OPENAI_API_KEY is not loaded on the local server. Voice transport will stay in mock mode until you add it to .env.local.",
);
const suggestedTitle = computed(() => {
  const title = currentSlide.value?.title ?? "Untitled slide";
  return title.includes("voice-ready") ? title : `${title} (voice-ready)`;
});
const suggestedBullet = computed(() => `Voice cue for slide ${snapshot.value.presenter.currentSlideIndex}`);
const suggestedSectionHeading = computed(
  () => currentSlide.value?.sectionHeadings?.[0] ?? currentSlide.value?.title ?? "Live section",
);
const suggestedSectionBody = computed(() => {
  const leadBullet = currentSlide.value?.bullets?.[0] ?? "Keep the section grounded in the active story beat.";
  const supportBullet = currentSlide.value?.bullets?.[1] ?? "Tie the edit back to local-first voice control.";
  return [`- ${leadBullet}`, `- ${supportBullet}`, "- Close with one sharp presenter takeaway."].join("\n");
});
const suggestedNotes = computed(
  () => `Presenter notes for slide ${snapshot.value.presenter.currentSlideIndex}\n- Emphasize the voice-first workflow\n- Call out local-first safety gates`,
);
const stageBody = computed(() => {
  const note = currentSlide.value?.notes;
  const leadBullet = currentSlide.value?.bullets?.[0];

  if (note) {
    return `${note} The studio keeps presenter navigation server-authoritative and voice-triggered deck changes preview-first.`;
  }

  if (leadBullet) {
    return `${leadBullet} The studio keeps presenter navigation server-authoritative and voice-triggered deck changes preview-first.`;
  }

  return "The current Phase 1 build connects the studio shell to a local control-plane server, keeps presenter navigation server-authoritative, and reserves voice transport for the browser.";
});
const currentSlideHighlights = computed(() => {
  const bullets = currentSlide.value?.bullets?.filter(Boolean).slice(0, 3);

  if (bullets?.length) {
    return bullets;
  }

  return [
    `Current slide index: ${snapshot.value.presenter.currentSlideIndex} / ${snapshot.value.presenter.totalSlides}`,
    `Current mode: ${snapshot.value.mode}`,
    `Realtime transport mode: ${health.value?.realtimeMode ?? snapshot.value.realtimeMode}`,
  ];
});
const activePatchPreview = computed(() => deckPatchPreview.value || pendingPatch.value?.previewExcerpt || "");

const quickActions = [
  "Restyle this slide for a closing keynote",
  "Turn these bullets into a two-step story",
  "Pause autoplay and open presenter notes",
];

const moduleRail = [
  { name: "Slidev addon", purpose: "Deck overlays, in-slide helpers, presenter cues" },
  { name: "Realtime browser", purpose: "WebRTC audio, tool handling, and client events" },
  { name: "Realtime server", purpose: "Ephemeral sessions, tool manifests, safeguards" },
  { name: "Deck engine", purpose: "Structured deck ops before markdown writes" },
];

function addEvent(entry: string): void {
  eventLog.value = [entry, ...eventLog.value].slice(0, 6);
}

function clearRevisionCompare(message = "Compare a saved revision before restoring it."): void {
  revisionCompare.value = null;
  revisionCompareStatus.value = message;
}

async function refreshSnapshot(): Promise<void> {
  const previousRevisionId = snapshot.value.deckWorkflow.currentRevisionId;

  try {
    const [snapshotResponse, healthResponse] = await Promise.all([fetchStudioSnapshot(), fetchServerHealth()]);
    snapshot.value = snapshotResponse.snapshot;
    health.value = healthResponse;
    serverIssue.value = "";

    if (revisionCompare.value && previousRevisionId !== snapshotResponse.snapshot.deckWorkflow.currentRevisionId) {
      clearRevisionCompare("Deck revision changed. Compare again to inspect the latest current state.");
    }
  } catch (error) {
    serverIssue.value =
      error instanceof Error
        ? `Using the local fallback snapshot because the control-plane server is unavailable: ${error.message}`
        : "Using the local fallback snapshot because the control-plane server is unavailable.";
  } finally {
    loading.value = false;
  }
}

async function runPresenterCommand(command: PresenterCommand): Promise<void> {
  try {
    const response = await sendPresenterCommand(command);
    snapshot.value = response.snapshot;
    voiceTranscript.value = response.snapshot.queuedIntents[0]?.transcript ?? voiceTranscript.value;
    addEvent(`${response.applied.source ?? "ui"} -> ${response.snapshot.presenter.lastCommand ?? response.applied.action}`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to apply presenter command.";
    serverIssue.value = message;
    addEvent(`Presenter command failed: ${message}`);
  }
}

async function runDeckPatch(operations: DeckPatchOperation[], dryRun: boolean): Promise<void> {
  try {
    const response = await sendDeckPatch({
      operations,
      dryRun,
      source: "ui",
      reason: dryRun ? "Stage the deck patch from the studio shell for approval." : "Apply the deck patch from the studio shell.",
    });

    snapshot.value = response.snapshot;
    if (response.wrote) {
      clearRevisionCompare("Deck revision changed. Compare again to inspect the latest current state.");
    }

    deckPatchStatus.value = response.wrote
      ? `Updated ${response.deckPath}`
      : `Staged ${response.appliedOperations} operation(s) for approval on ${response.deckPath}`;
    deckPatchPreview.value = response.preview?.slice(0, 220) ?? response.snapshot.deckWorkflow.pendingPatch?.previewExcerpt ?? "";
    addEvent(response.wrote ? "Deck file updated." : "Deck patch staged for approval.");
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to apply deck patch.";
    deckPatchStatus.value = message;
    addEvent(`Deck patch failed: ${message}`);
  }
}

async function approveDeckPatch(): Promise<void> {
  try {
    const response = await approvePendingDeckPatch({
      patchId: pendingPatch.value?.id,
      reason: "Approve the staged deck patch from the studio shell.",
      source: "ui",
    });
    snapshot.value = response.snapshot;
    clearRevisionCompare("Staged patch approved. Compare another revision if you need to inspect the new current state.");
    deckPatchStatus.value = `Approved staged patch ${response.appliedPatchId}`;
    deckPatchPreview.value = "";
    addEvent(`Deck patch ${response.appliedPatchId} approved.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to approve the staged deck patch.";
    deckPatchStatus.value = message;
    addEvent(`Deck patch approval failed: ${message}`);
  }
}

async function undoDeckPatch(): Promise<void> {
  try {
    const response = await undoLastDeckPatch({
      reason: "Undo the last approved deck patch from the studio shell.",
      source: "ui",
    });
    snapshot.value = response.snapshot;
    clearRevisionCompare("Undo completed. Compare another revision if you need to inspect the new current state.");
    deckPatchStatus.value = `Restored patch ${response.restoredPatchId}`;
    deckPatchPreview.value = "";
    addEvent(`Deck patch ${response.restoredPatchId} undone.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to undo the last deck patch.";
    deckPatchStatus.value = message;
    addEvent(`Deck patch undo failed: ${message}`);
  }
}

async function restoreNamedRevision(revisionId: string): Promise<void> {
  try {
    const response = await restoreDeckRevision({
      revisionId,
      reason: `Restore ${revisionId} from the studio shell.`,
      source: "ui",
    });
    snapshot.value = response.snapshot;
    clearRevisionCompare("Revision restored. Compare another revision before the next restore.");
    deckPatchStatus.value = `Restored named revision ${response.restoredRevisionId}`;
    deckPatchPreview.value = "";
    addEvent(`Revision ${response.restoredRevisionId} restored.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to restore the selected revision.";
    deckPatchStatus.value = message;
    addEvent(`Revision restore failed: ${message}`);
  }
}

async function compareNamedRevision(revisionId: string): Promise<void> {
  try {
    const response = await compareDeckRevision({
      revisionId,
      contextLines: 2,
    });

    revisionCompare.value = response;
    revisionCompareStatus.value = response.isEmpty
      ? `${response.targetRevisionName} matches the current deck.`
      : `Comparing the current deck against ${response.targetRevisionName}. Added lines appear after restore; removed lines disappear.`;
    addEvent(`Compared ${response.targetRevisionId} against the current deck.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to compare the selected revision.";
    revisionCompareStatus.value = message;
    addEvent(`Revision compare failed: ${message}`);
  }
}

function handleRealtimeEvent(event: BrowserCommandEvent): void {
  if (event.type === "status_change") {
    voiceConnection.value = event.payload.status;
    voiceDetail.value = event.payload.detail ?? voiceDetail.value;
    addEvent(event.payload.detail ?? `Realtime status changed to ${event.payload.status}.`);
    return;
  }

  if (event.type === "transcript") {
    voiceTranscript.value = event.payload.text || voiceTranscript.value;
    if (event.payload.final) {
      addEvent(`Transcript finalized: ${event.payload.text}`);
    }
    return;
  }

  if (event.type === "tool_result") {
    addEvent(`Tool ${event.payload.name} returned.`);
    return;
  }

  if (event.type === "error") {
    voiceConnection.value = "error";
    voiceDetail.value = event.payload.message;
    addEvent(`Realtime error: ${event.payload.message}`);
    return;
  }

  addEvent(`Realtime event: ${event.payload.type}`);
}

async function connectVoice(): Promise<void> {
  if (realtimeClient.value) {
    return;
  }

  const client = new RealtimeBrowserClient({ apiBase });
  client.registerTool("presenter.get_state", async () => ({
    presenter: snapshot.value.presenter,
    mode: snapshot.value.mode,
    activeSlide: currentSlide.value,
    deckWorkflow: snapshot.value.deckWorkflow,
  }));
  client.registerTool("presenter.navigate", async (input) => {
    const command = normalizePresenterCommand(input);
    const response = await sendPresenterCommand(command);
    snapshot.value = response.snapshot;
    voiceTranscript.value = response.snapshot.queuedIntents[0]?.transcript ?? voiceTranscript.value;
    return {
      ok: true,
      presenter: response.snapshot.presenter,
      mode: response.snapshot.mode,
      currentSlideId: response.snapshot.currentSlideId,
    };
  });
  client.registerTool("deck.patch_markdown", async (input) => {
    const payload = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
    const operations = Array.isArray(payload.operations) ? (payload.operations as DeckPatchOperation[]) : [];
    const dryRun = payload.dryRun !== false;
    const reason = typeof payload.reason === "string" ? payload.reason : undefined;
    const response = await sendDeckPatch({
      operations,
      dryRun,
      reason,
      source: "voice",
    });

    snapshot.value = response.snapshot;
    if (response.wrote) {
      clearRevisionCompare("Deck revision changed. Compare again to inspect the latest current state.");
    }

    deckPatchStatus.value = response.wrote
      ? `Voice tool updated ${response.deckPath}`
      : `Voice tool staged ${response.appliedOperations} operation(s) for approval`;
    deckPatchPreview.value = response.preview?.slice(0, 220) ?? response.snapshot.deckWorkflow.pendingPatch?.previewExcerpt ?? "";

    return {
      ok: true,
      wrote: response.wrote,
      deckPath: response.deckPath,
      currentSlideId: response.snapshot.currentSlideId,
      pendingPatchId: response.pendingPatchId,
      pendingPatch: response.snapshot.deckWorkflow.pendingPatch,
    };
  });
  client.registerTool("deck.approve_pending_patch", async (input) => {
    const payload = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
    const response = await approvePendingDeckPatch({
      patchId: typeof payload.patchId === "string" ? payload.patchId : undefined,
      reason: typeof payload.reason === "string" ? payload.reason : undefined,
      source: "voice",
    });

    snapshot.value = response.snapshot;
    clearRevisionCompare("Staged patch approved. Compare another revision if you need to inspect the new current state.");
    deckPatchStatus.value = `Voice tool approved ${response.appliedPatchId}`;
    deckPatchPreview.value = "";

    return {
      ok: true,
      appliedPatchId: response.appliedPatchId,
      currentSlideId: response.snapshot.currentSlideId,
    };
  });
  client.registerTool("deck.list_revisions", async () => ({
    ok: true,
    currentRevisionId: snapshot.value.deckWorkflow.currentRevisionId,
    revisions: snapshot.value.deckWorkflow.revisionHistory.slice(0, 12),
  }));
  client.registerTool("deck.compare_revision", async (input) => {
    const payload = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
    const revisionId = typeof payload.revisionId === "string" ? payload.revisionId : "";
    const response = await compareDeckRevision({
      revisionId,
      contextLines: typeof payload.contextLines === "number" ? payload.contextLines : undefined,
    });

    revisionCompare.value = response;
    revisionCompareStatus.value = response.isEmpty
      ? `${response.targetRevisionName} matches the current deck.`
      : `Comparing the current deck against ${response.targetRevisionName}. Added lines appear after restore; removed lines disappear.`;

    return {
      ok: true,
      targetRevisionId: response.targetRevisionId,
      targetRevisionName: response.targetRevisionName,
      isEmpty: response.isEmpty,
      summary: response.summary,
      hunks: response.hunks.slice(0, 3),
    };
  });
  client.registerTool("deck.restore_revision", async (input) => {
    const payload = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
    const revisionId = typeof payload.revisionId === "string" ? payload.revisionId : "";
    const response = await restoreDeckRevision({
      revisionId,
      reason: typeof payload.reason === "string" ? payload.reason : undefined,
      source: "voice",
    });

    snapshot.value = response.snapshot;
    clearRevisionCompare("Revision restored. Compare another revision before the next restore.");
    deckPatchStatus.value = `Voice tool restored ${response.restoredRevisionId}`;
    deckPatchPreview.value = "";

    return {
      ok: true,
      restoredRevisionId: response.restoredRevisionId,
      currentSlideId: response.snapshot.currentSlideId,
    };
  });
  client.registerTool("deck.undo_last_patch", async (input) => {
    const payload = typeof input === "object" && input !== null ? (input as Record<string, unknown>) : {};
    const response = await undoLastDeckPatch({
      reason: typeof payload.reason === "string" ? payload.reason : undefined,
      source: "voice",
    });

    snapshot.value = response.snapshot;
    clearRevisionCompare("Undo completed. Compare another revision if you need to inspect the new current state.");
    deckPatchStatus.value = `Voice tool restored ${response.restoredPatchId}`;
    deckPatchPreview.value = "";

    return {
      ok: true,
      restoredPatchId: response.restoredPatchId,
      currentSlideId: response.snapshot.currentSlideId,
    };
  });

  unsubscribeRealtime = client.subscribe(handleRealtimeEvent);
  realtimeClient.value = client;

  try {
    const session = await client.start({
      model: health.value?.model,
      voice: health.value?.voice,
    });
    voiceDetail.value = `Connected to ${session.model} with voice ${session.voice}.`;
    addEvent(`Realtime session ready on ${session.model}.`);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Unable to connect realtime session.";
    voiceConnection.value = "error";
    voiceDetail.value = message;
    addEvent(`Connect failed: ${message}`);
    unsubscribeRealtime?.();
    unsubscribeRealtime = undefined;
    realtimeClient.value = null;
  }
}

async function disconnectVoice(): Promise<void> {
  await realtimeClient.value?.stop();
  unsubscribeRealtime?.();
  unsubscribeRealtime = undefined;
  realtimeClient.value = null;
}

function jumpToSlide(slideIndex: number): void {
  void runPresenterCommand({
    action: "go_to_slide",
    slideIndex,
    source: "ui",
  });
}

function setMode(mode: StudioMode): void {
  void runPresenterCommand({
    action: "set_mode",
    mode,
    source: "ui",
  });
}

onMounted(() => {
  window.localStorage.setItem("vibe-slides-api-base", apiBase);
  void refreshSnapshot();
  pollHandle = window.setInterval(() => {
    void refreshSnapshot();
  }, 5000);
});

onBeforeUnmount(() => {
  if (pollHandle) {
    window.clearInterval(pollHandle);
  }

  unsubscribeRealtime?.();
  void realtimeClient.value?.stop();
});
</script>

<template>
  <div class="studio-shell">
    <header class="topbar">
      <div class="brand-lockup">
        <div class="brand-mark">VS</div>
        <div>
          <p class="brand-kicker">Aaron Makelky system applied</p>
          <h1>vibe-slides studio</h1>
        </div>
      </div>

      <div class="topbar-signals">
        <SignalPill label="Mode" :value="snapshot.mode" tone="dark" />
        <SignalPill label="Voice" :value="connectionLabel" :tone="connectionTone" />
        <SignalPill label="Accent" :value="brandTokens.colors.electricTeal" />
      </div>
    </header>

    <div v-if="serverIssue" class="notice">
      <strong>Server fallback</strong>
      <span>{{ serverIssue }}</span>
    </div>

    <main class="workspace-grid">
      <aside class="rail rail-left">
        <SectionHeader
          eyebrow="Deck map"
          title="Narrative stays visible while voice operates."
          body="The left rail is driven by live presenter state from the local control plane."
        />

        <ol class="slide-list">
          <li
            v-for="slide in snapshot.slides"
            :key="slide.id"
            class="slide-list-item"
            :data-state="slide.state"
            :data-active="slide.id === snapshot.currentSlideId"
          >
            <button class="slide-hit" type="button" @click="jumpToSlide(slide.index)">
              <div class="slide-index">{{ slide.index }}</div>
              <div class="slide-meta">
                <strong>{{ slide.title }}</strong>
                <span>{{ slide.notes || slide.bullets?.[0] || "No notes yet." }}</span>
              </div>
            </button>
          </li>
        </ol>

        <div class="rail-block">
          <SectionHeader
            eyebrow="Prompt handles"
            title="Fast voice shortcuts"
            body="These are the command patterns the realtime layer is optimized to understand."
          />
          <ul class="quick-actions">
            <li v-for="action in quickActions" :key="action">{{ action }}</li>
          </ul>
        </div>
      </aside>

      <section class="canvas-column">
        <section class="stage-panel">
          <div class="stage-copy">
            <div class="copy-stack">
              <p class="stage-kicker">Live slide</p>
              <h2>{{ currentSlide.title }}</h2>
              <p>{{ stageBody }}</p>
            </div>

            <div class="command-ribbon">
              <span class="command-label">Current transcript</span>
              <p>{{ voiceTranscript || leadIntent?.transcript }}</p>
            </div>

            <div class="control-row">
              <button
                class="control-button"
                type="button"
                :disabled="!snapshot.presenter.canGoPrevious"
                @click="runPresenterCommand({ action: 'previous', source: 'ui' })"
              >
                Previous
              </button>
              <button
                class="control-button primary"
                type="button"
                :disabled="!snapshot.presenter.canGoNext"
                @click="runPresenterCommand({ action: 'next', source: 'ui' })"
              >
                Next
              </button>
              <button class="control-button" type="button" @click="setMode('compose')">Compose</button>
              <button class="control-button" type="button" @click="setMode('edit')">Edit</button>
              <button class="control-button" type="button" @click="setMode('present')">Present</button>
              <button
                class="control-button"
                type="button"
                @click="runDeckPatch([{ type: 'replace_slide_title', slideIndex: snapshot.presenter.currentSlideIndex, title: suggestedTitle }], true)"
              >
                Stage title patch
              </button>
              <button
                class="control-button"
                type="button"
                @click="runDeckPatch([{ type: 'append_bullet', slideIndex: snapshot.presenter.currentSlideIndex, text: suggestedBullet }], true)"
              >
                Stage bullet patch
              </button>
              <button
                class="control-button"
                type="button"
                @click="runDeckPatch([{ type: 'replace_section_body', slideIndex: snapshot.presenter.currentSlideIndex, heading: suggestedSectionHeading, content: suggestedSectionBody }], true)"
              >
                Stage section patch
              </button>
              <button
                class="control-button"
                type="button"
                @click="runDeckPatch([{ type: 'replace_notes', slideIndex: snapshot.presenter.currentSlideIndex, notes: suggestedNotes }], true)"
              >
                Stage notes patch
              </button>
              <button
                class="control-button primary"
                type="button"
                :disabled="!pendingPatch"
                @click="approveDeckPatch"
              >
                Approve staged patch
              </button>
              <button
                class="control-button"
                type="button"
                :disabled="!snapshot.deckWorkflow.canUndo"
                @click="undoDeckPatch"
              >
                Undo last patch
              </button>
            </div>

            <div class="patch-status">
              <span class="command-label">Deck patch status</span>
              <p>{{ deckPatchStatus }}</p>
              <p v-if="pendingPatch" class="patch-summary">
                Pending: {{ pendingPatch.summary }}
              </p>
              <p v-else class="patch-summary">
                Pending: none
              </p>
              <p v-if="lastAppliedPatch" class="patch-summary">
                Undo ready: {{ lastAppliedPatch.summary }}
              </p>
              <p v-if="currentRevision" class="patch-summary">
                Current revision: {{ currentRevision.name }}
              </p>
              <code v-if="activePatchPreview">{{ activePatchPreview }}</code>
            </div>
          </div>

          <div class="stage-frame">
            <div class="orbit orbit-a"></div>
            <div class="orbit orbit-b"></div>

            <div class="slide-surface">
              <span class="slide-surface-kicker">{{ snapshot.deckTitle }}</span>
              <h3>{{ currentSlide.title }}</h3>
              <ul>
                <li v-for="item in currentSlideHighlights" :key="item">{{ item }}</li>
              </ul>
              <p v-if="currentSlide.notes" class="slide-note">{{ currentSlide.notes }}</p>
              <div class="accent-bar"></div>
            </div>
          </div>
        </section>

        <section class="band">
          <div class="band-copy">
            <span>Server</span>
            <strong>{{ health?.realtimeMode ?? snapshot.realtimeMode }}</strong>
          </div>
          <div class="band-copy">
            <span>Intent confidence</span>
            <strong>{{ totalConfidence }}</strong>
          </div>
          <div class="band-copy">
            <span>API base</span>
            <strong class="mono">{{ apiBase }}</strong>
          </div>
          <div class="band-copy">
            <span>Deck path</span>
            <strong class="mono">{{ snapshot.deckPath }}</strong>
          </div>
        </section>

        <section class="lower-grid">
          <article class="panel">
            <SectionHeader
              eyebrow="Command queue"
              title="Model output becomes typed intent before action."
              body="Presenter commands move through the local server so voice never mutates live state directly from the browser."
            />
            <ul class="intent-list">
              <li v-for="intent in snapshot.queuedIntents" :key="intent.id">
                <div>
                  <strong>{{ intent.label }}</strong>
                  <span>{{ intent.transcript }}</span>
                </div>
                <SignalPill label="Conf." :value="`${Math.round(intent.confidence * 100)}%`" />
              </li>
            </ul>
          </article>

          <article class="panel">
            <SectionHeader
              eyebrow="Realtime flow"
              title="One control plane, one event trail."
              body="The browser client logs transport state and tool executions while the server now derives slides from a real Slidev file."
            />
            <ul class="event-list">
              <li v-for="entry in eventLog" :key="entry">{{ entry }}</li>
            </ul>

            <div class="module-divider"></div>

            <ul class="module-list">
              <li v-for="module in moduleRail" :key="module.name">
                <strong>{{ module.name }}</strong>
                <span>{{ module.purpose }}</span>
              </li>
            </ul>
          </article>
        </section>
      </section>

      <aside class="rail rail-right">
        <SectionHeader
          eyebrow="Realtime session"
          title="Local server first, browser transport second."
          body="The right rail exposes current health, transport posture, and the tools the model may safely call."
        />

        <div class="health-block">
          <div>
            <p class="voice-label">Control plane</p>
            <strong>{{ health ? `http://${health.host}:${health.port}` : "offline" }}</strong>
            <span class="voice-body">
              {{ loading ? "Loading server health." : voiceDetail }}
            </span>
            <div class="health-summary">
              <SignalPill label="Realtime" :value="serverRealtimeLabel" :tone="health?.hasOpenAIKey ? 'accent' : 'neutral'" />
            </div>
            <span class="voice-body">
              {{ loading ? "Checking local realtime capability." : serverRealtimeDetail }}
            </span>
          </div>
          <div class="health-actions">
            <button
              v-if="!realtimeClient"
              class="control-button primary full"
              type="button"
              @click="connectVoice"
            >
              Connect voice
            </button>
            <button
              v-else
              class="control-button full"
              type="button"
              @click="disconnectVoice"
            >
              Disconnect voice
            </button>
          </div>
        </div>

        <div class="meter-stack">
          <MeterStrip
            v-for="meter in snapshot.meters"
            :key="meter.label"
            :label="meter.label"
            :value="meter.value"
          />
        </div>

        <div class="voice-core">
          <div class="voice-orb">
            <span></span>
          </div>
          <div>
            <p class="voice-label">Tool path</p>
            <strong>{{ snapshot.presenter.lastCommand || "Ready for the next command" }}</strong>
            <span class="voice-body">
              Presenter navigation is round-tripped through the local server before any tool output is returned to the model.
            </span>
          </div>
        </div>

        <div class="tool-list">
          <div v-for="tool in snapshot.tools" :key="tool.name" class="tool-list-item">
            <div>
              <strong>{{ tool.name }}</strong>
              <span>{{ tool.description }}</span>
            </div>
            <SignalPill
              label="Policy"
              :value="tool.safeByDefault ? 'safe' : 'gated'"
              :tone="tool.safeByDefault ? 'accent' : 'neutral'"
            />
          </div>
        </div>

        <div class="history-block">
          <SectionHeader
            eyebrow="Revision history"
            title="Persistent named deck states."
            body="Each approved write becomes a revision, and you can compare before restore instead of rolling back blind."
          />
          <ul class="revision-list">
            <li v-for="revision in revisionHistory" :key="revision.id">
              <div>
                <strong>{{ revision.name }}</strong>
                <span>{{ revision.summary }}</span>
                <small>{{ revision.id }} · {{ revision.kind }}</small>
              </div>
              <div class="revision-actions">
                <SignalPill
                  label="State"
                  :value="revision.isCurrent ? 'current' : 'saved'"
                  :tone="revision.isCurrent ? 'accent' : 'neutral'"
                />
                <button
                  class="control-button"
                  type="button"
                  :disabled="revision.isCurrent"
                  @click="compareNamedRevision(revision.id)"
                >
                  Compare
                </button>
                <button
                  class="control-button"
                  type="button"
                  :disabled="revision.isCurrent"
                  @click="restoreNamedRevision(revision.id)"
                >
                  Restore
                </button>
              </div>
            </li>
          </ul>

          <div class="diff-block">
            <SectionHeader
              eyebrow="Revision diff"
              title="Inspect restore impact before applying it."
              body="Added lines will appear after restore. Removed lines will disappear from the current deck."
            />
            <p class="diff-status">{{ revisionCompareStatus }}</p>

            <div v-if="revisionCompare" class="diff-summary">
              <SignalPill label="Target" :value="revisionCompare.targetRevisionName" tone="dark" />
              <SignalPill label="+ lines" :value="String(revisionCompare.summary.addedLines)" tone="accent" />
              <SignalPill label="- lines" :value="String(revisionCompare.summary.removedLines)" />
              <SignalPill label="Blocks" :value="String(revisionCompare.summary.changedBlocks)" tone="neutral" />
            </div>

            <div v-if="revisionCompare && !revisionCompare.isEmpty" class="diff-hunks">
              <article v-for="hunk in visibleRevisionHunks" :key="hunk.id" class="diff-hunk">
                <p class="diff-hunk-label">
                  Current {{ hunk.startCurrentLine || "0" }} · Target {{ hunk.startTargetLine || "0" }}
                </p>
                <pre class="diff-code"><code><span
                  v-for="(line, lineIndex) in hunk.lines"
                  :key="`${hunk.id}-${lineIndex}`"
                  class="diff-line"
                  :data-kind="line.kind"
                ><span class="diff-line-no">{{ line.currentLineNumber ?? "·" }}</span><span class="diff-line-no">{{ line.targetLineNumber ?? "·" }}</span><span class="diff-line-marker">{{ line.kind === 'added' ? '+' : line.kind === 'removed' ? '-' : ' ' }}</span><span class="diff-line-text">{{ line.text || " " }}</span></span></code></pre>
              </article>
            </div>
          </div>
        </div>
      </aside>
    </main>
  </div>
</template>

<style scoped>
.studio-shell {
  min-height: 100vh;
  padding: 1.25rem;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1.5rem;
  padding: 1rem 1.1rem 1.4rem;
}

.brand-lockup {
  display: flex;
  align-items: center;
  gap: 1rem;
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 3.3rem;
  height: 3.3rem;
  border-radius: 1rem;
  background: var(--vs-color-navy);
  color: var(--vs-color-text-inverse);
  font-family: var(--vs-font-display);
  font-size: 1.1rem;
  letter-spacing: 0.12em;
  box-shadow: var(--vs-shadow-soft);
}

.brand-kicker {
  margin: 0 0 0.25rem;
  color: var(--vs-color-accent);
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
}

.brand-lockup h1 {
  margin: 0;
  font-family: var(--vs-font-display);
  font-size: clamp(1.8rem, 3vw, 2.9rem);
  line-height: 0.95;
  letter-spacing: -0.05em;
  color: var(--vs-color-navy);
}

.topbar-signals {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 0.65rem;
}

.notice {
  display: flex;
  align-items: flex-start;
  gap: 0.8rem;
  margin: 0 1.1rem 1rem;
  padding: 0.95rem 1rem;
  border: 1px solid rgba(45, 212, 191, 0.28);
  border-radius: var(--vs-radius-lg);
  background: rgba(255, 255, 255, 0.82);
  color: var(--vs-color-navy);
}

.notice strong {
  font-family: var(--vs-font-display);
}

.notice span {
  color: var(--vs-color-text-muted);
  line-height: 1.55;
}

.workspace-grid {
  display: grid;
  grid-template-columns: 280px minmax(0, 1fr) 320px;
  gap: 1rem;
}

.rail,
.panel,
.stage-panel,
.band {
  position: relative;
  overflow: hidden;
  border: 1px solid var(--vs-color-border);
  border-radius: var(--vs-radius-xl);
  background: var(--vs-color-surface);
  backdrop-filter: blur(24px);
  box-shadow: var(--vs-shadow-soft);
}

.rail {
  display: grid;
  align-content: start;
  gap: 1.5rem;
  padding: 1.4rem;
}

.canvas-column {
  display: grid;
  gap: 1rem;
}

.stage-panel {
  display: grid;
  grid-template-columns: minmax(0, 0.95fr) minmax(320px, 0.9fr);
  gap: 1rem;
  min-height: 32rem;
  padding: 1.4rem;
}

.stage-copy {
  display: grid;
  align-content: space-between;
  gap: 1.25rem;
}

.copy-stack {
  display: grid;
  gap: 1rem;
}

.stage-kicker,
.slide-surface-kicker,
.voice-label,
.command-label,
.band-copy span {
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0.16em;
  text-transform: uppercase;
  color: var(--vs-color-accent);
}

.stage-copy h2 {
  margin: 0;
  max-width: 10ch;
  font-family: var(--vs-font-display);
  font-size: clamp(2.2rem, 4.2vw, 4.4rem);
  line-height: 0.92;
  letter-spacing: -0.07em;
  color: var(--vs-color-navy);
}

.stage-copy p,
.voice-body,
.slide-meta span,
.intent-list span,
.module-list span,
.tool-list-item span,
.event-list li,
.quick-actions li {
  color: var(--vs-color-text-muted);
  line-height: 1.6;
}

.command-ribbon {
  display: grid;
  gap: 0.7rem;
  padding: 1rem 1.05rem;
  border-radius: var(--vs-radius-lg);
  background: rgba(255, 255, 255, 0.68);
  border: 1px solid rgba(45, 212, 191, 0.26);
}

.command-ribbon p {
  margin: 0;
  color: var(--vs-color-navy);
}

.patch-status {
  display: grid;
  gap: 0.55rem;
  padding: 1rem 1.05rem;
  border-radius: var(--vs-radius-lg);
  background: rgba(255, 255, 255, 0.62);
  border: 1px solid rgba(0, 9, 87, 0.08);
}

.patch-status p,
.patch-status code {
  margin: 0;
}

.patch-status p {
  color: var(--vs-color-navy);
}

.patch-status .patch-summary {
  color: var(--vs-color-text-muted);
}

.patch-status code {
  display: block;
  max-height: 5.8rem;
  overflow: hidden;
  padding: 0.7rem 0.8rem;
  border-radius: 1rem;
  background: rgba(0, 9, 87, 0.06);
  color: var(--vs-color-text-muted);
  font-size: 0.75rem;
  line-height: 1.45;
  white-space: pre-wrap;
}

.control-row {
  display: flex;
  flex-wrap: wrap;
  gap: 0.65rem;
}

.control-button {
  appearance: none;
  border: 1px solid rgba(0, 9, 87, 0.16);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.78);
  color: var(--vs-color-navy);
  cursor: pointer;
  padding: 0.72rem 1rem;
  font-weight: 600;
  transition: background 160ms ease, color 160ms ease, transform 160ms ease;
}

.control-button:hover:not(:disabled) {
  transform: translateY(-1px);
  background: rgba(45, 212, 191, 0.14);
}

.control-button:disabled {
  cursor: not-allowed;
  opacity: 0.46;
}

.control-button.primary {
  border-color: transparent;
  background: var(--vs-color-accent);
  color: var(--vs-color-navy);
}

.control-button.full {
  width: 100%;
}

.stage-frame {
  position: relative;
  display: grid;
  place-items: center;
  overflow: hidden;
  border-radius: calc(var(--vs-radius-xl) - 0.3rem);
  background:
    radial-gradient(circle at 20% 18%, rgba(45, 212, 191, 0.25), transparent 28%),
    linear-gradient(180deg, rgba(0, 9, 87, 0.96), rgba(52, 76, 183, 0.96));
  box-shadow: var(--vs-shadow-frame);
}

.orbit {
  position: absolute;
  border: 2px solid rgba(45, 212, 191, 0.18);
  border-radius: 999px;
  animation: drift 13s ease-in-out infinite;
}

.orbit-a {
  width: 26rem;
  height: 26rem;
  top: -5rem;
  right: -7rem;
}

.orbit-b {
  width: 18rem;
  height: 18rem;
  bottom: -4rem;
  left: -4rem;
  border-color: rgba(255, 255, 255, 0.12);
  animation-duration: 18s;
}

.slide-surface {
  position: relative;
  z-index: 1;
  width: min(92%, 35rem);
  padding: 2rem;
  border-radius: 1.75rem;
  background: rgba(248, 250, 252, 0.96);
  color: var(--vs-color-navy);
}

.slide-surface h3 {
  margin: 0.35rem 0 1rem;
  font-family: var(--vs-font-display);
  font-size: clamp(1.7rem, 3vw, 2.8rem);
  line-height: 0.95;
  letter-spacing: -0.06em;
}

.slide-surface ul {
  display: grid;
  gap: 0.8rem;
  margin: 0;
  padding-left: 1.2rem;
  color: rgba(0, 9, 87, 0.78);
}

.slide-note {
  margin: 1rem 0 0;
  color: rgba(0, 9, 87, 0.72);
  line-height: 1.5;
}

.accent-bar {
  width: 5.25rem;
  height: 0.4rem;
  margin-top: 1.5rem;
  border-radius: 999px;
  background: var(--vs-color-accent);
}

.band {
  display: grid;
  grid-template-columns: repeat(4, minmax(0, 1fr));
  gap: 1rem;
  padding: 1rem 1.2rem;
}

.band-copy {
  display: grid;
  gap: 0.25rem;
}

.band-copy strong {
  font-family: var(--vs-font-display);
  font-size: 1.2rem;
  color: var(--vs-color-navy);
}

.band-copy strong.mono {
  font-family: var(--vs-font-body);
  font-size: 0.94rem;
  overflow-wrap: anywhere;
}

.lower-grid {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 1rem;
}

.panel {
  display: grid;
  align-content: start;
  gap: 1.25rem;
  padding: 1.35rem;
}

.slide-list,
.quick-actions,
.intent-list,
.module-list,
.event-list,
.revision-list {
  list-style: none;
  margin: 0;
  padding: 0;
}

.slide-list {
  display: grid;
  gap: 0.55rem;
}

.slide-list-item {
  opacity: 0.72;
  transform: translateY(8px);
  animation: rise 0.6s ease forwards;
}

.slide-list-item[data-active="true"] {
  opacity: 1;
}

.slide-hit {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  align-items: flex-start;
  width: 100%;
  gap: 0.9rem;
  padding: 0.9rem 0;
  border: 0;
  border-top: 1px solid rgba(0, 9, 87, 0.08);
  background: transparent;
  text-align: left;
  cursor: pointer;
}

.slide-list-item:first-child .slide-hit {
  border-top: 0;
}

.slide-list-item[data-state="live"] .slide-index {
  background: var(--vs-color-accent);
  color: var(--vs-color-navy);
}

.slide-index {
  display: grid;
  place-items: center;
  width: 2rem;
  height: 2rem;
  border-radius: 999px;
  background: rgba(0, 9, 87, 0.08);
  color: var(--vs-color-navy);
  font-weight: 700;
}

.slide-meta {
  display: grid;
  gap: 0.25rem;
}

.slide-meta strong,
.intent-list strong,
.module-list strong,
.tool-list-item strong,
.event-list strong {
  color: var(--vs-color-navy);
}

.rail-block {
  display: grid;
  gap: 1rem;
}

.quick-actions {
  display: grid;
  gap: 0.85rem;
}

.quick-actions li {
  padding: 0.9rem 0 0;
  border-top: 1px solid rgba(0, 9, 87, 0.08);
}

.intent-list,
.module-list,
.tool-list,
.event-list,
.revision-list {
  display: grid;
  gap: 0.9rem;
}

.intent-list li,
.module-list li,
.tool-list-item,
.revision-list li {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 1rem;
  padding-top: 0.9rem;
  border-top: 1px solid rgba(0, 9, 87, 0.08);
}

.intent-list li:first-child,
.module-list li:first-child,
.tool-list-item:first-child,
.event-list li:first-child,
.revision-list li:first-child {
  border-top: 0;
  padding-top: 0;
}

.intent-list li > div,
.module-list li,
.tool-list-item > div,
.revision-list li > div {
  display: grid;
  gap: 0.28rem;
}

.event-list li {
  padding-top: 0.9rem;
  border-top: 1px solid rgba(0, 9, 87, 0.08);
}

.module-divider {
  height: 1px;
  background: rgba(0, 9, 87, 0.08);
}

.health-block {
  display: grid;
  gap: 1rem;
}

.health-actions {
  display: flex;
  gap: 0.75rem;
}

.health-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
  margin: 0.75rem 0;
}

.history-block {
  display: grid;
  gap: 1rem;
}

.diff-block {
  display: grid;
  gap: 0.9rem;
  padding-top: 0.4rem;
  border-top: 1px solid rgba(0, 9, 87, 0.08);
}

.diff-status {
  margin: 0;
  color: var(--vs-color-text-muted);
  line-height: 1.55;
}

.diff-summary {
  display: flex;
  flex-wrap: wrap;
  gap: 0.55rem;
}

.diff-hunks {
  display: grid;
  gap: 0.75rem;
}

.diff-hunk {
  display: grid;
  gap: 0.45rem;
}

.diff-hunk-label {
  margin: 0;
  color: var(--vs-color-navy);
  font-size: 0.8rem;
  font-weight: 700;
}

.diff-code {
  margin: 0;
  overflow: auto;
  padding: 0.7rem 0.8rem;
  border-radius: 1rem;
  background: rgba(0, 9, 87, 0.05);
}

.diff-line {
  display: grid;
  grid-template-columns: 2.5rem 2.5rem 1rem minmax(0, 1fr);
  gap: 0.55rem;
  padding: 0.15rem 0.25rem;
  border-radius: 0.55rem;
  color: var(--vs-color-navy);
  font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, "Liberation Mono", monospace;
  font-size: 0.75rem;
  line-height: 1.5;
  white-space: pre;
}

.diff-line[data-kind="added"] {
  background: rgba(45, 212, 191, 0.14);
}

.diff-line[data-kind="removed"] {
  background: rgba(87, 123, 193, 0.12);
}

.diff-line-no,
.diff-line-marker {
  color: var(--vs-color-text-muted);
}

.diff-line-text {
  overflow-wrap: anywhere;
}

.revision-actions {
  display: grid;
  justify-items: end;
  gap: 0.55rem;
}

.revision-list small {
  color: var(--vs-color-text-muted);
}

.meter-stack {
  display: grid;
  gap: 1rem;
}

.voice-core {
  display: grid;
  grid-template-columns: auto minmax(0, 1fr);
  gap: 1rem;
  align-items: center;
  padding: 1rem 0;
  border-top: 1px solid rgba(0, 9, 87, 0.08);
  border-bottom: 1px solid rgba(0, 9, 87, 0.08);
}

.voice-core strong {
  display: block;
  margin-bottom: 0.35rem;
  color: var(--vs-color-navy);
}

.voice-orb {
  position: relative;
  display: grid;
  place-items: center;
  width: 4.75rem;
  height: 4.75rem;
  border-radius: 999px;
  background: rgba(45, 212, 191, 0.12);
}

.voice-orb::before,
.voice-orb::after,
.voice-orb span {
  content: "";
  position: absolute;
  inset: 0;
  border-radius: inherit;
}

.voice-orb::before {
  background: radial-gradient(circle, rgba(45, 212, 191, 0.8), rgba(45, 212, 191, 0.15));
  inset: 1rem;
}

.voice-orb::after {
  border: 1px solid rgba(45, 212, 191, 0.36);
  animation: pulse 1.8s ease-out infinite;
}

.voice-orb span {
  border: 1px solid rgba(45, 212, 191, 0.22);
  animation: pulse 1.8s ease-out infinite 0.35s;
}

@keyframes pulse {
  0% {
    transform: scale(0.72);
    opacity: 0.8;
  }

  100% {
    transform: scale(1.2);
    opacity: 0;
  }
}

@keyframes drift {
  0%,
  100% {
    transform: translate3d(0, 0, 0);
  }

  50% {
    transform: translate3d(0.6rem, -1rem, 0);
  }
}

@keyframes rise {
  to {
    opacity: 1;
    transform: translateY(0);
  }
}

@media (max-width: 1180px) {
  .workspace-grid {
    grid-template-columns: 1fr;
  }

  .stage-panel,
  .lower-grid,
  .band {
    grid-template-columns: 1fr;
  }
}

@media (max-width: 720px) {
  .studio-shell {
    padding: 0.8rem;
  }

  .topbar {
    flex-direction: column;
    align-items: stretch;
  }

  .stage-panel {
    padding: 1rem;
    min-height: unset;
  }

  .slide-surface {
    padding: 1.3rem;
  }

  .intent-list li,
  .tool-list-item,
  .module-list li,
  .revision-list li {
    flex-direction: column;
  }
}
</style>
