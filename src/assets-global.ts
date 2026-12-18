// 通用素材库：所有作品共享（复制后归作品所有）
// - 首次使用：初始化通用素材清单和默认素材夹，之后由用户上传
// - 旧作品里的 builtin 引用：一次性复制成作品自己的素材（兼容旧数据）
import type { AssetFolder, GlobalAsset, Layer, Work, WorkAsset } from "./types";
import {
  getAsset,
  putAsset,
  putWork,
  readGlobalAssetFolders,
  readGlobalAssets,
  removeAsset,
  writeGlobalAssetFolders,
  writeGlobalAssets,
} from "./db";
import { uid, useEditor } from "./store";
import { materializeWorkAssets } from "./render/exportZip";

const kindOf = (mime: string, name = "") =>
  /^audio\//i.test(mime || "") || /\.(mp3|m4a|wav|ogg|aac)$/i.test(name) ? "audio" : "image";

/** 首次初始化的默认分类夹 */
const DEFAULT_FOLDERS = ["背景", "装饰", "卡片与二维码", "插画", "图标", "截图"];

let seeding: Promise<GlobalAsset[]> | null = null;

/** 通用素材清单；首次调用只做一次初始化（清单为空、默认素材夹） */
export function ensureGlobalAssets(): Promise<GlobalAsset[]> {
  if (!seeding) seeding = seedOnce();
  return seeding;
}

/** 没有素材夹配置文件时创建默认分类夹；之后尊重用户的改名/删除 */
async function ensureFolders(): Promise<AssetFolder[]> {
  const existing = await readGlobalAssetFolders();
  if (existing) return existing;
  const list = DEFAULT_FOLDERS.map((name, i) => ({ id: `gfolder_builtin_${i}`, name }));
  await writeGlobalAssetFolders(list);
  return list;
}

async function seedOnce(): Promise<GlobalAsset[]> {
  await ensureFolders();
  const existing = await readGlobalAssets();
  if (existing) return existing;
  await writeGlobalAssets([]);
  return [];
}

export async function getGlobalAssets(): Promise<GlobalAsset[]> {
  return (await readGlobalAssets()) || [];
}

// ── 通用素材夹管理 ──────────────────────────────────────────
export async function getGlobalFolders(): Promise<AssetFolder[]> {
  return (await readGlobalAssetFolders()) || [];
}

export async function createGlobalFolder(name: string): Promise<string> {
  const folders = await getGlobalFolders();
  const id = uid("gfolder");
  folders.push({ id, name: name.trim() || "未命名素材夹" });
  await writeGlobalAssetFolders(folders);
  return id;
}

export async function renameGlobalFolder(id: string, name: string): Promise<void> {
  const folders = await getGlobalFolders();
  const f = folders.find((x) => x.id === id);
  if (f) f.name = name.trim() || f.name;
  await writeGlobalAssetFolders(folders);
}

export async function deleteGlobalFolder(id: string): Promise<void> {
  const folders = (await getGlobalFolders()).filter((f) => f.id !== id);
  await writeGlobalAssetFolders(folders);
  const list = (await getGlobalAssets()).map((a) => {
    if (a.folderId !== id) return a;
    const next = { ...a };
    delete next.folderId;
    return next;
  });
  await writeGlobalAssets(list);
}

export async function moveGlobalAssetToFolder(assetId: string, folderId?: string): Promise<void> {
  const list = (await getGlobalAssets()).map((a) => {
    if (a.id !== assetId) return a;
    if (folderId) return { ...a, folderId };
    const next = { ...a };
    delete next.folderId;
    return next;
  });
  await writeGlobalAssets(list);
}

/** 上传到通用素材库（图片/音频自动判断）；传 folderId 则直接放进该素材夹 */
export async function uploadGlobalAsset(file: File, folderId?: string): Promise<GlobalAsset> {
  const mime = file.type || "application/octet-stream";
  const id = uid("g");
  const blob = file.slice(0, file.size, mime);
  await putAsset({ id, name: file.name, mime, blob });
  const item: GlobalAsset = {
    id,
    name: file.name,
    mime,
    kind: kindOf(mime, file.name) as GlobalAsset["kind"],
    ...(folderId ? { folderId } : {}),
    createdAt: Date.now(),
  };
  const list = await getGlobalAssets();
  await writeGlobalAssets([item, ...list]);
  return item;
}

/** 删除通用素材（作品里的是副本，不受影响） */
export async function deleteGlobalAsset(id: string): Promise<void> {
  const list = await getGlobalAssets();
  await writeGlobalAssets(list.filter((a) => a.id !== id));
  await removeAsset(id);
}

/**
 * 把通用素材复制一份到当前作品（复制 Blob + 新 id，不是引用）。
 * 复制后可在「作品素材」里使用、归夹、删除。
 */
export async function copyGlobalToCurrentWork(globalId: string): Promise<WorkAsset | null> {
  const g = (await getGlobalAssets()).find((a) => a.id === globalId);
  if (!g) return null;
  const stored = await getAsset(globalId);
  if (!stored) return null;
  const id = uid("a");
  await putAsset({ id, name: g.name, mime: g.mime, blob: stored.blob });
  const meta: WorkAsset = {
    id,
    name: g.name,
    mime: g.mime,
    kind: g.kind === "audio" ? "audio" : "image",
  };
  useEditor.getState().commit((w) => {
    w.assets = w.assets || [];
    w.assets.push(meta);
  });
  return meta;
}

// ── 旧数据迁移：builtin 引用 → 作品自己的素材 ────────────────
export function workHasBuiltinRefs(work: Work): boolean {
  if (work.music?.kind === "builtin") return true;
  for (const page of work.pages) {
    if (page.background.image?.kind === "builtin") return true;
    const walk = (layers: Layer[]) => {
      for (const l of layers) {
        if (l.image?.src?.kind === "builtin") return true;
        if (l.children && walk(l.children)) return true;
      }
      return false;
    };
    if (walk(page.layers)) return true;
  }
  return false;
}

const migrating = new Map<string, Promise<Work>>();

/** 打开作品前调用：把旧的 builtin 引用复制成本作品素材并落库 */
export function ensureWorkMigrated(work: Work): Promise<Work> {
  if (!workHasBuiltinRefs(work)) return Promise.resolve(work);
  const running = migrating.get(work.id);
  if (running) return running;
  const job = (async () => {
    const next = await materializeWorkAssets(work);
    next.id = work.id;
    next.name = work.name;
    next.createdAt = work.createdAt;
    await putWork(next);
    return next;
  })().finally(() => migrating.delete(work.id));
  migrating.set(work.id, job);
  return job;
}
