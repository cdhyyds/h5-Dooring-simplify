// 作品素材库：上传 / 登记 / 删除（内置素材只读，不在这里）
import type { AssetFolder, AssetRef, Layer, Work, WorkAsset } from "./types";
import { getAsset, listWorkIds, putAsset, getWork, removeAsset } from "./db";
import { uid, useEditor } from "./store";
import { assetExt } from "./assets";
import { releaseLocalAssetUrl } from "./studio/useLocalAssets";

export function workAssets(work: Work | null): WorkAsset[] {
  return work?.assets || [];
}

/** 本作品里的音频素材（背景音乐候选） */
export function workAudioAssets(work: Work | null): WorkAsset[] {
  return workAssets(work).filter((a) => a.kind === "audio" || /^audio\//.test(a.mime || ""));
}

/** 本作品里的图片素材 */
export function workImageAssets(work: Work | null): WorkAsset[] {
  return workAssets(work).filter((a) => a.kind !== "audio");
}

/** 把素材登记到当前作品（去重） */
export function registerAssetToCurrentWork(meta: WorkAsset) {
  useEditor.getState().commit((w) => {
    w.assets = w.assets || [];
    if (!w.assets.some((a) => a.id === meta.id)) w.assets.push(meta);
  });
}


// ── 素材夹 ──────────────────────────────────────────────────
export function workFolders(work: Work | null): AssetFolder[] {
  return work?.assetFolders || [];
}

export function createFolder(name: string): string {
  const id = uid("folder");
  useEditor.getState().commit((w) => {
    w.assetFolders = w.assetFolders || [];
    w.assetFolders.push({ id, name: name.trim() || "未命名素材夹" });
  });
  return id;
}

export function renameFolder(id: string, name: string) {
  useEditor.getState().commit((w) => {
    const f = w.assetFolders?.find((x) => x.id === id);
    if (f) f.name = name.trim() || f.name;
  });
}

export function deleteFolder(id: string) {
  useEditor.getState().commit((w) => {
    w.assetFolders = (w.assetFolders || []).filter((f) => f.id !== id);
    // 夹子删掉后，里面的素材回到"未分类"
    (w.assets || []).forEach((a) => {
      if (a.folderId === id) delete a.folderId;
    });
  });
}

export function moveAssetToFolder(assetId: string, folderId?: string) {
  useEditor.getState().commit((w) => {
    const a = (w.assets || []).find((x) => x.id === assetId);
    if (!a) return;
    if (folderId) a.folderId = folderId;
    else delete a.folderId;
  });
}

export async function imageNaturalSize(url: string): Promise<{ w: number; h: number }> {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
    img.onerror = () => resolve({ w: 200, h: 200 });
    img.src = url;
  });
}

/** 上传图片并登记到作品，返回可用的 AssetRef 与原始尺寸 */
export async function uploadImageToWork(file: File): Promise<{ ref: AssetRef; w: number; h: number }> {
  const id = uid("a");
  const blob = file.slice(0, file.size, file.type);
  await putAsset({ id, name: file.name, mime: file.type, blob });
  const url = URL.createObjectURL(blob);
  const size = await imageNaturalSize(url);
  URL.revokeObjectURL(url);
  registerAssetToCurrentWork({ id, name: file.name, mime: file.type, kind: "image" });
  return { ref: { kind: "local", id, name: file.name }, ...size };
}

/** 上传音频并登记到作品 */
export async function uploadAudioToWork(file: File): Promise<AssetRef> {
  const id = uid("a");
  const blob = file.slice(0, file.size, file.type || "audio/mpeg");
  await putAsset({ id, name: file.name, mime: blob.type, blob });
  registerAssetToCurrentWork({ id, name: file.name, mime: blob.type, kind: "audio" });
  return { kind: "local", id, name: file.name };
}

function countRefsInWork(work: Work, assetId: string): number {
  let n = 0;
  if (work.music?.kind === "local" && work.music.id === assetId) n++;
  for (const page of work.pages) {
    if (page.background.image?.kind === "local" && page.background.image.id === assetId) n++;
    const walk = (layers: Layer[]) =>
      layers.forEach((l) => {
        if (l.image?.src?.kind === "local" && l.image.src.id === assetId) n++;
        if (l.children) walk(l.children);
      });
    walk(page.layers);
  }
  return n;
}

async function usedByOtherWorks(assetId: string, selfId: string): Promise<boolean> {
  const ids = await listWorkIds();
  for (const id of ids) {
    if (id === selfId) continue;
    const w = await getWork<Work>(id);
    if (w?.assets?.some((a) => a.id === assetId)) return true;
  }
  return false;
}

export type DeleteAssetResult = { ok: boolean; reason?: "in-use" };

/**
 * 从作品素材库删除：
 * - 若当前作品还有图层在用 → 拒绝（避免出现空图）
 * - 否则从清单移除；若没有其它作品引用，顺手删掉 Blob
 */
export async function deleteWorkAsset(assetId: string): Promise<DeleteAssetResult> {
  const work = useEditor.getState().work;
  if (!work) return { ok: false };
  if (countRefsInWork(work, assetId) > 0) return { ok: false, reason: "in-use" };

  useEditor.getState().commit((w) => {
    w.assets = (w.assets || []).filter((a) => a.id !== assetId);
  });

  if (!(await usedByOtherWorks(assetId, work.id))) {
    await removeAsset(assetId);
    releaseLocalAssetUrl(assetId);
  }
  return { ok: true };
}

/** 供 UI 显示：这条素材被用了多少次 */
export function assetUsage(work: Work | null, assetId: string): number {
  return work ? countRefsInWork(work, assetId) : 0;
}

export { assetExt, getAsset };
