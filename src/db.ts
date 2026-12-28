// 存储层：桌面端写文件系统（工作区目录），浏览器里退回 IndexedDB
// 两条实现共用同一组函数，业务代码不需要关心当前在哪跑。
import { createStore, del, get, keys, set } from "idb-keyval";
import type { AssetFolder, GlobalAsset } from "./types";
import { getDesktop } from "./desktop";

const store = createStore("h5-anim-studio", "kv");

const WORK_PREFIX = "work:";
const ASSET_PREFIX = "asset:";
const FONT_PREFIX = "font:";
const GLOBAL_ASSETS_KEY = "global-assets";
const GLOBAL_FOLDERS_KEY = "global-asset-folders";
const GLOBAL_VERSION_KEY = "global-assets-version";

const desktop = getDesktop();
const fsApi = () => desktop?.storage;

let fsReady: Promise<unknown> | null = null;
function readyFs(): Promise<unknown> {
  if (!fsApi()) return Promise.resolve();
  if (!fsReady) fsReady = fsApi()!.ensureWorkspace();
  return fsReady;
}

const assetMetaPath = (id: string) => `assets/${id}.json`;
const assetBinPath = (id: string, ext: string) => `assets/${id}.${ext}`;
const fontMetaPath = (id: string) => `fonts/${id}.json`;
const fontBinPath = (id: string, ext: string) => `fonts/${id}.${ext}`;

/** 用 mime 让导出到工作区的文件保持常见后缀，方便直接双击查看 */
function extOf(mime: string, name = ""): string {
  const m = (mime || "").toLowerCase();
  if (m.includes("png")) return "png";
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("gif")) return "gif";
  if (m.includes("webp")) return "webp";
  if (m.includes("svg")) return "svg";
  if (m.includes("mpeg") || m.includes("mp3")) return "mp3";
  if (m.includes("mp4") || m.includes("m4a")) return "m4a";
  if (m.includes("wav")) return "wav";
  if (m.includes("ogg")) return "ogg";
  if (m.includes("woff2")) return "woff2";
  if (m.includes("woff")) return "woff";
  if (m.includes("ttf")) return "ttf";
  if (m.includes("otf")) return "otf";
  const fromName = (name.split(".").pop() || "").toLowerCase();
  return /^[a-z0-9]{2,5}$/.test(fromName) ? fromName : "bin";
}
const workPath = (id: string) => `works/${id}.json`;

async function blobToBytes(blob: Blob): Promise<Uint8Array> {
  return new Uint8Array(await blob.arrayBuffer());
}

function bytesToBlob(bytes: Uint8Array | ArrayBuffer, mime: string): Blob {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return new Blob([view as BlobPart], { type: mime || "application/octet-stream" });
}

export interface StoredAsset {
  id: string;
  name: string;
  mime: string;
  blob: Blob;
}

// ── 作品 ────────────────────────────────────────────────────
export async function putWork(work: unknown): Promise<void> {
  if (fsApi()) {
    await readyFs();
    await fsApi()!.writeText(workPath((work as any).id), JSON.stringify(work));
    return;
  }
  await set(WORK_PREFIX + (work as any).id, work, store);
}

export async function getWork<T = any>(id: string): Promise<T | undefined> {
  if (fsApi()) {
    await readyFs();
    const text = await fsApi()!.readText(workPath(id));
    if (!text) return undefined;
    try {
      return JSON.parse(text) as T;
    } catch {
      return undefined;
    }
  }
  return get<T>(WORK_PREFIX + id, store);
}

export async function listWorkIds(): Promise<string[]> {
  if (fsApi()) {
    await readyFs();
    return (await fsApi()!.list("works")).filter((n) => n.endsWith(".json")).map((n) => n.slice(0, -5));
  }
  const all = await keys(store);
  return all.map(String).filter((k) => k.startsWith(WORK_PREFIX)).map((k) => k.slice(WORK_PREFIX.length));
}

export async function removeWork(id: string): Promise<void> {
  if (fsApi()) {
    await readyFs();
    await fsApi()!.remove(workPath(id));
    return;
  }
  await del(WORK_PREFIX + id, store);
}

// ── 素材 Blob ───────────────────────────────────────────────
export async function putAsset(asset: StoredAsset): Promise<void> {
  if (fsApi()) {
    await readyFs();
    const ext = extOf(asset.mime, asset.name);
    await fsApi()!.writeBinary(assetBinPath(asset.id, ext), await blobToBytes(asset.blob));
    await fsApi()!.writeText(
      assetMetaPath(asset.id),
      JSON.stringify({ id: asset.id, name: asset.name, mime: asset.mime, ext })
    );
    return;
  }
  await set(ASSET_PREFIX + asset.id, asset, store);
}

export async function getAsset(id: string): Promise<StoredAsset | undefined> {
  if (fsApi()) {
    await readyFs();
    const metaText = await fsApi()!.readText(assetMetaPath(id));
    if (!metaText) return undefined;
    let meta: { name?: string; mime?: string; ext?: string } = {};
    try {
      meta = JSON.parse(metaText);
    } catch {
      return undefined;
    }
    const bytes =
      (await fsApi()!.readBinary(assetBinPath(id, meta.ext || "bin"))) ||
      (await fsApi()!.readBinary(assetBinPath(id, "bin")));
    if (!bytes) return undefined;
    return { id, name: meta.name || id, mime: meta.mime || "", blob: bytesToBlob(bytes, meta.mime || "") };
  }
  return get<StoredAsset>(ASSET_PREFIX + id, store);
}

export async function removeAsset(id: string): Promise<void> {
  if (fsApi()) {
    await readyFs();
    const metaText = await fsApi()!.readText(assetMetaPath(id));
    let ext = "bin";
    try {
      ext = JSON.parse(metaText || "{}").ext || "bin";
    } catch {
      /* ignore */
    }
    await fsApi()!.remove(assetBinPath(id, ext));
    await fsApi()!.remove(assetBinPath(id, "bin"));
    await fsApi()!.remove(assetMetaPath(id));
    return;
  }
  await del(ASSET_PREFIX + id, store);
}

export async function listAssets(): Promise<StoredAsset[]> {
  if (fsApi()) {
    await readyFs();
    const metas = (await fsApi()!.list("assets")).filter((n) => n.endsWith(".json"));
    const out: StoredAsset[] = [];
    for (const n of metas) {
      const a = await getAsset(n.slice(0, -5));
      if (a) out.push(a);
    }
    return out.sort((a, b) => a.id.localeCompare(b.id));
  }
  const all = await keys(store);
  const ids = all.map(String).filter((k) => k.startsWith(ASSET_PREFIX)).map((k) => k.slice(ASSET_PREFIX.length));
  const out: StoredAsset[] = [];
  for (const id of ids) {
    const a = await getAsset(id);
    if (a) out.push(a);
  }
  return out.sort((a, b) => a.id.localeCompare(b.id));
}

// ── 通用素材清单 ────────────────────────────────────────────
/** 返回 null 表示还没初始化过 */
export async function readGlobalAssets(): Promise<GlobalAsset[] | null> {
  if (fsApi()) {
    await readyFs();
    const text = await fsApi()!.readText("index/global-assets.json");
    if (!text) return null;
    try {
      const v = JSON.parse(text);
      return Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  }
  const v = await get<GlobalAsset[]>(GLOBAL_ASSETS_KEY, store);
  return Array.isArray(v) ? v : null;
}

export async function writeGlobalAssets(list: GlobalAsset[]): Promise<void> {
  if (fsApi()) {
    await readyFs();
    await fsApi()!.writeText("index/global-assets.json", JSON.stringify(list, null, 1));
    return;
  }
  await set(GLOBAL_ASSETS_KEY, list, store);
}

// ── 通用素材夹 ──────────────────────────────────────────────
export async function readGlobalAssetFolders(): Promise<AssetFolder[] | null> {
  if (fsApi()) {
    await readyFs();
    const text = await fsApi()!.readText("index/global-asset-folders.json");
    if (!text) return null;
    try {
      const v = JSON.parse(text);
      return Array.isArray(v) ? v : null;
    } catch {
      return null;
    }
  }
  const v = await get<AssetFolder[]>(GLOBAL_FOLDERS_KEY, store);
  return Array.isArray(v) ? v : null;
}

export async function writeGlobalAssetFolders(list: AssetFolder[]): Promise<void> {
  if (fsApi()) {
    await readyFs();
    await fsApi()!.writeText("index/global-asset-folders.json", JSON.stringify(list, null, 1));
    return;
  }
  await set(GLOBAL_FOLDERS_KEY, list, store);
}

/** 通用素材分类结构版本（用于老工作区一次性补建音频默认分类夹等迁移） */
export async function readGlobalAssetsVersion(): Promise<number> {
  if (fsApi()) {
    await readyFs();
    const text = await fsApi()!.readText("index/global-assets-version.json");
    if (!text) return 0;
    try {
      return Number(JSON.parse(text).version) || 0;
    } catch {
      return 0;
    }
  }
  return Number(await get<number>(GLOBAL_VERSION_KEY, store)) || 0;
}

export async function writeGlobalAssetsVersion(version: number): Promise<void> {
  if (fsApi()) {
    await readyFs();
    await fsApi()!.writeText("index/global-assets-version.json", JSON.stringify({ version }, null, 1));
    return;
  }
  await set(GLOBAL_VERSION_KEY, version, store);
}

// ── 字体（全局） ────────────────────────────────────────────
export interface StoredFont {
  id: string;
  name: string;
  mime: string;
  blob: Blob;
}

export async function putFont(font: StoredFont): Promise<void> {
  if (fsApi()) {
    await readyFs();
    const ext = extOf(font.mime, font.name);
    await fsApi()!.writeBinary(fontBinPath(font.id, ext), await blobToBytes(font.blob));
    await fsApi()!.writeText(
      fontMetaPath(font.id),
      JSON.stringify({ id: font.id, name: font.name, mime: font.mime, ext })
    );
    return;
  }
  await set(FONT_PREFIX + font.id, font, store);
}

export async function getFontRec(id: string): Promise<StoredFont | undefined> {
  if (fsApi()) {
    await readyFs();
    const metaText = await fsApi()!.readText(fontMetaPath(id));
    if (!metaText) return undefined;
    let meta: { name?: string; mime?: string; ext?: string } = {};
    try {
      meta = JSON.parse(metaText);
    } catch {
      return undefined;
    }
    const bytes =
      (await fsApi()!.readBinary(fontBinPath(id, meta.ext || "bin"))) ||
      (await fsApi()!.readBinary(fontBinPath(id, "bin")));
    if (!bytes) return undefined;
    return { id, name: meta.name || id, mime: meta.mime || "", blob: bytesToBlob(bytes, meta.mime || "") };
  }
  return get<StoredFont>(FONT_PREFIX + id, store);
}

export async function removeFontRec(id: string): Promise<void> {
  if (fsApi()) {
    await readyFs();
    const metaText = await fsApi()!.readText(fontMetaPath(id));
    let ext = "bin";
    try {
      ext = JSON.parse(metaText || "{}").ext || "bin";
    } catch {
      /* ignore */
    }
    await fsApi()!.remove(fontBinPath(id, ext));
    await fsApi()!.remove(fontBinPath(id, "bin"));
    await fsApi()!.remove(fontMetaPath(id));
    return;
  }
  await del(FONT_PREFIX + id, store);
}

export async function listFontRecs(): Promise<StoredFont[]> {
  if (fsApi()) {
    await readyFs();
    const metas = (await fsApi()!.list("fonts")).filter((n) => n.endsWith(".json"));
    const out: StoredFont[] = [];
    for (const n of metas) {
      const f = await getFontRec(n.slice(0, -5));
      if (f) out.push(f);
    }
    return out;
  }
  const all = await keys(store);
  const ids = all.map(String).filter((k) => k.startsWith(FONT_PREFIX)).map((k) => k.slice(FONT_PREFIX.length));
  const out: StoredFont[] = [];
  for (const id of ids) {
    const f = await getFontRec(id);
    if (f) out.push(f);
  }
  return out;
}
