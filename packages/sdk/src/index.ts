export type StudioMode = "compose" | "edit" | "present";
export type VoiceStatus = "idle" | "connecting" | "listening" | "thinking" | "speaking" | "error";
export type ConnectionStatus = "offline" | "connecting" | "connected" | "error";
export type RealtimeMode = "mock" | "live";
export type CommandScope = "deck" | "slide" | "theme" | "presenter" | "timeline";
export type CommandSource = "ui" | "voice" | "system";
export type PresenterCommandAction = "next" | "previous" | "go_to_slide" | "set_mode";
export type DeckRevisionKind = "baseline" | "patch" | "restore" | "external";
export type DeckPatchOperation =
  | {
      type: "replace_slide_title";
      slideIndex: number;
      title: string;
    }
  | {
      type: "replace_text";
      slideIndex: number;
      target: string;
      next: string;
    }
  | {
      type: "replace_bullet_text";
      slideIndex: number;
      target: string;
      next: string;
    }
  | {
      type: "append_bullet";
      slideIndex: number;
      text: string;
    }
  | {
      type: "replace_section_body";
      slideIndex: number;
      heading: string;
      content: string;
    }
  | {
      type: "replace_notes";
      slideIndex: number;
      notes: string;
    }
  | {
      type: "append_notes";
      slideIndex: number;
      notes: string;
    }
  | {
      type: "append_slide";
      markdown: string;
    };

export interface SlideSummary {
  id: string;
  index: number;
  title: string;
  state: "draft" | "ready" | "live";
  notes?: string;
  bullets?: string[];
  sectionHeadings?: string[];
}

export interface CommandIntent {
  id: string;
  label: string;
  scope: CommandScope;
  confidence: number;
  transcript: string;
}

export interface RealtimeMeter {
  label: string;
  value: number;
}

export interface SessionToolDefinition {
  name: string;
  description: string;
  safeByDefault: boolean;
}

export interface PresenterState {
  currentSlideId: string;
  currentSlideIndex: number;
  totalSlides: number;
  canGoPrevious: boolean;
  canGoNext: boolean;
  lastCommand?: string;
}

export interface PendingDeckPatch {
  id: string;
  operations: DeckPatchOperation[];
  appliedOperations: number;
  source?: CommandSource;
  reason?: string;
  summary: string;
  previewExcerpt?: string;
  createdAt: string;
}

export interface AppliedDeckPatch {
  id: string;
  operations: DeckPatchOperation[];
  appliedOperations: number;
  source?: CommandSource;
  reason?: string;
  summary: string;
  appliedAt: string;
}

export interface DeckRevisionSummary {
  id: string;
  name: string;
  summary: string;
  kind: DeckRevisionKind;
  source?: CommandSource;
  reason?: string;
  appliedOperations: number;
  createdAt: string;
  isCurrent: boolean;
}

export interface DeckWorkflowState {
  pendingPatch?: PendingDeckPatch;
  lastAppliedPatch?: AppliedDeckPatch;
  currentRevisionId?: string;
  revisionHistory: DeckRevisionSummary[];
  canUndo: boolean;
}

export interface PresenterCommand {
  action: PresenterCommandAction;
  slideIndex?: number;
  mode?: StudioMode;
  reason?: string;
  source?: CommandSource;
}

export interface StudioSnapshot {
  deckTitle: string;
  deckPath: string;
  mode: StudioMode;
  voiceStatus: VoiceStatus;
  realtimeMode: RealtimeMode;
  currentSlideId: string;
  slides: SlideSummary[];
  queuedIntents: CommandIntent[];
  meters: RealtimeMeter[];
  tools: SessionToolDefinition[];
  presenter: PresenterState;
  deckWorkflow: DeckWorkflowState;
  updatedAt: string;
}

export interface ServerHealth {
  ok: boolean;
  host: string;
  port: number;
  deckPath: string;
  model: string;
  voice: string;
  realtimeMode: RealtimeMode;
  hasOpenAIKey: boolean;
  serverTime: string;
}

export interface StudioSnapshotResponse {
  snapshot: StudioSnapshot;
}

export interface PresenterCommandResponse {
  snapshot: StudioSnapshot;
  applied: PresenterCommand;
}

export interface RealtimeSessionRequest {
  model?: string;
  voice?: string;
  instructions?: string;
}

export interface DeckPatchRequest {
  operations: DeckPatchOperation[];
  dryRun?: boolean;
  reason?: string;
  source?: CommandSource;
}

export interface DeckPatchResponse {
  snapshot: StudioSnapshot;
  operations: DeckPatchOperation[];
  appliedOperations: number;
  wrote: boolean;
  deckPath: string;
  preview?: string;
  pendingPatchId?: string;
}

export interface DeckApproveRequest {
  patchId?: string;
  reason?: string;
  source?: CommandSource;
}

export interface DeckApproveResponse {
  snapshot: StudioSnapshot;
  appliedPatchId: string;
  deckPath: string;
  wrote: true;
}

export interface DeckUndoRequest {
  reason?: string;
  source?: CommandSource;
}

export interface DeckUndoResponse {
  snapshot: StudioSnapshot;
  restoredPatchId: string;
  deckPath: string;
  wrote: true;
}

export interface DeckHistoryResponse {
  deckPath: string;
  currentRevisionId?: string;
  revisions: DeckRevisionSummary[];
}

export type DeckDiffLineKind = "context" | "added" | "removed";

export interface DeckDiffLine {
  kind: DeckDiffLineKind;
  text: string;
  currentLineNumber?: number;
  targetLineNumber?: number;
}

export interface DeckDiffHunk {
  id: string;
  startCurrentLine: number;
  startTargetLine: number;
  lines: DeckDiffLine[];
}

export interface DeckDiffSummary {
  addedLines: number;
  removedLines: number;
  changedBlocks: number;
}

export interface DeckCompareRequest {
  revisionId: string;
  contextLines?: number;
}

export interface DeckCompareResponse {
  deckPath: string;
  currentRevisionId?: string;
  currentRevisionName?: string;
  targetRevisionId: string;
  targetRevisionName: string;
  isCurrentTarget: boolean;
  isEmpty: boolean;
  summary: DeckDiffSummary;
  hunks: DeckDiffHunk[];
}

export interface DeckRestoreRequest {
  revisionId: string;
  reason?: string;
  source?: CommandSource;
}

export interface DeckRestoreResponse {
  snapshot: StudioSnapshot;
  restoredRevisionId: string;
  deckPath: string;
  wrote: true;
}

export interface RealtimeClientSecret {
  value: string;
  expiresAt?: string;
}

export interface RealtimeSessionResponse {
  ok: boolean;
  mode: RealtimeMode;
  model: string;
  voice: string;
  instructions: string;
  tools: SessionToolDefinition[];
  clientSecret?: RealtimeClientSecret;
  error?: string;
}
