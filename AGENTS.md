# AGENTS.md — H5 动画工坊（项目通用说明）

本文件写给在此项目中工作的 AI 编码代理和开发者，描述项目全貌、硬性约定、验证与发布流程。

## 1. 项目定位

**H5 动画工坊**是一个只做「翻页 H5 动画」的可视化编辑器：在 375×738 画布上放置文字 / 图片 / 形状 / 组合，设置入场动画，预览翻页效果，并导出单文件 HTML、ZIP 静态站点、源数据 JSON 或整份长图。

- 技术栈：React 18 + Vite 5 + TypeScript + antd 5 + zustand + jszip + idb-keyval + pako + **Tauri 2 (Rust + WebView2)**
- 数据模型：`Work → Page → Layer`，图层用**绝对坐标**（组合内子元素用相对坐标），`zIndex` 控制叠放顺序，`rotation` 为顺时针角度
- 渲染统一：`src/render/html.ts` 生成的作品 HTML/CSS 被**编辑器画布、预览、导出 HTML/ZIP** 共用；`src/render/longImage.ts` 用 Canvas 2D 独立重绘长图
- 路由：hash 路由（`#/`、`#/studio/<id>`、`#/preview/<id>`、`#/assets`），无 react-router

## 2. 两套工作副本

| 位置 | 用途 | 内容差异 |
|---|---|---|
| `D:\MoreInfo\study\h5动画工坊\h5-anim-studio-tauri` | **本地完整版（Tauri 2）**，打包便携 exe 到 `D:\Softwares\h5` | 含示例作品（`builtinWork.ts` / `builtinWork2.ts`）、内置素材（`public/studio-assets/`）、`exports/` 作品 JSON |
| `D:\MoreInfo\study\github\h5-anim-studio` | **GitHub 开源版（Tauri 2）**（`main` 分支） | **不含任何示例作品、图片/音频素材或 API Key**（仅保留 `build/icon.png` 图标与 `public/vendor/` wasm） |

约定：通用功能两边保持同步；示例作品、素材、本地复刻脚本与任何密钥**绝不提交到 GitHub**。

## 3. 目录结构

```
src-tauri/
├── Cargo.toml         Rust 依赖与 release 瘦身配置（opt-level=s, lto, strip）
├── tauri.conf.json    Tauri 2 配置（identifier: com.h5studio.desktop, CSP 支持 blob:）
├── capabilities/      Tauri 权限配置
├── icons/             多尺寸应用图标
└── src/
    ├── main.rs        启动入口
    ├── lib.rs         IPC 命令注册、窗口创建、导航白名单、app_read_builtin / app_save_file
    ├── workspace.rs   工作区安全读写（safe_path 防穿越、.tmp 原子覆盖）
    └── ai_image.rs    AI 生图后端代理（5 大协议：openai/gemini/dashscope/jimeng/bfl）

src/
├── types.ts           Work / Page / Layer / AssetFolder(含 kind) / GlobalAsset
├── store.ts           zustand 编辑器状态：work、pageIndex、selectedIds、undo/redo、commit
├── actions.ts         语义操作：图层增删改、对齐、层级、成组/解组、页面增删复制
├── sanitize.ts        导入与渲染数据清洗（safePaint / sanitizeTextHtml / sanitizeWork）
├── db.ts              双后端存储：Tauri 工作区文件 / 浏览器 IndexedDB
├── desktop.ts         Tauri 2 桥接封装
├── ai-image.ts        AI 生图前端类型、5 大协议预设、8 大快捷平台模板与 IPC 封装
├── assets-global.ts   通用素材库：图片/音频分类夹分离、防跨类型移动、复制进作品
├── assets-library.ts  作品素材库
├── pages/
│   ├── Studio.tsx          编辑器主界面
│   ├── WorksList.tsx       首页作品列表
│   ├── AssetsManager.tsx   通用素材管理页（图片/音频分离 + AI 生图/设置）
│   └── Preview.tsx         播放预览页（内联脚本转 blob: URL 以兼容 Tauri CSP）
├── studio/
│   ├── Canvas.tsx          画布交互
│   ├── Inspector.tsx       右栏属性面板（递归查找组合内子元素）
│   ├── AssetsPanel.tsx     编辑器内素材面板（含 AI 生图并直插当前页）
│   ├── AiSettingsModal.tsx AI 多预设配置弹窗（展示本机 ai-config.json 真实路径）
│   ├── AiGenerateModal.tsx 文生图 / 参考图生图 / 透明 PNG 开关 / 直插画布
│   └── ...
└── render/
    ├── html.ts / css.ts / build.ts / exportZip.ts / longImage.ts
```

## 4. 常用命令

```bash
npm run dev                         # 前端开发服务（开源版 5173；本地版 5180）
npm run typecheck                   # tsc --noEmit
npm run build                       # vite build → dist/
cd src-tauri && cargo test --lib    # Rust 单元测试（工作区安全 + AI 协议构造/响应判定）
npm run tauri:dev                   # Tauri 桌面开发窗口
npm run tauri:build                 # 打包安装包与可执行文件
npx tauri build --no-bundle         # 仅编译单文件 exe（src-tauri/target/release/h5_anim_studio.exe）
```

## 5. 核心约定与不变量

- 写入作品数据必须走 `store.commit((w) => { ... })`，保证撤销/重做与 500ms 防抖保存。
- 修改样式/数据类型时同步：`types.ts → sanitize.ts → render/html.ts → render/longImage.ts → studio/Inspector.tsx`。
- **图片与音频分类夹严格分离**：`AssetFolder.kind?: "image" | "audio"`（缺省按 `"image"` 兼容旧数据），禁止跨类型移动/上传。
- **AI 生图安全**：API Key 仅保存在本机 `%APPDATA%\h5-anim-studio\ai-config.json`（支持 `env:VAR_NAME`），严禁写入代码/文档/Git；所有 AI 请求走 Rust 侧。
- **预览页 CSP**：Tauri 2 会向 `script-src` 自动追加 SHA-256 hash 禁用 `'unsafe-inline'`，因此 `Preview.tsx` 将预览脚本转为 `blob:` URL，`tauri.conf.json` 保留 `script-src 'self' 'wasm-unsafe-eval' blob:`。
- **测试隔离**：自动化测试必须使用临时 `H5_WORKSPACE` / `H5_SAVE_DIR`，结束后确保恢复 `%APPDATA%\h5-anim-studio\workspace.json`。

## 6. 交付与验收

- 每次改动至少跑：`npm run typecheck`、`npm run build`、`cargo test --lib`。
- GitHub 提交前必须确认不含 `public/studio-assets/`、`builtinWork*`、`exports/`、`ai-config.json`、`workspace.json` 及任何 API Key。
