import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  build: {
    target: "es2022",
    cssCodeSplit: true,
    chunkSizeWarningLimit: 750,
    rollupOptions: {
      output: {
        manualChunks(id) {
          if (!id.includes("node_modules")) return undefined;
          if (id.includes("/three/")) return "vendor-three";
          if (id.includes("postprocessing")) return "vendor-postprocessing";
          if (
            id.includes("@react-three") ||
            id.includes("three-stdlib") ||
            id.includes("troika-") ||
            id.includes("camera-controls") ||
            id.includes("maath") ||
            id.includes("suspend-react")
          ) {
            return "vendor-r3f";
          }
          if (
            id.includes("/react/") ||
            id.includes("/react-dom/") ||
            id.includes("/scheduler/")
          ) {
            return "vendor-react";
          }
          if (id.includes("/zustand/")) return "vendor-state";
          return undefined;
        },
      },
    },
  },
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: process.env.TWIN_API_URL ?? "http://127.0.0.1:8000",
        changeOrigin: true,
        ws: true,
      },
      "/ws": {
        target: (process.env.TWIN_API_URL ?? "http://127.0.0.1:8000").replace(
          /^http/,
          "ws",
        ),
        ws: true,
      },
    },
  },
});
