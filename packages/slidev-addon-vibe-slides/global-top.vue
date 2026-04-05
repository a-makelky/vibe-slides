<script setup lang="ts">
import VibeVoiceDock from "./components/VibeVoiceDock.vue";
</script>

<template>
  <div class="vibe-global-top">
    <VibeVoiceDock />
  </div>
</template>

<style scoped>
.vibe-global-top {
  position: fixed;
  top: 1rem;
  right: 1rem;
  z-index: 30;
}
</style>

