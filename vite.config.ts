import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // 相对路径：既能在子目录部署，也能被 Electron 用 file:// 直接打开
  base: "./",
  build: {
    outDir: "dist",
    assetsDir: "assets",
    chunkSizeWarningLimit: 2000,
  },
  server: {
    port: 5173,
    host: "127.0.0.1",
  },
});
