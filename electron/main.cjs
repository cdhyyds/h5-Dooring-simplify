// Electron 主进程：窗口 + 工作区（作品/素材/字体）文件存储
const { app, BrowserWindow, ipcMain, dialog, shell, Menu } = require("electron");
const path = require("node:path");
const fs = require("node:fs");
const ws = require("./workspace.cjs");

const DEV_URL_ARG = process.argv.find((a) => a.startsWith("--dev-url="));
const DEV_URL = DEV_URL_ARG ? DEV_URL_ARG.slice("--dev-url=".length) : "";

let win = null;
let root = null;

function configPath() {
  return path.join(app.getPath("userData"), "workspace.json");
}

function readConfig() {
  try {
    return JSON.parse(fs.readFileSync(configPath(), "utf8")) || {};
  } catch {
    return {};
  }
}

function writeConfig(cfg) {
  fs.mkdirSync(path.dirname(configPath()), { recursive: true });
  fs.writeFileSync(configPath(), JSON.stringify(cfg, null, 2));
}

function defaultRoot() {
  return path.join(app.getPath("documents"), "H5动画工坊");
}

async function pickDir(defaultPath) {
  const r = await dialog.showOpenDialog(win, {
    title: "选择数据目录",
    defaultPath,
    buttonLabel: "使用此目录",
    properties: ["openDirectory", "createDirectory"],
    message: "作品、素材、字体都会保存在这里；整个目录可以直接拷贝到别的电脑。",
  });
  if (r.canceled || !r.filePaths[0]) return null;
  return path.resolve(r.filePaths[0]);
}

function askNonEmpty(dir) {
  return (
    dialog.showMessageBoxSync(win, {
      type: "question",
      buttons: ["继续", "取消"],
      defaultId: 0,
      cancelId: 1,
      title: "目录不是空的",
      message: "这个目录里已经有其它文件",
      detail: `会直接在「${dir}」里创建 works / assets / fonts 等文件夹（不会删除原有文件）。`,
    }) === 0
  );
}

/** 首次启动：确定工作区（已配置则直接用，否则弹窗让用户选） */
async function resolveInitial() {
  if (root) return root;

  // 便于企业部署/自动化：H5_WORKSPACE 直接指定数据目录
  const envRoot = process.env.H5_WORKSPACE;
  if (envRoot) {
    const dir = path.resolve(envRoot);
    fs.mkdirSync(dir, { recursive: true });
    ws.init(dir);
    root = dir;
    writeConfig({ root });
    return root;
  }

  const cfg = readConfig();
  if (ws.isValidWorkspace(cfg.root)) {
    root = cfg.root;
    return root;
  }

  let dir = await pickDir(defaultRoot());
  if (!dir) {
    // 用户取消：退回到默认目录，避免应用没地方存数据
    dir = defaultRoot();
  }

  if (!ws.isValidWorkspace(dir) && !ws.isEmptyDir(dir)) {
    if (!askNonEmpty(dir)) {
      dir = defaultRoot();
    }
  }

  fs.mkdirSync(dir, { recursive: true });
  ws.init(dir);
  root = dir;
  writeConfig({ root });
  return root;
}

/** 更换工作区：已有工作区直接切换；否则把当前数据复制过去 */
async function chooseWorkspace() {
  const cur = await resolveInitial();
  const dir = await pickDir(cur);
  if (!dir) return null;
  if (dir === cur) return cur;

  if (ws.isValidWorkspace(dir)) {
    root = dir;
    writeConfig({ root });
    return root;
  }

  if (!ws.isEmptyDir(dir)) {
    const ok =
      dialog.showMessageBoxSync(win, {
        type: "question",
        buttons: ["复制并切换", "取消"],
        defaultId: 0,
        cancelId: 1,
        title: "目录不是空的",
        message: "要把当前数据复制到这个目录吗？",
        detail: "同名文件会被覆盖；原目录的数据会保留，可当作备份。",
      }) === 0;
    if (!ok) return null;
  }

  fs.mkdirSync(dir, { recursive: true });
  ws.init(dir);
  ws.copyInto(cur, dir);
  root = dir;
  writeConfig({ root });
  return root;
}

function registerIpc() {
  const withRoot = (fn) => async (_event, ...args) => {
    const r = await resolveInitial();
    return fn(r, ...args);
  };

  ipcMain.handle("app:readBuiltin", async (_e, rel) => {
    try {
      // 开发时 dist 在项目根目录；打包后 main.cjs 在 app.asar/electron 里，两者都是 ../dist
      const base = path.join(__dirname, "..", "dist");
      const p = path.resolve(base, String(rel).replace(/^\.?[\\/]+/, ""));
      if (p !== base && !p.startsWith(base + path.sep)) return null;
      return fs.readFileSync(p);
    } catch {
      return null;
    }
  });

  // 导出文件：桌面端弹「另存为」，避免浏览器下载在 Electron 里不稳定
  ipcMain.handle("app:saveFile", async (_e, defaultName, bytes) => {
    // 只取文件名，防止带上路径分隔符写出目录
    const name = path.basename(String(defaultName || "export")) || "export";
    const testDir = process.env.H5_SAVE_DIR;
    let target = "";
    if (testDir) {
      fs.mkdirSync(testDir, { recursive: true });
      target = path.join(testDir, name);
    } else {
      if (!win) return null;
      const r = await dialog.showSaveDialog(win, {
        title: "保存文件",
        defaultPath: path.join(app.getPath("downloads"), name),
        buttonLabel: "保存",
      });
      if (r.canceled || !r.filePath) return null;
      target = r.filePath;
    }
    fs.writeFileSync(target, Buffer.from(bytes));
    return target;
  });

  ipcMain.handle("ws:ensure", () => resolveInitial());
  ipcMain.handle("ws:current", () => resolveInitial());
  ipcMain.handle("ws:choose", () => chooseWorkspace());
  ipcMain.handle("ws:open", async () => {
    const r = await resolveInitial();
    await shell.openPath(r);
    return r;
  });
  ipcMain.handle("ws:list", withRoot((r, kind) => ws.list(r, String(kind))));
  ipcMain.handle("ws:readText", withRoot((r, rel) => ws.readText(r, String(rel))));
  ipcMain.handle("ws:writeText", withRoot((r, rel, text) => ws.writeText(r, String(rel), String(text))));
  ipcMain.handle("ws:readBinary", withRoot((r, rel) => ws.readBinary(r, String(rel))));
  ipcMain.handle("ws:writeBinary", withRoot((r, rel, bytes) => ws.writeBinary(r, String(rel), bytes)));
  ipcMain.handle("ws:remove", withRoot((r, rel) => ws.remove(r, String(rel))));
  ipcMain.handle("ws:exists", withRoot((r, rel) => ws.exists(r, String(rel))));
}

function createWindow() {
  win = new BrowserWindow({
    width: 1360,
    height: 880,
    minWidth: 1024,
    minHeight: 640,
    backgroundColor: "#f5f6f8",
    title: "H5 动画工坊",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  Menu.setApplicationMenu(null);

  // 外部链接只把 http/https 交给系统浏览器，file: 等协议一律不打开
  const openExternal = (url) => {
    if (!/^https?:\/\//i.test(String(url || ""))) return;
    shell.openExternal(url).catch(() => {});
  };
  win.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: "deny" };
  });
  // 应用本身只用 hash 路由，不需要离开当前页面；拦住渲染进程发起的跳转
  win.webContents.on("will-navigate", (event, url) => {
    event.preventDefault();
    openExternal(url);
  });
  // 不需要 webview，禁止挂载
  win.webContents.on("will-attach-webview", (event) => event.preventDefault());

  if (DEV_URL) {
    win.loadURL(DEV_URL);
    win.webContents.openDevTools({ mode: "detach" });
  } else {
    win.loadFile(path.join(__dirname, "..", "dist", "index.html"));
  }

  win.on("closed", () => {
    win = null;
  });
}

app.whenReady().then(() => {
  registerIpc();
  createWindow();
  app.on("activate", () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow();
  });
});

app.on("window-all-closed", () => {
  if (process.platform !== "darwin") app.quit();
});
