import { readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type {
  DeckApproveRequest,
  DeckApproveResponse,
  DeckCompareRequest,
  DeckCompareResponse,
  DeckHistoryResponse,
  DeckPatchRequest,
  DeckPatchResponse,
  DeckRestoreRequest,
  DeckRestoreResponse,
  DeckUndoRequest,
  DeckUndoResponse,
  PresenterCommand,
  PresenterCommandResponse,
  RealtimeSessionRequest,
  ServerHealth,
  StudioSnapshot,
  StudioSnapshotResponse,
} from "@vibe-slides/sdk";
import {
  applyDeckRestoreMeta,
  DEFAULT_DECK_PATH,
  applyDeckUndoMeta,
  applyDeckPatchMeta,
  applyDeckPatchToSource,
  applyPresenterCommand,
  buildFallbackDeckSource,
  buildMockSessionResponse,
  buildRealtimeSessionPayload,
  createInitialStudioSnapshot,
  createPendingDeckPatchSummary,
  hydrateSnapshotFromDeckSource,
  summarizeDeckPatchOperations,
} from "./index.ts";
import {
  appendDeckRevision,
  getCurrentDeckRevision,
  getDeckRevisionSummaries,
  getPreviousDeckRevision,
  loadDeckHistoryStore,
  restoreDeckRevision,
} from "./history-store.ts";
import { createDeckRevisionDiff } from "./revision-diff.ts";

const DEFAULT_HOST = process.env.VIBE_SLIDES_SERVER_HOST ?? "127.0.0.1";
const DEFAULT_PORT = Number(process.env.VIBE_SLIDES_SERVER_PORT ?? "8787");

let snapshot: StudioSnapshot = createInitialStudioSnapshot(DEFAULT_DECK_PATH);

interface PendingDeckPatchRecord {
  id: string;
  operations: DeckPatchRequest["operations"];
  preview: string;
  baseSource: string;
  source?: DeckPatchRequest["source"];
  reason?: string;
  createdAt: string;
}

let pendingDeckPatch: PendingDeckPatchRecord | null = null;

function json(response: import("node:http").ServerResponse, statusCode: number, body: unknown): void {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "access-control-allow-origin": "*",
    "access-control-allow-methods": "GET,POST,OPTIONS",
    "access-control-allow-headers": "content-type",
  });
  response.end(JSON.stringify(body));
}

async function readJson<T>(request: import("node:http").IncomingMessage): Promise<T> {
  const chunks: Buffer[] = [];

  for await (const chunk of request) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }

  if (chunks.length === 0) {
    return {} as T;
  }

  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as T;
}

async function readDeckSource(): Promise<string> {
  try {
    return await readFile(DEFAULT_DECK_PATH, "utf8");
  } catch {
    return buildFallbackDeckSource();
  }
}

function createPatchId(): string {
  return `patch-${Date.now()}`;
}

async function syncDeckWorkflow(nextSnapshot: StudioSnapshot, deckSource: string): Promise<StudioSnapshot> {
  const { store } = await loadDeckHistoryStore(DEFAULT_DECK_PATH, deckSource);
  const currentRevision = getCurrentDeckRevision(store);

  return {
    ...nextSnapshot,
    deckWorkflow: {
      pendingPatch: pendingDeckPatch
        ? createPendingDeckPatchSummary({
            id: pendingDeckPatch.id,
            operations: pendingDeckPatch.operations,
            preview: pendingDeckPatch.preview,
            source: pendingDeckPatch.source,
            reason: pendingDeckPatch.reason,
            createdAt: pendingDeckPatch.createdAt,
          })
        : undefined,
      lastAppliedPatch:
        currentRevision && currentRevision.operations.length > 0
          ? {
              id: currentRevision.id,
              operations: currentRevision.operations,
              appliedOperations: currentRevision.operations.length,
              source: currentRevision.source,
              reason: currentRevision.reason,
              summary: currentRevision.summary,
              appliedAt: currentRevision.createdAt,
            }
          : undefined,
      currentRevisionId: store.currentRevisionId,
      revisionHistory: getDeckRevisionSummaries(store),
      canUndo: Boolean(getPreviousDeckRevision(store)),
    },
  };
}

async function refreshSnapshot(): Promise<{ snapshot: StudioSnapshot; deckSource: string }> {
  const deckSource = await readDeckSource();
  snapshot = await syncDeckWorkflow(hydrateSnapshotFromDeckSource(DEFAULT_DECK_PATH, deckSource, snapshot), deckSource);
  return {
    snapshot,
    deckSource,
  };
}

function getHealth(): ServerHealth {
  return {
    ok: true,
    host: DEFAULT_HOST,
    port: DEFAULT_PORT,
    deckPath: DEFAULT_DECK_PATH,
    model: process.env.VIBE_SLIDES_REALTIME_MODEL ?? "gpt-realtime",
    voice: process.env.VIBE_SLIDES_REALTIME_VOICE ?? "marin",
    realtimeMode: process.env.OPENAI_API_KEY ? "live" : "mock",
    hasOpenAIKey: Boolean(process.env.OPENAI_API_KEY),
    serverTime: new Date().toISOString(),
  };
}

async function createRealtimeSession(requestBody: RealtimeSessionRequest) {
  const { snapshot: freshSnapshot } = await refreshSnapshot();
  const missingKeyResponse = buildMockSessionResponse(freshSnapshot, requestBody);

  if (!process.env.OPENAI_API_KEY) {
    return missingKeyResponse;
  }

  const payload = buildRealtimeSessionPayload(freshSnapshot, requestBody);
  const upstreamResponse = await fetch("https://api.openai.com/v1/realtime/client_secrets", {
    method: "POST",
    headers: {
      authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "content-type": "application/json",
    },
    body: JSON.stringify({
      session: payload.session,
    }),
  });

  if (!upstreamResponse.ok) {
    const errorText = await upstreamResponse.text();

    return {
      ...missingKeyResponse,
      mode: "live" as const,
      error: `Failed to create OpenAI realtime client secret: ${errorText}`,
    };
  }

  const upstreamBody = (await upstreamResponse.json()) as {
    value: string;
    expires_at?: number | string;
  };

  return {
    ok: true,
    mode: "live" as const,
    model: payload.model,
    voice: payload.voice,
    instructions: payload.instructions,
    tools: freshSnapshot.tools,
    clientSecret: {
      value: upstreamBody.value,
      expiresAt:
        typeof upstreamBody.expires_at === "number"
          ? new Date(upstreamBody.expires_at * 1000).toISOString()
          : upstreamBody.expires_at,
    },
  };
}

const server = createServer(async (request, response) => {
  if (!request.url) {
    json(response, 400, { error: "Missing request URL." });
    return;
  }

  if (request.method === "OPTIONS") {
    response.writeHead(204, {
      "access-control-allow-origin": "*",
      "access-control-allow-methods": "GET,POST,OPTIONS",
      "access-control-allow-headers": "content-type",
    });
    response.end();
    return;
  }

  const url = new URL(request.url, `http://${request.headers.host ?? "localhost"}`);

  if (request.method === "GET" && url.pathname === "/health") {
    json(response, 200, getHealth());
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/studio/snapshot") {
    const { snapshot: freshSnapshot } = await refreshSnapshot();
    const body: StudioSnapshotResponse = {
      snapshot: freshSnapshot,
    };
    json(response, 200, body);
    return;
  }

  if (request.method === "GET" && url.pathname === "/api/deck/history") {
    const { deckSource } = await refreshSnapshot();
    const { store } = await loadDeckHistoryStore(DEFAULT_DECK_PATH, deckSource);
    const body: DeckHistoryResponse = {
      deckPath: DEFAULT_DECK_PATH,
      currentRevisionId: store.currentRevisionId,
      revisions: getDeckRevisionSummaries(store),
    };
    json(response, 200, body);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/deck/compare") {
    const body = await readJson<DeckCompareRequest>(request);

    if (!body.revisionId) {
      json(response, 400, { error: "A revisionId is required to compare deck revisions." });
      return;
    }

    const { deckSource } = await refreshSnapshot();
    const { store } = await loadDeckHistoryStore(DEFAULT_DECK_PATH, deckSource);
    const currentRevision = getCurrentDeckRevision(store);
    const targetRevision = store.revisions.find((revision) => revision.id === body.revisionId);

    if (!targetRevision) {
      json(response, 404, { error: `Revision ${body.revisionId} was not found.` });
      return;
    }

    const payload: DeckCompareResponse = createDeckRevisionDiff({
      deckPath: DEFAULT_DECK_PATH,
      currentRevisionId: store.currentRevisionId,
      currentRevisionName: currentRevision?.name,
      currentSource: deckSource,
      targetRevisionId: targetRevision.id,
      targetRevisionName: targetRevision.name,
      targetSource: targetRevision.sourceContent,
      contextLines: body.contextLines,
    });
    json(response, 200, payload);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/presenter/command") {
    const body = await readJson<{ command?: PresenterCommand }>(request);

    if (!body.command?.action) {
      json(response, 400, { error: "Presenter command is required." });
      return;
    }

    await refreshSnapshot();
    snapshot = applyPresenterCommand(snapshot, body.command);

    const payload: PresenterCommandResponse = {
      snapshot,
      applied: body.command,
    };
    json(response, 200, payload);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/deck/patch") {
    const body = await readJson<DeckPatchRequest>(request);

    if (!Array.isArray(body.operations) || body.operations.length === 0) {
      json(response, 400, { error: "At least one deck patch operation is required." });
      return;
    }

    const { snapshot: freshSnapshot, deckSource } = await refreshSnapshot();
    const nextSource = applyDeckPatchToSource(deckSource, body.operations);

    if (body.dryRun === false) {
      const details = summarizeDeckPatchOperations(body.operations, true);
      await writeFile(DEFAULT_DECK_PATH, nextSource, "utf8");
      pendingDeckPatch = null;
      await appendDeckRevision(DEFAULT_DECK_PATH, deckSource, {
        summary: details.summary,
        sourceContent: nextSource,
        kind: "patch",
        operations: body.operations,
        source: body.source,
        reason: body.reason,
      });
      const hydratedSnapshot = await syncDeckWorkflow(
        hydrateSnapshotFromDeckSource(DEFAULT_DECK_PATH, nextSource, freshSnapshot),
        nextSource,
      );
      snapshot = applyDeckPatchMeta(hydratedSnapshot, body.operations, true, body.source);

      const payload: DeckPatchResponse = {
        snapshot,
        operations: body.operations,
        appliedOperations: body.operations.length,
        wrote: true,
        deckPath: DEFAULT_DECK_PATH,
      };
      json(response, 200, payload);
      return;
    }

    const patchId = createPatchId();
    pendingDeckPatch = {
      id: patchId,
      operations: body.operations,
      preview: nextSource,
      baseSource: deckSource,
      source: body.source,
      reason: body.reason,
      createdAt: new Date().toISOString(),
    };
    snapshot = applyDeckPatchMeta(await syncDeckWorkflow(freshSnapshot, deckSource), body.operations, false, body.source);

    const payload: DeckPatchResponse = {
      snapshot,
      operations: body.operations,
      appliedOperations: body.operations.length,
      wrote: false,
      deckPath: DEFAULT_DECK_PATH,
      preview: nextSource,
      pendingPatchId: patchId,
    };
    json(response, 200, payload);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/deck/approve") {
    const body = await readJson<DeckApproveRequest>(request);
    const stagedPatch = pendingDeckPatch;

    if (!stagedPatch) {
      json(response, 400, { error: "There is no pending deck patch to approve." });
      return;
    }

    if (body.patchId && body.patchId !== stagedPatch.id) {
      json(response, 409, { error: "The requested pending patch no longer matches the staged preview." });
      return;
    }

    const { snapshot: freshSnapshot, deckSource } = await refreshSnapshot();

    if (deckSource !== stagedPatch.baseSource) {
      pendingDeckPatch = null;
      snapshot = await syncDeckWorkflow(freshSnapshot, deckSource);
      json(response, 409, {
        error: "The deck changed after the preview was staged. Preview the patch again before approving it.",
      });
      return;
    }

    await writeFile(DEFAULT_DECK_PATH, stagedPatch.preview, "utf8");
    const details = summarizeDeckPatchOperations(stagedPatch.operations, true);
    pendingDeckPatch = null;
    await appendDeckRevision(DEFAULT_DECK_PATH, deckSource, {
      summary: details.summary,
      sourceContent: stagedPatch.preview,
      kind: "patch",
      operations: stagedPatch.operations,
      source: body.source ?? stagedPatch.source,
      reason: body.reason ?? stagedPatch.reason,
      createdAt: new Date().toISOString(),
    });
    const hydratedSnapshot = await syncDeckWorkflow(
      hydrateSnapshotFromDeckSource(DEFAULT_DECK_PATH, stagedPatch.preview, freshSnapshot),
      stagedPatch.preview,
    );
    snapshot = applyDeckPatchMeta(hydratedSnapshot, stagedPatch.operations, true, body.source ?? stagedPatch.source);

    const payload: DeckApproveResponse = {
      snapshot,
      appliedPatchId: stagedPatch.id,
      deckPath: DEFAULT_DECK_PATH,
      wrote: true,
    };
    json(response, 200, payload);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/deck/undo") {
    const body = await readJson<DeckUndoRequest>(request);
    const { snapshot: freshSnapshot, deckSource } = await refreshSnapshot();
    const { store } = await loadDeckHistoryStore(DEFAULT_DECK_PATH, deckSource);
    const currentRevision = getCurrentDeckRevision(store);
    const previousRevision = getPreviousDeckRevision(store);

    if (!currentRevision || !previousRevision) {
      json(response, 400, { error: "There is no approved deck patch to undo." });
      return;
    }

    if (deckSource !== currentRevision.sourceContent) {
      json(response, 409, {
        error: "The deck changed after the last approved patch. Undo is blocked until the deck matches the latest server-applied revision.",
      });
      return;
    }

    await writeFile(DEFAULT_DECK_PATH, previousRevision.sourceContent, "utf8");
    pendingDeckPatch = null;
    await restoreDeckRevision(DEFAULT_DECK_PATH, deckSource, previousRevision.id);
    const hydratedSnapshot = await syncDeckWorkflow(
      hydrateSnapshotFromDeckSource(DEFAULT_DECK_PATH, previousRevision.sourceContent, freshSnapshot),
      previousRevision.sourceContent,
    );
    snapshot = applyDeckUndoMeta(
      hydratedSnapshot,
      {
        id: previousRevision.id,
        summary: previousRevision.summary,
      },
      body.source ?? previousRevision.source ?? "ui",
    );

    const payload: DeckUndoResponse = {
      snapshot,
      restoredPatchId: previousRevision.id,
      deckPath: DEFAULT_DECK_PATH,
      wrote: true,
    };
    json(response, 200, payload);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/deck/restore") {
    const body = await readJson<DeckRestoreRequest>(request);

    if (!body.revisionId) {
      json(response, 400, { error: "A revisionId is required to restore a named deck revision." });
      return;
    }

    const { snapshot: freshSnapshot, deckSource } = await refreshSnapshot();
    const { store } = await loadDeckHistoryStore(DEFAULT_DECK_PATH, deckSource);
    const targetRevision = store.revisions.find((revision) => revision.id === body.revisionId);

    if (!targetRevision) {
      json(response, 404, { error: `Revision ${body.revisionId} was not found.` });
      return;
    }

    await writeFile(DEFAULT_DECK_PATH, targetRevision.sourceContent, "utf8");
    pendingDeckPatch = null;
    await restoreDeckRevision(DEFAULT_DECK_PATH, deckSource, targetRevision.id);
    const hydratedSnapshot = await syncDeckWorkflow(
      hydrateSnapshotFromDeckSource(DEFAULT_DECK_PATH, targetRevision.sourceContent, freshSnapshot),
      targetRevision.sourceContent,
    );
    snapshot = applyDeckRestoreMeta(
      hydratedSnapshot,
      {
        id: targetRevision.id,
        name: targetRevision.name,
        summary: targetRevision.summary,
      },
      body.source ?? targetRevision.source ?? "ui",
    );

    const payload: DeckRestoreResponse = {
      snapshot,
      restoredRevisionId: targetRevision.id,
      deckPath: DEFAULT_DECK_PATH,
      wrote: true,
    };
    json(response, 200, payload);
    return;
  }

  if (request.method === "POST" && url.pathname === "/api/realtime/session") {
    const body = await readJson<RealtimeSessionRequest>(request);
    try {
      const session = await createRealtimeSession(body);
      json(response, 200, session);
    } catch (error) {
      json(response, 500, {
        ok: false,
        mode: "live",
        model: process.env.VIBE_SLIDES_REALTIME_MODEL ?? "gpt-realtime",
        voice: process.env.VIBE_SLIDES_REALTIME_VOICE ?? "marin",
        instructions: "",
        tools: snapshot.tools,
        error: error instanceof Error ? error.message : "Unknown realtime session error.",
      });
    }
    return;
  }

  json(response, 404, { error: `No route for ${request.method} ${url.pathname}` });
});

server.listen(DEFAULT_PORT, DEFAULT_HOST, () => {
  const health = getHealth();
  console.log(
    `[vibe-slides] realtime server listening on http://${health.host}:${health.port} (${health.realtimeMode}) deck=${health.deckPath}`,
  );
});
