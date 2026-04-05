<script setup lang="ts">
defineProps<{
  eyebrow?: string;
  title: string;
  body?: string;
}>();
</script>

<template>
  <header class="section-header">
    <p v-if="eyebrow" class="eyebrow">{{ eyebrow }}</p>
    <h2>{{ title }}</h2>
    <p v-if="body" class="body">{{ body }}</p>
  </header>
</template>

<style scoped>
.section-header {
  display: grid;
  gap: 0.45rem;
}

.eyebrow {
  margin: 0;
  font-size: 0.76rem;
  font-weight: 700;
  letter-spacing: 0.18em;
  text-transform: uppercase;
  color: var(--vs-color-accent);
}

h2 {
  margin: 0;
  font-family: var(--vs-font-display);
  font-size: clamp(1.4rem, 2vw, 2rem);
  line-height: 0.98;
  letter-spacing: -0.04em;
  color: var(--vs-color-navy);
}

.body {
  margin: 0;
  max-width: 42ch;
  color: var(--vs-color-text-muted);
  line-height: 1.5;
}
</style>

