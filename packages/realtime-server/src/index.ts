import { resolve } from "node:path";
import { applyDeckOperations, getSlidesFromDeck, parseSlidevDeck } from "@vibe-slides/deck-engine";
import type {
  AppliedDeckPatch,
  CommandIntent,
  CommandSource,
  DeckPatchOperation,
  DeckWorkflowState,
  PendingDeckPatch,
  PresenterCommand,
  PresenterState,
  RealtimeSessionRequest,
  RealtimeSessionResponse,
  SessionToolDefinition,
  SlideSummary,
  StudioMode,
  StudioSnapshot,
} from "@vibe-slides/sdk";

export interface OpenAIFunctionTool {
  type: "function";
  name: string;
  description: string;
  parameters: {
    type: "object";
    properties: Record<string, unknown>;
    required?: string[];
  };
}

export const DEFAULT_DECK_PATH = resolve(
  process.cwd(),
  process.env.VIBE_SLIDES_DECK_PATH ?? "examples/basic-deck/slides.md",
);

export function buildFallbackDeckSource(): string {
  return `---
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

### Live cue

The deck can expose realtime presenter signals through the addon surface.

<!--
- Explain that the deck surface can now issue presenter commands.
- Point out that server state and presenter route stay aligned.
-->
`;
}

function buildInitialIntents(): CommandIntent[] {
  return [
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
    {
      id: "intent-03",
      label: "Shift accent density for export theme",
      scope: "theme",
      confidence: 0.65,
      transcript: "Reduce teal accents on export slides and keep the live UI richer.",
    },
  ];
}

function buildEmptyDeckWorkflow(previousWorkflow?: DeckWorkflowState): DeckWorkflowState {
  return {
    pendingPatch: previousWorkflow?.pendingPatch,
    lastAppliedPatch: previousWorkflow?.lastAppliedPatch,
    currentRevisionId: previousWorkflow?.currentRevisionId,
    revisionHistory: previousWorkflow?.revisionHistory ?? [],
    canUndo: previousWorkflow?.canUndo ?? false,
  };
}

function getPatchLabel(operations: DeckPatchOperation[], wrote: boolean): string {
  const leadOperation = operations[0];

  if (operations.length > 1) {
    return `${wrote ? "Apply" : "Preview"} ${operations.length} deck patches`;
  }

  if (!leadOperation) {
    return wrote ? "Apply deck patch" : "Preview deck patch";
  }

  if (leadOperation.type === "replace_slide_title") {
    return `${wrote ? "Rename" : "Preview rename for"} slide ${leadOperation.slideIndex}`;
  }

  if (leadOperation.type === "replace_text") {
    return `${wrote ? "Patch" : "Preview patch for"} slide ${leadOperation.slideIndex}`;
  }

  if (leadOperation.type === "replace_bullet_text") {
    return `${wrote ? "Rewrite bullet on" : "Preview bullet rewrite for"} slide ${leadOperation.slideIndex}`;
  }

  if (leadOperation.type === "append_bullet") {
    return `${wrote ? "Append bullet to" : "Preview bullet append for"} slide ${leadOperation.slideIndex}`;
  }

  if (leadOperation.type === "replace_section_body") {
    return `${wrote ? "Rewrite section on" : "Preview section rewrite for"} slide ${leadOperation.slideIndex}`;
  }

  if (leadOperation.type === "replace_notes" || leadOperation.type === "append_notes") {
    return `${wrote ? "Update notes on" : "Preview notes update for"} slide ${leadOperation.slideIndex}`;
  }

  return `${wrote ? "Append" : "Preview append for"} new slide`;
}

function getPatchTranscript(operations: DeckPatchOperation[]): string {
  return operations
    .map((operation) => {
      if (operation.type === "replace_slide_title") {
        return `Set slide ${operation.slideIndex} title to "${operation.title}".`;
      }

      if (operation.type === "replace_text") {
        return `Replace "${operation.target}" with "${operation.next}" on slide ${operation.slideIndex}.`;
      }

      if (operation.type === "replace_bullet_text") {
        return `Replace bullet "${operation.target}" with "${operation.next}" on slide ${operation.slideIndex}.`;
      }

      if (operation.type === "append_bullet") {
        return `Append bullet "${operation.text}" on slide ${operation.slideIndex}.`;
      }

      if (operation.type === "replace_section_body") {
        return `Replace the "${operation.heading}" section body on slide ${operation.slideIndex}.`;
      }

      if (operation.type === "replace_notes") {
        return `Replace presenter notes on slide ${operation.slideIndex}.`;
      }

      if (operation.type === "append_notes") {
        return `Append presenter notes on slide ${operation.slideIndex}.`;
      }

      return "Append a new slide to the deck.";
    })
    .join(" ");
}

export function summarizeDeckPatchOperations(operations: DeckPatchOperation[], wrote: boolean): {
  summary: string;
  transcript: string;
} {
  return {
    summary: getPatchLabel(operations, wrote),
    transcript: getPatchTranscript(operations),
  };
}

export function createPendingDeckPatchSummary(options: {
  id: string;
  operations: DeckPatchOperation[];
  preview: string;
  source?: CommandSource;
  reason?: string;
  createdAt?: string;
}): PendingDeckPatch {
  const createdAt = options.createdAt ?? new Date().toISOString();
  const details = summarizeDeckPatchOperations(options.operations, false);

  return {
    id: options.id,
    operations: options.operations,
    appliedOperations: options.operations.length,
    source: options.source,
    reason: options.reason,
    summary: details.summary,
    previewExcerpt: options.preview.slice(0, 220),
    createdAt,
  };
}

export function createAppliedDeckPatchSummary(options: {
  id: string;
  operations: DeckPatchOperation[];
  source?: CommandSource;
  reason?: string;
  appliedAt?: string;
}): AppliedDeckPatch {
  const appliedAt = options.appliedAt ?? new Date().toISOString();
  const details = summarizeDeckPatchOperations(options.operations, true);

  return {
    id: options.id,
    operations: options.operations,
    appliedOperations: options.operations.length,
    source: options.source,
    reason: options.reason,
    summary: details.summary,
    appliedAt,
  };
}

export function getRealtimeToolManifest(): SessionToolDefinition[] {
  return [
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
      description: "Preview or apply a structured markdown patch to the active deck. Default to dryRun unless the user clearly asked to write the change now.",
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
      description: "Compare the current deck against a saved revision before deciding whether to restore it.",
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
  ];
}

export function getRealtimeFunctionTools(): OpenAIFunctionTool[] {
  return [
    {
      type: "function",
      name: "presenter.get_state",
      description: "Read the current presenter mode, active slide, and navigation boundaries before acting.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
    {
      type: "function",
      name: "presenter.navigate",
      description: "Safely change presenter state. Use next or previous for adjacent moves. Use go_to_slide only with an explicit target. Use set_mode for compose, edit, or present.",
      parameters: {
        type: "object",
        properties: {
          action: {
            type: "string",
            enum: ["next", "previous", "go_to_slide", "set_mode"],
            description: "The presenter action to execute.",
          },
          slideIndex: {
            type: "number",
            description: "1-based slide index for go_to_slide.",
          },
          mode: {
            type: "string",
            enum: ["compose", "edit", "present"],
            description: "Studio mode when using set_mode.",
          },
          reason: {
            type: "string",
            description: "Short rationale for the navigation action.",
          },
        },
        required: ["action"],
      },
    },
    {
      type: "function",
      name: "deck.patch_markdown",
      description: "Preview or apply structured deck edits. Prefer dryRun true unless the user explicitly requested the change be written immediately.",
      parameters: {
        type: "object",
        properties: {
          dryRun: {
            type: "boolean",
            description: "When true, preview the patch without writing the deck file.",
          },
          reason: {
            type: "string",
            description: "Short description of why this deck edit is being requested.",
          },
          operations: {
            type: "array",
            description: "Ordered list of patch operations to apply to the Slidev deck.",
            items: {
              type: "object",
              properties: {
                type: {
                  type: "string",
                  enum: ["replace_slide_title", "replace_text", "replace_bullet_text", "append_bullet", "replace_section_body", "replace_notes", "append_notes", "append_slide"],
                },
                slideIndex: {
                  type: "number",
                  description: "1-based slide index for slide-scoped operations.",
                },
                title: {
                  type: "string",
                  description: "New slide title when replacing a title.",
                },
                target: {
                  type: "string",
                  description: "Existing text to replace when using replace_text.",
                },
                next: {
                  type: "string",
                  description: "Replacement text when using replace_text.",
                },
                markdown: {
                  type: "string",
                  description: "Markdown for a new slide when using append_slide.",
                },
                text: {
                  type: "string",
                  description: "Bullet text when appending a bullet item.",
                },
                heading: {
                  type: "string",
                  description: "Heading text for section replacement operations.",
                },
                content: {
                  type: "string",
                  description: "Replacement markdown body for a section.",
                },
                notes: {
                  type: "string",
                  description: "Presenter notes content using Slidev's trailing HTML comment format.",
                },
              },
              required: ["type"],
            },
          },
        },
        required: ["operations"],
      },
    },
    {
      type: "function",
      name: "deck.approve_pending_patch",
      description: "Apply the currently staged deck patch after the user explicitly confirms the preview.",
      parameters: {
        type: "object",
        properties: {
          patchId: {
            type: "string",
            description: "Optional pending patch id to approve. Omit to approve the current staged patch.",
          },
          reason: {
            type: "string",
            description: "Short description of the user's approval.",
          },
        },
      },
    },
    {
      type: "function",
      name: "deck.list_revisions",
      description: "List the available deck revisions, including the current revision id and recent named revisions.",
      parameters: {
        type: "object",
        properties: {},
      },
    },
    {
      type: "function",
      name: "deck.compare_revision",
      description: "Compare the current deck against a saved revision and inspect the line-level differences before restoring it.",
      parameters: {
        type: "object",
        properties: {
          revisionId: {
            type: "string",
            description: "The revision id to compare against the current deck, such as rev-003.",
          },
          contextLines: {
            type: "number",
            description: "Optional number of surrounding context lines to include in each diff hunk.",
          },
        },
        required: ["revisionId"],
      },
    },
    {
      type: "function",
      name: "deck.restore_revision",
      description: "Restore the deck to a specific named revision after the user explicitly asks to roll back or return to it.",
      parameters: {
        type: "object",
        properties: {
          revisionId: {
            type: "string",
            description: "The revision id to restore, such as rev-003.",
          },
          reason: {
            type: "string",
            description: "Short description of why this revision should be restored.",
          },
        },
        required: ["revisionId"],
      },
    },
    {
      type: "function",
      name: "deck.undo_last_patch",
      description: "Undo the most recent approved deck patch when the user explicitly asks to revert the change.",
      parameters: {
        type: "object",
        properties: {
          reason: {
            type: "string",
            description: "Short description of why the last deck patch should be undone.",
          },
        },
      },
    },
  ];
}

export function derivePresenterState(slides: StudioSnapshot["slides"], currentSlideId: string): PresenterState {
  const activeIndex = Math.max(
    0,
    slides.findIndex((slide) => slide.id === currentSlideId),
  );
  const currentSlide = slides[activeIndex] ?? slides[0];

  return {
    currentSlideId: currentSlide.id,
    currentSlideIndex: currentSlide.index,
    totalSlides: slides.length,
    canGoPrevious: activeIndex > 0,
    canGoNext: activeIndex < slides.length - 1,
  };
}

export function createInitialStudioSnapshot(
  deckPath = DEFAULT_DECK_PATH,
  deckSource = buildFallbackDeckSource(),
): StudioSnapshot {
  const parsedDeck = parseSlidevDeck(deckSource);
  const slides = getSlidesFromDeck(deckSource, 1);
  const currentSlideId = slides[0]?.id ?? "slide-01";

  return {
    deckTitle: parsedDeck.deckTitle,
    deckPath,
    mode: "edit",
    voiceStatus: "idle",
    realtimeMode: process.env.OPENAI_API_KEY ? "live" : "mock",
    currentSlideId,
    slides,
    queuedIntents: buildInitialIntents(),
    meters: [
      { label: "Voice activity", value: 0.18 },
      { label: "Intent confidence", value: 0.76 },
      { label: "Tool safety window", value: 0.91 },
    ],
    tools: getRealtimeToolManifest(),
    presenter: derivePresenterState(slides, currentSlideId),
    deckWorkflow: buildEmptyDeckWorkflow(),
    updatedAt: new Date().toISOString(),
  };
}

export function hydrateSnapshotFromDeckSource(
  deckPath: string,
  deckSource: string,
  previousSnapshot?: StudioSnapshot,
): StudioSnapshot {
  const parsedDeck = parseSlidevDeck(deckSource);
  const activeSlideIndex = Math.max(
    1,
    Math.min(previousSnapshot?.presenter.currentSlideIndex ?? 1, parsedDeck.slides.length || 1),
  );
  const slides = getSlidesFromDeck(deckSource, activeSlideIndex);
  const currentSlideId = slides[activeSlideIndex - 1]?.id ?? slides[0]?.id ?? "slide-01";
  const presenter = derivePresenterState(slides, currentSlideId);

  presenter.lastCommand = previousSnapshot?.presenter.lastCommand;

  return {
    ...(previousSnapshot ?? createInitialStudioSnapshot(deckPath, deckSource)),
    deckTitle: parsedDeck.deckTitle,
    deckPath,
    realtimeMode: process.env.OPENAI_API_KEY ? "live" : "mock",
    currentSlideId,
    slides,
    tools: getRealtimeToolManifest(),
    presenter,
    deckWorkflow: buildEmptyDeckWorkflow(previousSnapshot?.deckWorkflow),
    updatedAt: new Date().toISOString(),
  };
}

function commandToIntent(command: PresenterCommand, presenter: PresenterState): CommandIntent {
  const source = command.source ?? "ui";
  const label =
    command.action === "go_to_slide"
      ? `Go to slide ${command.slideIndex ?? presenter.currentSlideIndex}`
      : command.action === "set_mode"
        ? `Switch studio to ${command.mode ?? "edit"}`
        : command.action === "next"
          ? "Advance to next slide"
          : "Return to previous slide";

  const transcript =
    command.reason ??
    (command.action === "go_to_slide"
      ? `Move the presenter to slide ${command.slideIndex ?? presenter.currentSlideIndex}.`
      : command.action === "set_mode"
        ? `Switch the studio into ${command.mode ?? "edit"} mode.`
        : command.action === "next"
          ? "Advance the live deck to the next slide."
          : "Move the live deck back one slide.");

  return {
    id: `intent-${Date.now()}`,
    label,
    scope: "presenter",
    confidence: source === "voice" ? 0.88 : 0.97,
    transcript,
  };
}

function patchToIntent(operations: DeckPatchOperation[], wrote: boolean, source: CommandSource = "ui"): CommandIntent {
  const details = summarizeDeckPatchOperations(operations, wrote);

  return {
    id: `intent-${Date.now()}`,
    label: details.summary,
    scope: "deck",
    confidence: source === "voice" ? 0.82 : 0.96,
    transcript: wrote ? details.transcript : `Preview only. ${details.transcript}`,
  };
}

function updateMeters(source: CommandSource | undefined, action: PresenterCommand["action"]): StudioSnapshot["meters"] {
  return [
    { label: "Voice activity", value: source === "voice" ? 0.81 : 0.24 },
    { label: "Intent confidence", value: action === "go_to_slide" ? 0.72 : 0.93 },
    { label: "Tool safety window", value: action === "set_mode" ? 0.84 : 0.96 },
  ];
}

export function applyPresenterCommand(snapshot: StudioSnapshot, command: PresenterCommand): StudioSnapshot {
  const slides = [...snapshot.slides];
  const currentIndex = Math.max(
    0,
    slides.findIndex((slide) => slide.id === snapshot.currentSlideId),
  );

  let nextIndex = currentIndex;
  let nextMode: StudioMode = snapshot.mode;

  switch (command.action) {
    case "next":
      nextIndex = Math.min(slides.length - 1, currentIndex + 1);
      break;
    case "previous":
      nextIndex = Math.max(0, currentIndex - 1);
      break;
    case "go_to_slide": {
      const requestedIndex = Math.max(1, Math.min(slides.length, command.slideIndex ?? 1));
      nextIndex = requestedIndex - 1;
      break;
    }
    case "set_mode":
      nextMode = command.mode ?? snapshot.mode;
      break;
  }

  const currentSlideId = slides[nextIndex]?.id ?? snapshot.currentSlideId;
  const normalizedSlides: SlideSummary[] = slides.map((slide, index) => ({
    ...slide,
    state: index === nextIndex ? "live" : index > nextIndex ? "draft" : "ready",
  }));
  const presenter = derivePresenterState(normalizedSlides, currentSlideId);
  const intent = commandToIntent(command, presenter);

  presenter.lastCommand = intent.label;

  return {
    ...snapshot,
    mode: nextMode,
    voiceStatus: command.source === "voice" ? "listening" : "idle",
    currentSlideId,
    slides: normalizedSlides,
    queuedIntents: [intent, ...snapshot.queuedIntents].slice(0, 6),
    meters: updateMeters(command.source, command.action),
    presenter,
    updatedAt: new Date().toISOString(),
  };
}

export function applyDeckPatchToSource(source: string, operations: DeckPatchOperation[]): string {
  return applyDeckOperations(source, operations);
}

export function applyDeckPatchMeta(
  snapshot: StudioSnapshot,
  operations: DeckPatchOperation[],
  wrote: boolean,
  source: CommandSource = "ui",
  workflowOverrides?: Partial<DeckWorkflowState>,
): StudioSnapshot {
  const intent = patchToIntent(operations, wrote, source);
  const presenter = {
    ...snapshot.presenter,
    lastCommand: intent.label,
  };
  const deckWorkflow = {
    ...snapshot.deckWorkflow,
    ...workflowOverrides,
  };

  return {
    ...snapshot,
    voiceStatus: source === "voice" ? "listening" : snapshot.voiceStatus,
    queuedIntents: [intent, ...snapshot.queuedIntents].slice(0, 6),
    meters: [
      { label: "Voice activity", value: source === "voice" ? 0.74 : 0.2 },
      { label: "Intent confidence", value: source === "voice" ? 0.82 : 0.96 },
      { label: "Tool safety window", value: wrote ? 0.62 : 0.95 },
    ],
    presenter,
    deckWorkflow,
    updatedAt: new Date().toISOString(),
  };
}

export function applyDeckUndoMeta(
  snapshot: StudioSnapshot,
  patch: Pick<AppliedDeckPatch, "id" | "summary">,
  source: CommandSource = "ui",
): StudioSnapshot {
  const label = `Undo ${patch.summary.toLowerCase()}`;
  const presenter = {
    ...snapshot.presenter,
    lastCommand: label,
  };
  const intent: CommandIntent = {
    id: `intent-${Date.now()}`,
    label,
    scope: "deck",
    confidence: source === "voice" ? 0.84 : 0.97,
    transcript: `Undo the most recent approved deck patch: ${patch.summary}.`,
  };

  return {
    ...snapshot,
    voiceStatus: source === "voice" ? "listening" : snapshot.voiceStatus,
    queuedIntents: [intent, ...snapshot.queuedIntents].slice(0, 6),
    meters: [
      { label: "Voice activity", value: source === "voice" ? 0.7 : 0.22 },
      { label: "Intent confidence", value: source === "voice" ? 0.84 : 0.97 },
      { label: "Tool safety window", value: 0.68 },
    ],
    presenter,
    updatedAt: new Date().toISOString(),
  };
}

export function applyDeckRestoreMeta(
  snapshot: StudioSnapshot,
  revision: Pick<PendingDeckPatch, "id" | "summary"> & { name: string },
  source: CommandSource = "ui",
): StudioSnapshot {
  const label = `Restore ${revision.name.toLowerCase()}`;
  const presenter = {
    ...snapshot.presenter,
    lastCommand: label,
  };
  const intent: CommandIntent = {
    id: `intent-${Date.now()}`,
    label,
    scope: "deck",
    confidence: source === "voice" ? 0.83 : 0.97,
    transcript: `Restore the deck to ${revision.name}: ${revision.summary}.`,
  };

  return {
    ...snapshot,
    voiceStatus: source === "voice" ? "listening" : snapshot.voiceStatus,
    queuedIntents: [intent, ...snapshot.queuedIntents].slice(0, 6),
    meters: [
      { label: "Voice activity", value: source === "voice" ? 0.69 : 0.21 },
      { label: "Intent confidence", value: source === "voice" ? 0.83 : 0.97 },
      { label: "Tool safety window", value: 0.71 },
    ],
    presenter,
    updatedAt: new Date().toISOString(),
  };
}

export function buildSessionInstructions(snapshot: StudioSnapshot, request: RealtimeSessionRequest): string {
  const activeSlide = snapshot.slides.find((slide) => slide.id === snapshot.currentSlideId) ?? snapshot.slides[0];
  const activeSlideContext = activeSlide
    ? [
        `Active slide title: "${activeSlide.title}".`,
        activeSlide.sectionHeadings?.length
          ? `Visible section headings: ${activeSlide.sectionHeadings.join(", ")}.`
          : "",
        activeSlide.bullets?.length
          ? `Existing bullets: ${activeSlide.bullets.slice(0, 4).join(" | ")}.`
          : "",
        activeSlide.notes ? `Presenter notes preview: "${activeSlide.notes}".` : "",
      ]
        .filter(Boolean)
        .join(" ")
    : "";
  const base = [
    `You are the realtime voice layer for the Slidev deck "${snapshot.deckTitle}".`,
    `There are ${snapshot.slides.length} slides. The active slide is ${snapshot.presenter.currentSlideIndex}.`,
    `The studio is currently in ${snapshot.mode} mode.`,
    "Keep spoken acknowledgements brief and practical.",
    "Use presenter.get_state when you need updated navigation context.",
    "Use presenter.navigate for safe presenter movement instead of describing navigation abstractly.",
    "Use deck.patch_markdown with dryRun true by default so edits stage as previews before writing.",
    "Use deck.approve_pending_patch only after the user explicitly approves a staged preview.",
    "Use deck.list_revisions when you need revision ids before restoring an older state.",
    "Use deck.compare_revision when the user wants to inspect how a saved revision differs from the current deck.",
    "Use deck.restore_revision only when the user explicitly asks to return to a named revision.",
    "Use deck.undo_last_patch only when the user explicitly asks to revert the most recent approved deck change.",
    "When replacing a section body, use an existing heading from the active slide whenever possible.",
    "Do not invent theme changes or hidden tools.",
  ].join(" ");

  const workflowContext = [
    snapshot.deckWorkflow.pendingPatch
      ? `A pending deck patch is staged: "${snapshot.deckWorkflow.pendingPatch.summary}".`
      : "",
    snapshot.deckWorkflow.canUndo && snapshot.deckWorkflow.lastAppliedPatch
      ? `The most recent applied deck patch can be undone: "${snapshot.deckWorkflow.lastAppliedPatch.summary}".`
      : "",
    snapshot.deckWorkflow.revisionHistory.length
      ? `Recent revisions: ${snapshot.deckWorkflow.revisionHistory
          .slice(0, 4)
          .map((revision) => `${revision.name} (${revision.id})`)
          .join(", ")}.`
      : "",
  ]
    .filter(Boolean)
    .join(" ");

  const withContext = [base, activeSlideContext, workflowContext].filter(Boolean).join(" ");
  return request.instructions ? `${withContext} ${request.instructions}` : withContext;
}

export function buildRealtimeSessionPayload(snapshot: StudioSnapshot, request: RealtimeSessionRequest) {
  const model = request.model ?? process.env.VIBE_SLIDES_REALTIME_MODEL ?? "gpt-realtime";
  const voice = request.voice ?? process.env.VIBE_SLIDES_REALTIME_VOICE ?? "marin";
  const instructions = buildSessionInstructions(snapshot, request);

  return {
    model,
    voice,
    instructions,
    session: {
      type: "realtime",
      model,
      instructions,
      tool_choice: "auto",
      tools: getRealtimeFunctionTools(),
      audio: {
        input: {
          turn_detection: {
            type: "semantic_vad",
            interrupt_response: true,
          },
        },
        output: {
          voice,
        },
      },
    },
  };
}

export function buildMockSessionResponse(snapshot: StudioSnapshot, request: RealtimeSessionRequest): RealtimeSessionResponse {
  const payload = buildRealtimeSessionPayload(snapshot, request);

  return {
    ok: false,
    mode: "mock",
    model: payload.model,
    voice: payload.voice,
    instructions: payload.instructions,
    tools: snapshot.tools,
    error: "OPENAI_API_KEY is not configured on the local server. Voice transport is in mock mode.",
  };
}
