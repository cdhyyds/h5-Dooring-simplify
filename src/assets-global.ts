// 通用素材库：所有作品共享（复制后归作品所有）
// - 首次使用：初始化空的通用素材清单，以及相互独立的图片 / 音频默认分类夹
// - 老工作区升级：一次性补建音频默认分类夹并清理跨类型错误归夹引用
// - 旧作品里的 builtin 引用：一次性复制成作品自己的素材（兼容旧数据）
import type { AssetFolder, AssetKind, GlobalAsset, Layer, Work, WorkAsset } from "./types";
import {
  getAsset,
  putAsset,
  putWork,
  readGlobalAssetFolders,
  readGlobalAssets,
  readGlobalAssetsVersion,
  removeAsset,
  writeGlobalAssetFolders,
  writeGlobalAssets,
  writeGlobalAssetsVersion,
} from "./db";
import { uid, useEditor } from "./store";
import { materializeWorkAssets } from "./render/exportZip";

/** 通用素材分类结构版本：低于该版本的老工作区会一次性补建音频默认分类夹 */
const SCHEMA_VERSION = 4;

/** 图片默认分类夹名称 */
export const BUILTIN_IMAGE_CATEGORIES = ["背景", "装饰", "卡片与二维码", "插画", "图标", "截图"];
/** 音频默认分类夹名称 */
export const BUILTIN_AUDIO_CATEGORIES = ["背景音乐", "音效", "人声配音"];

const kindOf = (mime: string, name = ""): AssetKind =>
  /^audio\//i.test(mime || "") || /\.(mp3|m4a|wav|ogg|aac)$/i.test(name) ? "audio" : "image";

/** 取素材夹类型；旧数据缺省 kind 时按图片处理（向后兼容） */
export function folderKindOf(f: AssetFolder): AssetKind {
  return f.kind === "audio" ? "audio" : "image";
}

let seeding: Promise<GlobalAsset[]> | null = null;

/** 通用素材清单；首次调用只做一次初始化（清单为空 + 图片/音频默认分类夹） */
export function ensureGlobalAssets(): Promise<GlobalAsset[]> {
  if (!seeding) seeding = seedOnce();
  return seeding;
}

function canonicalFolders(): AssetFolder[] {
  const imageFolders: AssetFolder[] = BUILTIN_IMAGE_CATEGORIES.map((name, i) => ({
    id: `gfolder_builtin_${i}`,
    name,
    kind: "image",
  }));
  const audioFolders: AssetFolder[] = BUILTIN_AUDIO_CATEGORIES.map((name, i) => ({
    id: `gfolder_audio_builtin_${i}`,
    name,
    kind: "audio",
  }));
  return [...imageFolders, ...audioFolders];
}

/** 没有素材夹配置文件时创建默认分类夹；之后尊重用户的改名/删除 */
async function ensureFolders(): Promise<AssetFolder[]> {
  const existing = await readGlobalAssetFolders();
  if (existing) return existing;
  const list = canonicalFolders();
  await writeGlobalAssetFolders(list);
  return list;
}

async function seedOnce(): Promise<GlobalAsset[]> {
  const folders = await ensureFolders();
  const existing = await readGlobalAssets();
  if (!existing) {
    await writeGlobalAssets([]);
    await writeGlobalAssetsVersion(SCHEMA_VERSION);
    return [];
  }

  const version = await readGlobalAssetsVersion();
  const list = existing.map((a) => ({ ...a }));
  let changed = false;

  // 老工作区只补建一次音频默认分类夹
  if (version < 4 && !folders.some((f) => f.kind === "audio")) {
    BUILTIN_AUDIO_CATEGORIES.forEach((name, i) => {
      folders.push({ id: `gfolder_audio_builtin_${i}`, name, kind: "audio" });
    });
    await writeGlobalAssetFolders(folders);
  }

  // 清理老数据中可能存在的跨类型归夹引用（不删除素材文件本身）
  for (const a of list) {
    if (!a.folderId) continue;
    const assetKind: AssetKind = a.kind === "audio" ? "audio" : "image";
    const target = folders.find((f) => f.id === a.folderId);
    if (!target || folderKindOf(target) !== assetKind) {
      delete a.folderId;
      changed = true;
    }
  }

  if (changed) await writeGlobalAssets(list);
  if (version < SCHEMA_VERSION) await writeGlobalAssetsVersion(SCHEMA_VERSION);
  return list;
}

export async function getGlobalAssets(): Promise<GlobalAsset[]> {
  return (await readGlobalAssets()) || [];
}

// ── 通用素材夹管理（图片与音频严格分开） ────────────────────
export async function getGlobalFolders(kind?: AssetKind): Promise<AssetFolder[]> {
  const all = (await readGlobalAssetFolders()) || [];
  return kind ? all.filter((f) => folderKindOf(f) === kind) : all;
}

export async function createGlobalFolder(name: string, kind: AssetKind = "image"): Promise<string> {
  const folders = await getGlobalFolders();
  const id = uid("gfolder");
  folders.push({ id, name: name.trim() || "未命名素材夹", kind });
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

/** 移动素材到分类夹；禁止图片/音频跨类型移动 */
export async function moveGlobalAssetToFolder(
  assetId: string,
  folderId?: string
): Promise<{ ok: boolean; reason?: "mismatch" | "missing" }> {
  const [list, folders] = await Promise.all([getGlobalAssets(), getGlobalFolders()]);
  const target = list.find((a) => a.id === assetId);
  if (!target) return { ok: false, reason: "missing" };
  if (folderId) {
    const f = folders.find((x) => x.id === folderId);
    const assetKind: AssetKind = target.kind === "audio" ? "audio" : "image";
    if (!f || folderKindOf(f) !== assetKind) return { ok: false, reason: "mismatch" };
  }
  const next = list.map((a) => {
    if (a.id !== assetId) return a;
    if (folderId) return { ...a, folderId };
    const copy = { ...a };
    delete copy.folderId;
    return copy;
  });
  await writeGlobalAssets(next);
  return { ok: true };
}

/** 上传到通用素材库（图片/音频自动判断）；传 folderId 时仅在类型一致时归入该夹 */
export async function uploadGlobalAsset(file: File, folderId?: string): Promise<GlobalAsset> {
  const mime = file.type || "application/octet-stream";
  const kind = kindOf(mime, file.name);
  let validFolderId: string | undefined;
  if (folderId) {
    const folders = await getGlobalFolders();
    const f = folders.find((x) => x.id === folderId);
    if (f && folderKindOf(f) === kind) validFolderId = f.id;
  }
  const id = uid("g");
  const blob = file.slice(0, file.size, mime);
  await putAsset({ id, name: file.name, mime, blob });
  const item: GlobalAsset = {
    id,
    name: file.name,
    mime,
    kind,
    ...(validFolderId ? { folderId: validFolderId } : {}),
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
