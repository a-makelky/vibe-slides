<script setup lang="ts">
withDefaults(
  defineProps<{
    label: string;
    value?: string;
    tone?: "neutral" | "accent" | "dark";
  }>(),
  {
    value: "",
    tone: "neutral",
  },
);
</script>

<template>
  <div class="signal-pill" :data-tone="tone">
    <span>{{ label }}</span>
    <strong v-if="value">{{ value }}</strong>
  </div>
</template>

<style scoped>
.signal-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.55rem;
  padding: 0.52rem 0.8rem;
  border: 1px solid var(--vs-color-border);
  border-radius: 999px;
  background: rgba(255, 255, 255, 0.72);
  color: var(--vs-color-text);
  font-size: 0.82rem;
  line-height: 1;
}

.signal-pill strong {
  font-weight: 700;
}

.signal-pill[data-tone="accent"] {
  background: rgba(45, 212, 191, 0.14);
  color: var(--vs-color-navy);
  border-color: rgba(45, 212, 191, 0.36);
}

.signal-pill[data-tone="dark"] {
  background: var(--vs-color-navy);
  color: var(--vs-color-text-inverse);
  border-color: transparent;
}
</style>

