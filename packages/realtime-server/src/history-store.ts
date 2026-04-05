import { basename, dirname, join } from "node:path";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import type { CommandSource, DeckPatchOperation, DeckRevisionKind, DeckRevisionSummary } from "@vibe-slides/sdk";

export interface DeckRevisionRecord {
  id: string;
  name: string;
  summary: string;
  kind: DeckRevisionKind;
  source?: CommandSource;
  reason?: string;
  createdAt: string;
  operations: DeckPatchOperation[];
  sourceContent: string;
}

export interface DeckHistoryStore {
  version: 1;
  deckPath: string;
  currentRevisionId: string;
  nextRevisionNumber: number;
  revisions: DeckRevisionRecord[];
}

const HISTORY_FILE_SUFFIX = ".vibe-slides-history.json";

function formatRevisionNumber(value: number): string {
  return String(value).padStart(3, "0");
}

function createRevisionName(value: number): string {
  return `Revision ${formatRevisionNumber(value)}`;
}

function createRevisionId(value: number): string {
  return `rev-${formatRevisionNumber(value)}`;
}

function isDeckHistoryStore(value: unknown): value is DeckHistoryStore {
  const payload = value as Partial<DeckHistoryStore> | null;
  return Boolean(
    payload &&
      payload.version === 1 &&
      typeof payload.deckPath === "string" &&
      typeof payload.currentRevisionId === "string" &&
      typeof payload.nextRevisionNumber === "number" &&
      Array.isArray(payload.revisions),
  );
}

function createRevisionRecord(
  store: DeckHistoryStore,
  options: {
    summary: string;
    sourceContent: string;
    kind: DeckRevisionKind;
    operations?: DeckPatchOperation[];
    source?: CommandSource;
    reason?: string;
    createdAt?: string;
  },
): DeckRevisionRecord {
  const revisionNumber = store.nextRevisionNumber;
  store.nextRevisionNumber += 1;

  return {
    id: createRevisionId(revisionNumber),
    name: createRevisionName(revisionNumber),
    summary: options.summary,
    kind: options.kind,
    source: options.source,
    reason: options.reason,
    createdAt: options.createdAt ?? new Date().toISOString(),
    operations: options.operations ?? [],
    sourceContent: options.sourceContent,
  };
}

function createBaselineStore(deckPath: string, sourceContent: string): DeckHistoryStore {
  const store: DeckHistoryStore = {
    version: 1,
    deckPath,
    currentRevisionId: "",
    nextRevisionNumber: 1,
    revisions: [],
  };
  const baselineRevision = createRevisionRecord(store, {
    summary: "Baseline import",
    sourceContent,
    kind: "baseline",
    source: "system",
    reason: "Initial deck state captured by vibe-slides.",
  });

  store.revisions.push(baselineRevision);
  store.currentRevisionId = baselineRevision.id;
  return store;
}

async function persistDeckHistoryStore(historyPath: string, store: DeckHistoryStore): Promise<void> {
  await mkdir(dirname(historyPath), { recursive: true });
  await writeFile(historyPath, `${JSON.stringify(store, null, 2)}\n`, "utf8");
}

export function getDeckHistoryPath(deckPath: string): string {
  return join(dirname(deckPath), `.${basename(deckPath)}${HISTORY_FILE_SUFFIX}`);
}

export function getCurrentDeckRevision(store: DeckHistoryStore): DeckRevisionRecord | undefined {
  return store.revisions.find((revision) => revision.id === store.currentRevisionId);
}

export function getPreviousDeckRevision(store: DeckHistoryStore): DeckRevisionRecord | undefined {
  const currentIndex = store.revisions.findIndex((revision) => revision.id === store.currentRevisionId);

  if (currentIndex <= 0) {
    return undefined;
  }

  return store.revisions[currentIndex - 1];
}

export function mapDeckRevisionSummary(
  revision: DeckRevisionRecord,
  currentRevisionId: string,
): DeckRevisionSummary {
  return {
    id: revision.id,
    name: revision.name,
    summary: revision.summary,
    kind: revision.kind,
    source: revision.source,
    reason: revision.reason,
    appliedOperations: revision.operations.length,
    createdAt: revision.createdAt,
    isCurrent: revision.id === currentRevisionId,
  };
}

export function getDeckRevisionSummaries(store: DeckHistoryStore): DeckRevisionSummary[] {
  return [...store.revisions]
    .reverse()
    .map((revision) => mapDeckRevisionSummary(revision, store.currentRevisionId));
}

export async function loadDeckHistoryStore(
  deckPath: string,
  sourceContent: string,
): Promise<{ historyPath: string; store: DeckHistoryStore }> {
  const historyPath = getDeckHistoryPath(deckPath);
  let store: DeckHistoryStore;
  let shouldPersist = false;

  try {
    const raw = await readFile(historyPath, "utf8");
    const parsed = JSON.parse(raw) as unknown;

    if (!isDeckHistoryStore(parsed)) {
      throw new Error("Invalid deck history store.");
    }

    store = parsed;
  } catch {
    store = createBaselineStore(deckPath, sourceContent);
    await persistDeckHistoryStore(historyPath, store);
    return {
      historyPath,
      store,
    };
  }

  if (store.deckPath !== deckPath || store.revisions.length === 0) {
    store = createBaselineStore(deckPath, sourceContent);
    shouldPersist = true;
  }

  const currentRevision = getCurrentDeckRevision(store);

  if (!currentRevision || currentRevision.sourceContent !== sourceContent) {
    const matchingRevision = [...store.revisions].reverse().find((revision) => revision.sourceContent === sourceContent);

    if (matchingRevision) {
      store.currentRevisionId = matchingRevision.id;
    } else {
      const externalRevision = createRevisionRecord(store, {
        summary: "External deck update",
        sourceContent,
        kind: "external",
        source: "system",
        reason: "Deck source changed outside vibe-slides.",
      });
      store.revisions.push(externalRevision);
      store.currentRevisionId = externalRevision.id;
    }

    shouldPersist = true;
  }

  if (shouldPersist) {
    await persistDeckHistoryStore(historyPath, store);
  }

  return {
    historyPath,
    store,
  };
}

export async function appendDeckRevision(
  deckPath: string,
  currentSource: string,
  options: {
    summary: string;
    sourceContent: string;
    kind: DeckRevisionKind;
    operations?: DeckPatchOperation[];
    source?: CommandSource;
    reason?: string;
    createdAt?: string;
  },
): Promise<{ historyPath: string; store: DeckHistoryStore; revision: DeckRevisionRecord }> {
  const { historyPath, store } = await loadDeckHistoryStore(deckPath, currentSource);
  const revision = createRevisionRecord(store, options);

  store.revisions.push(revision);
  store.currentRevisionId = revision.id;
  await persistDeckHistoryStore(historyPath, store);

  return {
    historyPath,
    store,
    revision,
  };
}

export async function restoreDeckRevision(
  deckPath: string,
  currentSource: string,
  revisionId: string,
): Promise<{ historyPath: string; store: DeckHistoryStore; revision: DeckRevisionRecord }> {
  const { historyPath, store } = await loadDeckHistoryStore(deckPath, currentSource);
  const revision = store.revisions.find((entry) => entry.id === revisionId);

  if (!revision) {
    throw new Error(`Revision ${revisionId} was not found.`);
  }

  store.currentRevisionId = revision.id;
  await persistDeckHistoryStore(historyPath, store);

  return {
    historyPath,
    store,
    revision,
  };
}
