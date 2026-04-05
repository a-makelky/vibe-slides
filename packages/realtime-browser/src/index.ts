import type { ConnectionStatus, RealtimeSessionRequest, RealtimeSessionResponse } from "@vibe-slides/sdk";

export interface BrowserSessionConfig {
  apiBase: string;
}

export type ToolHandler = (payload: unknown) => Promise<unknown> | unknown;

export type BrowserCommandEvent =
  | {
      type: "status_change";
      payload: {
        status: ConnectionStatus;
        detail?: string;
      };
    }
  | {
      type: "server_event";
      payload: RealtimeServerEvent;
    }
  | {
      type: "transcript";
      payload: {
        text: string;
        final: boolean;
      };
    }
  | {
      type: "tool_result";
      payload: {
        name: string;
        result: unknown;
      };
    }
  | {
      type: "error";
      payload: {
        message: string;
      };
    };

export interface RealtimeServerEvent {
  type: string;
  [key: string]: unknown;
}

interface FunctionCallItem {
  type: string;
  name?: string;
  call_id?: string;
  arguments?: string;
}

async function parseJsonResponse<T>(response: Response): Promise<T> {
  if (!response.ok) {
    throw new Error(`Request failed: ${response.status} ${response.statusText}`);
  }

  return (await response.json()) as T;
}

export class RealtimeBrowserClient {
  private listeners = new Set<(event: BrowserCommandEvent) => void>();
  private toolHandlers = new Map<string, ToolHandler>();
  private audioElement: HTMLAudioElement | null = null;
  private dataChannel: RTCDataChannel | null = null;
  private peerConnection: RTCPeerConnection | null = null;
  private mediaStream: MediaStream | null = null;

  constructor(private readonly config: BrowserSessionConfig) {}

  subscribe(listener: (event: BrowserCommandEvent) => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  registerTool(name: string, handler: ToolHandler): void {
    this.toolHandlers.set(name, handler);
  }

  private emit(event: BrowserCommandEvent): void {
    this.listeners.forEach((listener) => listener(event));
  }

  private async requestSession(request: RealtimeSessionRequest): Promise<RealtimeSessionResponse> {
    const response = await fetch(`${this.config.apiBase}/api/realtime/session`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify(request),
    });

    return parseJsonResponse<RealtimeSessionResponse>(response);
  }

  async start(request: RealtimeSessionRequest = {}): Promise<RealtimeSessionResponse> {
    this.emit({
      type: "status_change",
      payload: {
        status: "connecting",
        detail: "Requesting a realtime session from the local control plane.",
      },
    });

    const session = await this.requestSession(request);

    if (!session.ok || !session.clientSecret?.value) {
      throw new Error(session.error ?? "Realtime session is unavailable.");
    }

    const peerConnection = new RTCPeerConnection();
    const audioElement = document.createElement("audio");
    audioElement.autoplay = true;

    peerConnection.ontrack = (event) => {
      const [remoteStream] = event.streams;
      if (remoteStream) {
        audioElement.srcObject = remoteStream;
      }
    };

    const mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    mediaStream.getTracks().forEach((track) => peerConnection.addTrack(track, mediaStream));

    const dataChannel = peerConnection.createDataChannel("oai-events");
    dataChannel.onopen = () => {
      this.emit({
        type: "status_change",
        payload: {
          status: "connected",
          detail: `Connected to ${session.model} with voice ${session.voice}.`,
        },
      });
    };
    dataChannel.onclose = () => {
      this.emit({
        type: "status_change",
        payload: {
          status: "offline",
          detail: "Realtime data channel closed.",
        },
      });
    };
    dataChannel.onmessage = (event) => {
      void this.handleServerMessage(event.data);
    };

    const offer = await peerConnection.createOffer();
    await peerConnection.setLocalDescription(offer);

    const sdpResponse = await fetch("https://api.openai.com/v1/realtime/calls", {
      method: "POST",
      body: offer.sdp,
      headers: {
        authorization: `Bearer ${session.clientSecret.value}`,
        "content-type": "application/sdp",
      },
    });

    if (!sdpResponse.ok) {
      const errorText = await sdpResponse.text();
      throw new Error(`Failed to negotiate WebRTC session: ${errorText}`);
    }

    const answer = {
      type: "answer" as RTCSdpType,
      sdp: await sdpResponse.text(),
    };
    await peerConnection.setRemoteDescription(answer);

    this.audioElement = audioElement;
    this.dataChannel = dataChannel;
    this.peerConnection = peerConnection;
    this.mediaStream = mediaStream;

    return session;
  }

  async stop(): Promise<void> {
    this.dataChannel?.close();
    this.peerConnection?.close();
    this.mediaStream?.getTracks().forEach((track) => track.stop());
    this.audioElement?.pause();
    this.audioElement = null;
    this.dataChannel = null;
    this.peerConnection = null;
    this.mediaStream = null;

    this.emit({
      type: "status_change",
      payload: {
        status: "offline",
        detail: "Realtime session disconnected.",
      },
    });
  }

  sendEvent(event: Record<string, unknown>): void {
    if (!this.dataChannel || this.dataChannel.readyState !== "open") {
      throw new Error("Realtime data channel is not open.");
    }

    this.dataChannel.send(JSON.stringify(event));
  }

  updateSession(session: Record<string, unknown>): void {
    this.sendEvent({
      type: "session.update",
      session,
    });
  }

  prompt(text: string): void {
    this.sendEvent({
      type: "conversation.item.create",
      item: {
        type: "message",
        role: "user",
        content: [
          {
            type: "input_text",
            text,
          },
        ],
      },
    });
    this.sendEvent({ type: "response.create" });
  }

  private async handleServerMessage(payload: string): Promise<void> {
    const event = JSON.parse(payload) as RealtimeServerEvent;
    this.emit({ type: "server_event", payload: event });

    if (event.type.endsWith("transcript.delta")) {
      const delta = typeof event.delta === "string" ? event.delta : "";
      this.emit({
        type: "transcript",
        payload: {
          text: delta,
          final: false,
        },
      });
      return;
    }

    if (event.type.endsWith("transcript.done")) {
      const transcript = typeof event.transcript === "string" ? event.transcript : "";
      this.emit({
        type: "transcript",
        payload: {
          text: transcript,
          final: true,
        },
      });
      return;
    }

    if (event.type === "response.done") {
      const output = Array.isArray((event.response as { output?: unknown[] } | undefined)?.output)
        ? ((event.response as { output: FunctionCallItem[] }).output ?? [])
        : [];
      await this.handleFunctionCalls(output);
      return;
    }

    if (event.type === "error") {
      this.emit({
        type: "error",
        payload: {
          message:
            typeof (event.error as { message?: unknown } | undefined)?.message === "string"
              ? ((event.error as { message: string }).message ?? "Unknown realtime error.")
              : "Unknown realtime error.",
        },
      });
    }
  }

  private async handleFunctionCalls(items: FunctionCallItem[]): Promise<void> {
    for (const item of items) {
      if (item.type !== "function_call" || !item.name || !item.call_id) {
        continue;
      }

      const handler = this.toolHandlers.get(item.name);

      if (!handler) {
        this.emit({
          type: "error",
          payload: {
            message: `No tool handler registered for ${item.name}.`,
          },
        });
        continue;
      }

      let result: unknown;

      try {
        result = await handler(item.arguments ? JSON.parse(item.arguments) : {});
      } catch (error) {
        result = {
          ok: false,
          error: error instanceof Error ? error.message : "Unknown tool handler error.",
        };
      }

      this.emit({
        type: "tool_result",
        payload: {
          name: item.name,
          result,
        },
      });

      this.sendEvent({
        type: "conversation.item.create",
        item: {
          type: "function_call_output",
          call_id: item.call_id,
          output: JSON.stringify(result),
        },
      });
    }

    if (items.some((item) => item.type === "function_call")) {
      this.sendEvent({ type: "response.create" });
    }
  }
}
