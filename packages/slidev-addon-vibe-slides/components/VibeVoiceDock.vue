<script setup lang="ts">
import { useNav } from "@slidev/client";
import { computed, onBeforeUnmount, onMounted, ref, watch } from "vue";

interface DockSnapshot {
  deckTitle: string;
  mode: string;
  presenter: {
    currentSlideIndex: number;
    totalSlides: number;
    canGoPrevious: boolean;
    canGoNext: boolean;
    lastCommand?: string;
  };
}

type PresenterAction = "next" | "previous" | "go_to_slide";

function resolveApiBase(): string {
  if (typeof window === "undefined") {
    return "http://127.0.0.1:8787";
  }

  const globalBase = (window as Window & { __VIBE_SLIDES_API_BASE__?: string }).__VIBE_SLIDES_API_BASE__;

  if (globalBase) {
    return globalBase;
  }

  const storedBase = window.localStorage.getItem("vibe-slides-api-base");

  if (storedBase) {
    return storedBase;
  }

  return "http://127.0.0.1:8787";
}

const apiBase = resolveApiBase();
const nav = useNav();
const status = ref<"connecting" | "online" | "offline">("connecting");
const snapshot = ref<DockSnapshot | null>(null);
const syncingFromServer = ref(false);
let pollHandle: number | undefined;

const caption = computed(() => {
  if (!snapshot.value) {
    return "waiting for local control plane";
  }

  return `slide ${snapshot.value.presenter.currentSlideIndex} of ${snapshot.value.presenter.totalSlides}`;
});

const routeLabel = computed(() => (nav.isPresenter.value ? "presenter" : "deck"));

async function refreshSnapshot(): Promise<void> {
  try {
    const response = await fetch(`${apiBase}/api/studio/snapshot`);

    if (!response.ok) {
      throw new Error(`Request failed: ${response.status}`);
    }

    const body = (await response.json()) as { snapshot: DockSnapshot };
    snapshot.value = body.snapshot;
    status.value = "online";
  } catch {
    status.value = "offline";
  }
}

async function sendPresenterCommand(action: PresenterAction, slideIndex?: number): Promise<void> {
  try {
    const response = await fetch(`${apiBase}/api/presenter/command`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
      },
      body: JSON.stringify({
        command: {
          action,
          slideIndex,
          source: "ui",
          reason: "Presenter route control from the Slidev dock.",
        },
      }),
    });

    if (!response.ok) {
      throw new Error(`Request failed: ${response.status}`);
    }

    const body = (await response.json()) as { snapshot: DockSnapshot };
    snapshot.value = body.snapshot;
    await syncToServerSlide();
  } catch {
    status.value = "offline";
  }
}

async function syncToServerSlide(): Promise<void> {
  const targetSlide = snapshot.value?.presenter.currentSlideIndex;

  if (!targetSlide || targetSlide === nav.currentSlideNo.value) {
    return;
  }

  syncingFromServer.value = true;

  try {
    await nav.go(targetSlide);
  } finally {
    window.setTimeout(() => {
      syncingFromServer.value = false;
    }, 80);
  }
}

watch(
  () => snapshot.value?.presenter.currentSlideIndex,
  () => {
    void syncToServerSlide();
  },
);

watch(
  () => nav.currentSlideNo.value,
  async (currentSlideNo) => {
    if (!snapshot.value || syncingFromServer.value || currentSlideNo === snapshot.value.presenter.currentSlideIndex) {
      return;
    }

    try {
      await fetch(`${apiBase}/api/presenter/command`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
        },
        body: JSON.stringify({
          command: {
            action: "go_to_slide",
            slideIndex: currentSlideNo,
            source: "system",
            reason: "Sync local presenter route back to the control plane.",
          },
        }),
      });
      await refreshSnapshot();
    } catch {
      status.value = "offline";
    }
  },
);

onMounted(() => {
  void refreshSnapshot();
  pollHandle = window.setInterval(() => {
    void refreshSnapshot();
  }, 2500);
});

onBeforeUnmount(() => {
  if (pollHandle) {
    window.clearInterval(pollHandle);
  }
});
</script>

<template>
  <aside class="voice-dock" :data-status="status">
    <div class="pulse" />
    <div class="copy">
      <p>voice session</p>
      <strong>{{ snapshot?.deckTitle ?? "vibe-slides" }}</strong>
      <span>{{ caption }}</span>
      <small v-if="snapshot?.presenter.lastCommand">{{ snapshot.presenter.lastCommand }}</small>
    </div>
    <div class="controls">
      <button
        class="nav-button"
        type="button"
        :disabled="!snapshot?.presenter.canGoPrevious"
        @click="sendPresenterCommand('previous')"
      >
        Prev
      </button>
      <button
        class="nav-button"
        type="button"
        :disabled="!snapshot?.presenter.canGoNext"
        @click="sendPresenterCommand('next')"
      >
        Next
      </button>
    </div>
    <div class="meta">
      <span>{{ routeLabel }}</span>
    </div>
  </aside>
</template>

<style scoped>
.voice-dock {
  display: flex;
  align-items: center;
  gap: 0.9rem;
  min-width: 20rem;
  padding: 0.8rem 1rem;
  border: 1px solid rgba(45, 212, 191, 0.25);
  border-radius: 1.15rem;
  background: rgba(0, 9, 87, 0.86);
  color: #ffffff;
  backdrop-filter: blur(16px);
  box-shadow: 0 16px 40px rgba(0, 9, 87, 0.22);
}

.voice-dock[data-status="offline"] {
  border-color: rgba(255, 255, 255, 0.18);
}

.copy {
  display: grid;
  gap: 0.12rem;
  min-width: 0;
}

.pulse {
  flex: none;
  width: 0.8rem;
  height: 0.8rem;
  border-radius: 999px;
  background: #2dd4bf;
  box-shadow: 0 0 0 0 rgba(45, 212, 191, 0.6);
  animation: ping 1.8s infinite;
}

.voice-dock[data-status="offline"] .pulse {
  background: rgba(255, 255, 255, 0.55);
  box-shadow: none;
  animation: none;
}

p,
strong,
span,
small,
button {
  margin: 0;
  line-height: 1.15;
}

p {
  font-size: 0.68rem;
  letter-spacing: 0.14em;
  text-transform: uppercase;
  color: rgba(255, 255, 255, 0.72);
}

strong {
  font-size: 0.86rem;
  font-weight: 700;
}

span,
small {
  color: rgba(255, 255, 255, 0.72);
}

span {
  font-size: 0.74rem;
}

small {
  max-width: 18rem;
  font-size: 0.68rem;
}

.controls {
  display: flex;
  gap: 0.45rem;
}

.nav-button {
  appearance: none;
  border: 1px solid rgba(45, 212, 191, 0.3);
  border-radius: 999px;
  background: rgba(45, 212, 191, 0.12);
  color: #ffffff;
  cursor: pointer;
  padding: 0.42rem 0.68rem;
  font-size: 0.72rem;
}

.nav-button:disabled {
  cursor: not-allowed;
  opacity: 0.4;
}

.meta {
  margin-left: auto;
  align-self: flex-start;
}

.meta span {
  display: inline-flex;
  padding: 0.36rem 0.58rem;
  border-radius: 999px;
  background: rgba(45, 212, 191, 0.16);
  color: #ffffff;
  font-size: 0.7rem;
  text-transform: uppercase;
  letter-spacing: 0.12em;
}

@keyframes ping {
  0% {
    box-shadow: 0 0 0 0 rgba(45, 212, 191, 0.5);
  }

  70% {
    box-shadow: 0 0 0 12px rgba(45, 212, 191, 0);
  }

  100% {
    box-shadow: 0 0 0 0 rgba(45, 212, 191, 0);
  }
}
</style>
