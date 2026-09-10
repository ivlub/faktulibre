import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// The production build lands in the backend's static folder, so FastAPI serves
// the SPA and the API from a single origin (and a single container port).
export default defineConfig({
  plugins: [react()],
  build: {
    outDir: "../backend/app/static",
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      "/api": { target: "http://127.0.0.1:8000", changeOrigin: true },
    },
  },
});
