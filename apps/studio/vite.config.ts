import { fileURLToPath, URL } from "node:url";
import { defineConfig } from "vite";
import vue from "@vitejs/plugin-vue";

export default defineConfig({
  envDir: fileURLToPath(new URL("../../", import.meta.url)),
  plugins: [vue()],
  resolve: {
    alias: {
      "@vibe-slides/brand": fileURLToPath(new URL("../../packages/brand/src/index.ts", import.meta.url)),
      "@vibe-slides/sdk": fileURLToPath(new URL("../../packages/sdk/src/index.ts", import.meta.url)),
      "@vibe-slides/ui": fileURLToPath(new URL("../../packages/ui/src/index.ts", import.meta.url)),
      "@vibe-slides/deck-engine": fileURLToPath(new URL("../../packages/deck-engine/src/index.ts", import.meta.url)),
      "@vibe-slides/realtime-browser": fileURLToPath(new URL("../../packages/realtime-browser/src/index.ts", import.meta.url)),
      "@vibe-slides/realtime-server": fileURLToPath(new URL("../../packages/realtime-server/src/index.ts", import.meta.url)),
    },
  },
});
