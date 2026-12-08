import React from "react";
import { createRoot } from "react-dom/client";
import { App as AntApp, ConfigProvider } from "antd";
import zhCN from "antd/locale/zh_CN";
import App from "./App";
import ErrorBoundary from "./ErrorBoundary";
import { useEditor } from "./store";
import { buildSite } from "./render/build";
import { buildWorkBundle, materializeWorkAssets, restoreWorkBundle } from "./render/exportZip";
import JSZip from "jszip";
import { putWork } from "./db";
import { STAGE_CSS } from "./render/css";
import { initImportedFonts, importFontFile, deleteImportedFont } from "./fonts-boot";
import "./styles.css";

// 调试钩子：控制台可用 __studio.buildSite(work) / __studio.store 做导出校验
if (import.meta.env.DEV) {
  (window as any).__studio = {
    store: useEditor,
    buildSite,
    buildWorkBundle,
    materializeWorkAssets,
    restoreWorkBundle,
    putWork,
    JSZip,
    importFontFile,
    deleteImportedFont,
  };
}

// 画布/缩略图共用的元素级样式，挂到全局只注入一次
const stageStyle = document.createElement("style");
stageStyle.setAttribute("data-studio", "stage");
stageStyle.textContent = STAGE_CSS;
document.head.appendChild(stageStyle);

function render() {
  createRoot(document.getElementById("root")!).render(
    <ConfigProvider
      locale={zhCN}
      button={{ autoInsertSpace: false }}
      theme={{
        token: {
          colorPrimary: "#2563eb",
          borderRadius: 8,
          fontSize: 13,
          // 关掉组件进出场动画：面板/弹层秒开，低配机和窗口被遮挡时也不会卡住
          motion: false,
        },
      }}
    >
      <AntApp>
        <ErrorBoundary>
          <App />
        </ErrorBoundary>
      </AntApp>
    </ConfigProvider>
  );
}

// 先把已导入的字体注册进运行时（@font-face），再渲染，避免首屏字体跳变
initImportedFonts()
  .catch((e) => console.warn("导入字体初始化失败", e))
  .finally(render);
