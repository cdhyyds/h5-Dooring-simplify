// 工作区文件操作（纯 Node，无 Electron 依赖，方便单独测试）
const fs = require("node:fs");
const path = require("node:path");

/** 工作区标记文件：有它就认为这是一份本应用的数据目录 */
const MARKER = "index/studio.json";

function safePath(root, rel) {
  const r = path.resolve(root);
  const p = path.resolve(root, rel);
  if (p !== r && !p.startsWith(r + path.sep)) throw new Error("非法路径：" + rel);
  return p;
}

function isEmptyDir(dir) {
  try {
    const names = fs.readdirSync(dir).filter((n) => n !== ".DS_Store" && n !== "desktop.ini");
    return names.length === 0;
  } catch {
    return true;
  }
}

/** 初始化目录结构（幂等） */
function init(root) {
  for (const d of ["works", "assets", "fonts", "index"]) {
    fs.mkdirSync(path.join(root, d), { recursive: true });
  }
  const marker = path.join(root, MARKER);
  if (!fs.existsSync(marker)) {
    fs.writeFileSync(
      marker,
      JSON.stringify({ app: "h5-anim-studio", version: 1, createdAt: new Date().toISOString() }, null, 2)
    );
  }
}

function isValidWorkspace(dir) {
  try {
    return !!dir && fs.existsSync(path.join(dir, MARKER));
  } catch {
    return false;
  }
}

function readText(root, rel) {
  try {
    return fs.readFileSync(safePath(root, rel), "utf8");
  } catch {
    return null;
  }
}

/** 原子写入：先写 .tmp 再 rename，避免中途崩溃留下半个文件 */
function writeText(root, rel, text) {
  const p = safePath(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, p);
}

function readBinary(root, rel) {
  try {
    return fs.readFileSync(safePath(root, rel));
  } catch {
    return null;
  }
}

function writeBinary(root, rel, bytes) {
  const p = safePath(root, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = p + ".tmp";
  fs.writeFileSync(tmp, Buffer.from(bytes));
  fs.renameSync(tmp, p);
}

function remove(root, rel) {
  try {
    fs.rmSync(safePath(root, rel), { force: true });
  } catch {
    /* ignore */
  }
}

function exists(root, rel) {
  try {
    return fs.existsSync(safePath(root, rel));
  } catch {
    return false;
  }
}

/** 列出 works / assets / fonts 下的文件名（不含 .tmp） */
function list(root, kind) {
  const dir = safePath(root, kind);
  try {
    return fs.readdirSync(dir).filter((n) => !n.endsWith(".tmp"));
  } catch {
    return [];
  }
}

/** 递归复制工作区内容（目标已存在同名文件会被覆盖） */
function copyInto(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const name of fs.readdirSync(from)) {
    if (name.endsWith(".tmp")) continue;
    const s = path.join(from, name);
    const d = path.join(to, name);
    const st = fs.statSync(s);
    if (st.isDirectory()) copyInto(s, d);
    else fs.copyFileSync(s, d);
  }
}

module.exports = {
  MARKER,
  safePath,
  isEmptyDir,
  init,
  isValidWorkspace,
  readText,
  writeText,
  readBinary,
  writeBinary,
  remove,
  exists,
  list,
  copyInto,
};
