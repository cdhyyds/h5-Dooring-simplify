# AGENTS.md — H5 动画工坊（项目通用说明）

本文件写给在此项目中工作的 AI 编码代理和开发者，描述项目全貌、硬性约定、验证与发布流程。开始改动前先读完本文件。

## 1. 项目定位

**H5 动画工坊**是一个只做「翻页 H5 动画」的可视化编辑器：在 375×738 画布上放置文字 / 图片 / 形状 / 组合，设置入场动画，预览翻页效果，并导出单文件 HTML、ZIP 静态站点、源数据 JSON 或整份长图。

- 技术栈：React 18 + Vite 5 + TypeScript + antd 5 + zustand + jszip + idb-keyval + pako + Electron 28
- 数据模型：`Work → Page → Layer`，图层用**绝对坐标**（组合内子元素用相对坐标），`zIndex` 控制叠放顺序，`rotation` 为顺时针角度
- 渲染统一：`src/render/html.ts` 生成的作品 HTML/CSS 被**编辑器画布、预览、导出 HTML/ZIP** 共用；`src/render/longImage.ts` 用 Canvas 2D 独立重绘长图
- 路由：hash 路由（`#/`、`#/studio/<id>`、`#/preview/<id>`、`#/assets`），无 react-router
- 原版 h5-Dooring（h5-Dooring-master）已删除，构建与运行**完全不依赖它**

## 2. 两套工作副本（重点）

| 位置 | 用途 | 内容差异 |
|---|---|---|
| `D:\MoreInfo\study\h5动画工坊\h5-Dooring-simplify` | **本地完整版**，打包本地便携 exe 到 `D:\Softwares\h5` | 含示例作品（`builtinWork.ts` / `builtinWork2.ts`）、用户抠图与生成素材（`public/studio-assets/img`）、`exports/` 作品 JSON |
| `D:\MoreInfo\study\github\h5-anim-studio` | **GitHub 开源版**（remote：`https://github.com/cdhyyds/h5-Dooring-simplify.git`，分支 `main`） | **不含任何示例作品和图片素材**（仅保留 `build/icon.png` 图标）；Release 附件只放 exe，不附图片素材 |

约定：

- 通用功能（素材夹、画布交互、渲染、导出、安全加固等）两边保持同步；素材、示例作品、复刻相关脚本只保留在本地完整版，**绝不提交到 GitHub**。
- 两份项目的 `README.md` / `README.en.md` 同步维护，新增功能要补中英文说明。
- 本地完整版和 GitHub 干净版版本号尽量对齐（当前 1.4.0），但 exe 内容不同：本地版带内置素材/作品，开源干净版首次启动为空白。

## 3. 目录结构

```
electron/
├── main.cjs          Electron 主进程：窗口、工作区初始化、IPC、安全策略
├── preload.cjs       contextBridge 暴露给页面的存储/保存/读取内置资源 API
└── workspace.cjs     工作区文件读写（纯 Node，可单测）

src/
├── types.ts          Work / Page / Layer / TextProps / ImageProps / ShapeProps / AssetFolder / GlobalAsset
├── store.ts          zustand 编辑器状态：work、pageIndex、selectedIds、zoom/fitScale、undo/redo、commit
├── actions.ts        语义操作：图层增删改、对齐、层级、成组/解组、页面增删复制、更新动画等
├── factory.ts        创建作品/文字/图片/形状以及图形预设（SHAPE_PRESETS）
├── sanitize.ts       导入与渲染数据清洗：颜色/渐变 safePaint、HTML 白名单、id、数值、素材引用
├── db.ts             存储抽象：桌面端写工作区文件，浏览器端写 IndexedDB
├── desktop.ts        window.desktop 类型
├── assets.ts         素材 URL、MIME、内置资源读取
├── assets-global.ts  通用素材库：种子/升级、素材夹 CRUD、归类、复制到作品、旧 builtin 引用迁移
├── assets-library.ts 作品素材库：上传、素材夹、删除检查引用
├── text-content.ts   文本 HTML ↔ 纯文本、测量
├── styles.css        全局样式（编辑器、面板、素材管理页）
├── data/
│   ├── animations.ts 7 种入场动画关键帧与 CSS 生成（label 为中文）
│   ├── fonts.ts      内置黑体/宋体 + 导入字体
│   ├── builtinAssets.ts 本地完整版：内置通用素材清单（path/name/title/category/addedIn）
│   ├── builtinMusic.ts   音乐清单
│   ├── builtinWork.ts    本地完整版：18 页复刻作品
│   └── builtinWork2.ts   本地完整版：10 页手工复刻作品（P9–P18）
├── pages/
│   ├── Studio.tsx          编辑器主界面（三栏布局、工具栏、导出菜单）
│   ├── WorksList.tsx       首页作品列表、导入/导出/数据目录、示例作品播种
│   ├── AssetsManager.tsx   通用素材管理页（上传/搜索/素材夹/删除/试听）
│   └── Preview.tsx         播放预览页
├── studio/
│   ├── Canvas.tsx          画布：拖动/缩放/旋转/吸附/缩放平移/定位图层/选中框
│   ├── Inspector.tsx       右栏属性面板（位置、样式、PaintPicker、动画、旋转）
│   ├── LayerTree.tsx       图层列表（显隐、锁定、定位、多选、拖拽排序、成组/解组）
│   ├── LeftPanels.tsx      左栏：页面缩略图/添加元素/图形预设/字体
│   ├── AssetsPanel.tsx     编辑器内素材面板（作品素材 + 通用素材 + 素材夹）
│   ├── LongImageModal.tsx  长图预览与导出弹窗（间距/倍率/PNG·JPG）
│   ├── useLocalAssets.ts   本地素材 objectURL 缓存与回收
│   └── viewEvents.ts       跨面板自定义事件（定位图层/缩放/复位）
└── render/
    ├── html.ts        作品 → HTML/CSS（页面、图层、文字、形状 SVG、渐变文字）
    ├── longImage.ts   长图 Canvas 渲染与导出 Blob
    ├── exportZip.ts   buildWorkBundle / materialize / restore / 导出 ZIP·JSON
    ├── build.ts       导出静态站点构建（含字体子集化）
    └── fonts/导出相关辅助
```

其他：`src/render/exportZip.ts`、`src/font-subset.ts`、`src/fonts-boot.ts`、`public/vendor/`（harfbuzz/wawoff2 wasm，字体子集化用）、`scripts/serve-lan.mjs`（局域网预览）。

## 4. 常用命令

在对应项目根目录执行：

```bash
npm run dev          # 开发服务（本地完整版 127.0.0.1:5180；GitHub 干净版 127.0.0.1:5173）
npm run typecheck    # tsc --noEmit
npm run build        # vite build → dist/
npm run electron:start  # 直接用 dist 启动 Electron
npm run electron:dev    # build + Electron
npm run electron:watch  # Electron 加载 dev server（本地版指向 5180）
node scripts/e2e-check.mjs   # 干净仓库的 28 步全功能页面回归（Electron + Playwright）
```

安装依赖慢时 Electron 下载需设置：`ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/`。

## 5. 核心约定与不变量

### 数据与状态
- 所有会写入作品数据的改动必须走 `store.commit((w) => { ... })`，保证撤销/重做和自动保存（500ms 防抖）生效；不要直接改 `work` 对象。
- 图层坐标是绝对坐标；组合子元素 `x/y` 相对父组合原点；成组/解组、拖拽跨层级时要做坐标换算并 `normalizeZ`，避免同级 z 重复。
- 修改样式/数据类型时同步更新：`types.ts` → `sanitize.ts` → `render/html.ts` → `render/longImage.ts` → `studio/Inspector.tsx`。画布、预览、导出 HTML、长图四端表现必须一致。
- 文字渐变用 `background-clip:text`（导出 HTML）；形状多边形的渐变用 SVG `<linearGradient>`；长图用 Canvas `createLinearGradient`。
- 长图最大边长 `MAX_DIM = 32000`；导出前弹窗可调页间距（0 无缝）、1x/2x、PNG/JPG。
- 图层最小尺寸：形状 1px，其余 4px；旋转按中心点，Shift 15° 吸附；缩放要按旋转后的坐标系计算。

### 素材
- 作品素材：`work.assets` + `work.assetFolders`，Blob 独立；删除前用 `countRefsInWork` 检查是否被画布/背景/音乐引用。
- 通用素材：全局清单 `global-assets` + 文件夹清单 `global-asset-folders`（桌面端文件 `index/global-assets.json`、`index/global-asset-folders.json`）。默认分类夹：背景 / 装饰 / 卡片与二维码 / 插画 / 图标 / 截图（id 固定 `gfolder_builtin_<i>`）。
- 内置素材升级用版本号：`src/assets-global.ts` 的 `BUNDLED_VERSION`（当前 3）；`builtinAssets.ts` 中每条有 `category` 和 `addedIn`（1=最早内置，2=抠图，3=AI 生成素材）。老工作区升级时只补 `addedIn > 1 && addedIn > version` 的条目，不能重复导入；用户改名/删除过的分类夹不要重复补建。
- 从通用素材复制进作品是**复制 Blob + 新 id**，不是引用；导出 JSON 时才 base64 内嵌作品素材（`__bundle.assets`）。
- 本地完整版把随应用打包的图片放 `public/studio-assets/img/`，由 Electron 主进程 `app:readBuiltin` 读取（file:// 下 fetch 不可用）；生成/抠图素材不进 GitHub。

### 安全与健壮性
- `sanitize.ts` 是数据入口防线：`safeColor` / `safePaint` 只允许合法颜色或规范 `linear-gradient(...)`；文本 HTML 用 `sanitizeTextHtml` 白名单；导入 JSON 必须走 `sanitizeWork()`，限制页面/图层/素材数量与 id 格式，禁止任意路径。
- Electron：保持 `contextIsolation: true`、`nodeIntegration: false`；禁止 webview；`will-navigate` 拦截导航；`shell.openExternal` 只放行 http/https；`app:saveFile` 只接受 basename；`app:readBuiltin` 必须做路径归属检查。
- 不要在前端代码、README、commit 里写入任何 API Key/密钥。AI 生图使用环境变量传 Key。

### 存储与迁移
- `db.ts` 双后端：存在 `window.desktop.storage` 时写工作区文件，否则写浏览器 IndexedDB，业务层只调用同一套函数。
- 桌面版默认工作区自动使用 `文档\H5动画工坊`：存在即用，不存在创建，不弹目录选择；`%APPDATA%\h5-anim-studio\workspace.json` 记录上次目录（失效才回退默认）。
- `H5_WORKSPACE=<目录>`：测试/部署指定工作区；`H5_SAVE_DIR=<目录>`：测试跳过另存为对话框。**只用于测试，测试结束必须清理/恢复**。
- 测试后务必把 `%APPDATA%\h5-anim-studio\workspace.json` 恢复为：
  `{"root": "C:\\Users\\MR\\Documents\\H5动画工坊"}`，否则用户下次启动会打开测试临时目录。
- 浏览器模式作品只在当前浏览器 IndexedDB；本地完整版作品同步用 `exports/*.json`，源码仓库不提交这些文件。

## 6. 打包与发布

### 本机 Electron 打包（Windows 无管理员权限/无开发者模式，不能直接跑完整 electron-builder 打包）
1. `npm run build`
2. `rm -rf release/win-unpacked && ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npx electron-builder --win --x64 --dir`
3. 用 electron-builder 缓存里的 rcedit 写图标/版本：
   `%LOCALAPPDATA%\electron-builder\Cache\winCodeSign\rcedit-x64.exe release/win-unpacked/H5动画工坊.exe --set-icon build/icon.ico --set-file-version <ver> --set-product-version <ver> --set-version-string ProductName H5动画工坊 ...`
4. `rm -rf release-out && ELECTRON_MIRROR=https://npmmirror.com/mirrors/electron/ npx electron-builder --prepackaged release/win-unpacked --win nsis portable --config.directories.output=release-out`
5. 本地完整版：只把便携版复制到 `D:\Softwares\h5\H5动画工坊 <ver>.exe`，删除旧版本（用户只要便携版）。
6. `package.json` 的 `build.win.signAndEditExecutable` 保持 `false`。

### GitHub 发布（只有用户明确要求时才推）
- 在 `D:\MoreInfo\study\github\h5-anim-studio` 修改/构建/提交 main，再 `git tag v<ver>` 推送。
- Release 附件命名为 `H5AnimStudio-<ver>-Portable.exe`、`H5AnimStudio-<ver>-Setup.exe`；**不要上传图片素材/示例作品压缩包**。
- gh CLI 已登录 `cdhyyds`；推送偶发 `Connection was reset`，重试 `git push` 即可，确认 `origin/main` 同步。
- 注意干净仓库的 `node_modules` 是本地符号链接，项目目录移动后若链接失效需重新指向/安装依赖后再构建。

## 7. 测试与验收

- 每次改动至少跑：`npm run typecheck`、`npm run build`；涉及通用功能跑干净仓库 `node scripts/e2e-check.mjs`（28 步必须全过、0 console 错误）。
- 涉及 Electron/打包行为，用 `playwright-core` 的 `_electron.launch` 驱动 `release/win-unpacked/H5动画工坊.exe`，设置临时 `H5_WORKSPACE` / `H5_SAVE_DIR` 做冒烟；不要把测试数据写到真实 `Documents\H5动画工坊`。
- 内置浏览器（IAB）自动化注意：`tab.evaluate` 不等待 async 返回值、参数传递不可靠（用 `window.__xxx` 全局+轮询）；rAF 容易冻结、定时器被节流；不支持 `setInputFiles` 上传；测试后恢复 `tab.setViewportSize({width:1280,height:720})`。复杂流程优先用 Electron + Playwright。
- 用户要求「通过平台操作」的复刻/编辑任务，必须用 UI 操作（IAB 或 Electron 界面）完成，不要直接脚本改 JSON 冒充操作；导出可借助 `window.__studio.buildWorkBundle` + 本地接收器落盘。
- 交付前如实报告验证结果；如果某一步没验证或被跳过要明确说明。

## 8. 沟通与风格

- 用户使用中文，回复用简体中文，直接给结论和可执行信息；界面文案、注释保持中文。
- 保持周边代码风格：函数式 React 组件、zustand hooks、antd 组件、CSS 类前缀 `.st-`（编辑器）/`.am-`（素材管理页）/`.asset-`（素材网格）。
- 不主动重构大面积无关代码；删功能时连同样式、类型、README 一起清干净。
- 生成素材、导入素材等外部资源默认放用户本地 Downloads 对应目录或本地完整版 `public/studio-assets`，不要误提交到开源仓库。