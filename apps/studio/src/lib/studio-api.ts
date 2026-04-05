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
  RealtimeSessionResponse,
  ServerHealth,
  StudioSnapshotResponse,
} from "@vibe-slides/sdk";

function getDefaultApiBase(): string {
  if (import.meta.env.VITE_VIBE_SLIDES_API_BASE) {
    return import.meta.env.VITE_VIBE_SLIDES_API_BASE;
  }

  if (typeof window === "undefined") {
    return "http://127.0.0.1:8787";
  }

  if (window.location.port === "5173") {
    return "http://127.0.0.1:8787";
  }

  return window.location.origin;
}

export const apiBase = getDefaultApiBase();

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${apiBase}${path}`, init);

  if (!response.ok) {
    const errorText = await response.text();
    throw new Error(errorText || `Request failed: ${response.status}`);
  }

  return (await response.json()) as T;
}

export function fetchStudioSnapshot(): Promise<StudioSnapshotResponse> {
  return requestJson<StudioSnapshotResponse>("/api/studio/snapshot");
}

export function fetchServerHealth(): Promise<ServerHealth> {
  return requestJson<ServerHealth>("/health");
}

export function sendPresenterCommand(command: PresenterCommand): Promise<PresenterCommandResponse> {
  return requestJson<PresenterCommandResponse>("/api/presenter/command", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({ command }),
  });
}

export function sendDeckPatch(request: DeckPatchRequest): Promise<DeckPatchResponse> {
  return requestJson<DeckPatchResponse>("/api/deck/patch", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(request),
  });
}

export function approvePendingDeckPatch(request: DeckApproveRequest = {}): Promise<DeckApproveResponse> {
  return requestJson<DeckApproveResponse>("/api/deck/approve", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(request),
  });
}

export function fetchDeckHistory(): Promise<DeckHistoryResponse> {
  return requestJson<DeckHistoryResponse>("/api/deck/history");
}

export function compareDeckRevision(request: DeckCompareRequest): Promise<DeckCompareResponse> {
  return requestJson<DeckCompareResponse>("/api/deck/compare", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(request),
  });
}

export function restoreDeckRevision(request: DeckRestoreRequest): Promise<DeckRestoreResponse> {
  return requestJson<DeckRestoreResponse>("/api/deck/restore", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(request),
  });
}

export function undoLastDeckPatch(request: DeckUndoRequest = {}): Promise<DeckUndoResponse> {
  return requestJson<DeckUndoResponse>("/api/deck/undo", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(request),
  });
}

export function requestRealtimeSession(session: RealtimeSessionRequest): Promise<RealtimeSessionResponse> {
  return requestJson<RealtimeSessionResponse>("/api/realtime/session", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify(session),
  });
}
