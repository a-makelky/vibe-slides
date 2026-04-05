<script setup lang="ts">
defineProps<{
  label: string;
  value: number;
}>();
</script>

<template>
  <div class="meter-strip">
    <div class="row">
      <span>{{ label }}</span>
      <strong>{{ Math.round(value * 100) }}%</strong>
    </div>
    <div class="track">
      <div class="fill" :style="{ width: `${Math.max(6, value * 100)}%` }" />
    </div>
  </div>
</template>

<style scoped>
.meter-strip {
  display: grid;
  gap: 0.45rem;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 1rem;
  font-size: 0.88rem;
}

.row span {
  color: var(--vs-color-text-muted);
}

.row strong {
  color: var(--vs-color-navy);
}

.track {
  position: relative;
  height: 0.45rem;
  overflow: hidden;
  border-radius: 999px;
  background: rgba(52, 76, 183, 0.12);
}

.fill {
  height: 100%;
  border-radius: inherit;
  background: linear-gradient(90deg, var(--vs-color-light-blue), var(--vs-color-accent));
}
</style>
