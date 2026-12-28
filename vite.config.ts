import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

export default defineConfig({
  plugins: [react()],
  // 相对路径：既能在子目录部署，也能被 Tauri 桌面壳直接加载
  base: "./",
  build: {
    outDir: "dist",
    assetsDir: "assets",
    chunkSizeWarningLimit: 2000,
  },
  server: {
    port: 5173,
    host: "127.0.0.1",
    watch: {
      // 忽略 Tauri Rust 编译目录，避免并发构建时触发 EBUSY 或无意义重载
      ignored: ["**/src-tauri/**"],
    },
  },
});
