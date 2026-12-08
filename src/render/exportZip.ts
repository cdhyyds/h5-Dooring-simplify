import JSZip from "jszip";
import type { AssetRef, Layer, Work } from "../types";
import { buildSite } from "./build";
import { collectAssets } from "./html";
import { getAsset, putAsset } from "../db";
import { blobToDataUrl, fetchBuiltinBlob } from "../assets";
import { getDesktop } from "../desktop";
import { isSafeId, sanitizeWork } from "../sanitize";

/** 可移植的作品包：作品数据 + 内嵌的本地素材（base64） */
export interface WorkBundle extends Work {
  __bundle?: { version: 1; assets: Record<string, { name: string; mime: string; dataUrl: string }> };
}

/** 把作品打包成可移植 JSON（本地图片/音频内嵌为 base64，内置素材不嵌） */
export async function buildWorkBundle(work: Work): Promise<WorkBundle> {
  const localRefs = collectAssets(work).filter((r) => r.kind === "local");
  const assets: Record<string, { name: string; mime: string; dataUrl: string }> = {};
  for (const ref of localRefs) {
    if (ref.kind !== "local") continue;
    const rec = await getAsset(ref.id);
    if (!rec) continue;
    assets[ref.id] = {
      name: rec.name,
      mime: rec.mime,
      dataUrl: await blobToDataUrl(rec.blob),
    };
  }
  return { ...work, __bundle: { version: 1, assets } };
}

/** 单个内嵌素材的最大长度（base64 字符数），防止畸形包把内存吃光 */
const MAX_BUNDLE_ASSET = 80 * 1024 * 1024;

/**
 * 还原作品包：把内嵌素材写回存储，返回清洗后的纯作品数据。
 * JSON 来自外部，id / 路径 / 文本 HTML / 数值都先过 sanitizeWork，
 * 素材只接受 data:image/*、data:audio/*，避免把任意 URL 当素材写入。
 */
export async function restoreWorkBundle(input: any): Promise<Work> {
  const bundle = input && typeof input === "object" ? input.__bundle : undefined;
  const data = sanitizeWork(input);

  if (bundle && typeof bundle === "object" && bundle.assets && typeof bundle.assets === "object") {
    for (const [id, a] of Object.entries<any>(bundle.assets)) {
      if (!isSafeId(id) || !a || typeof a.dataUrl !== "string") continue;
      if (!/^data:(image|audio)\//i.test(a.dataUrl)) {
        console.warn("跳过不支持的素材", id);
        continue;
      }
      if (a.dataUrl.length > MAX_BUNDLE_ASSET) {
        console.warn("素材过大，已跳过", id);
        continue;
      }
      try {
        const blob = await (await fetch(a.dataUrl)).blob();
        await putAsset({
          id,
          name: String(a.name || id).slice(0, 120),
          mime: String(a.mime || blob.type || "").slice(0, 120),
          blob,
        });
      } catch (e) {
        console.warn("素材还原失败", id, e);
      }
    }
  }
  return data;
}

const newAssetId = () => "a_" + Math.random().toString(36).slice(2, 9);
const isAudioMime = (mime: string, name = "") =>
  /^audio\//i.test(mime || "") || /\.(mp3|m4a|wav|ogg|aac)$/i.test(name);

/**
 * 导入作品后，把作品用到的素材「物化」成这份作品自己的素材：
 * - 内置素材（随应用打包的图片/音乐）→ 复制一份 Blob 存进本地，引用改成 local
 * - 随作品包带过来的 local 素材 → 确认已在 work.assets 里登记（可被接收方管理/复用）
 * 统一落在「未分类」，不继承内置素材的分类，也不影响作品原有的素材夹。
 */
export async function materializeWorkAssets(input: Work): Promise<Work> {
  const work: Work = JSON.parse(JSON.stringify(input));
  work.assets = work.assets || [];

  const builtinToLocal = new Map<string, AssetRef>();
  const refs = collectAssets(work);

  for (const ref of refs) {
    if (ref.kind !== "builtin") continue;
    if (builtinToLocal.has(ref.path)) continue;
    try {
      const blob = await fetchBuiltinBlob(ref.path);
      const name = ref.path.split("/").pop() || "素材";
      const id = newAssetId();
      const mime = blob.type || "application/octet-stream";
      await putAsset({ id, name, mime, blob });
      builtinToLocal.set(ref.path, { kind: "local", id, name });
      work.assets.push({ id, name, mime, kind: isAudioMime(mime, name) ? "audio" : "image" });
    } catch (e) {
      // 取不到内置文件时保留内置引用，至少不影响作品打开
      console.warn("内置素材复制失败", ref.path, e);
    }
  }

  // 包里带来的本地素材：补登记（旧版本导出的包可能没有 assets 清单）
  for (const ref of refs) {
    if (ref.kind !== "local") continue;
    if (work.assets.some((a) => a.id === ref.id)) continue;
    const stored = await getAsset(ref.id);
    const mime = stored?.mime || "";
    const name = stored?.name || ref.name || "素材";
    work.assets.push({ id: ref.id, name, mime, kind: isAudioMime(mime, name) ? "audio" : "image" });
  }

  const rewrite = (ref?: AssetRef): AssetRef | undefined => {
    if (!ref || ref.kind !== "builtin") return ref;
    return builtinToLocal.get(ref.path) || ref;
  };

  if (work.music) work.music = rewrite(work.music) as AssetRef;
  const walk = (layers: Layer[]) =>
    layers.forEach((l) => {
      if (l.image) {
        const next = rewrite(l.image.src);
        if (next) l.image.src = next;
      }
      if (l.children) walk(l.children);
    });
  for (const page of work.pages) {
    if (page.background.image) page.background.image = rewrite(page.background.image) as AssetRef;
    walk(page.layers);
  }
  work.updatedAt = Date.now();
  return work;
}

export function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

/**
 * 保存文件：桌面端弹「另存为」写磁盘（返回保存路径，取消返回 null）；
 * 浏览器里走普通下载（返回 null）。
 */
export async function saveBlob(blob: Blob, filename: string): Promise<string | null> {
  const desk = getDesktop();
  if (desk?.storage.saveFile) {
    const bytes = new Uint8Array(await blob.arrayBuffer());
    return desk.storage.saveFile(filename, bytes);
  }
  downloadBlob(blob, filename);
  return null;
}

const safeName = (s: string) => (s || "h5").replace(/[\\/:*?"<>|]/g, "_");

/** 导出 ZIP：index.html + css/ + js/ + assets/ + source.json */
export async function exportWorkZip(work: Work): Promise<string | null> {
  const { files } = await buildSite(work);
  const zip = new JSZip();
  for (const [p, content] of Object.entries(files)) {
    zip.file(p, content as any);
  }
  const blob = await zip.generateAsync({ type: "blob", compression: "DEFLATE" });
  return saveBlob(blob, `${safeName(work.name)}.zip`);
}

/** 导出单文件 HTML（素材内联） */
export async function exportSingleHtml(work: Work): Promise<string | null> {
  const { html } = await buildSite(work, { inline: true });
  return saveBlob(new Blob([html], { type: "text/html;charset=utf-8" }), `${safeName(work.name)}.html`);
}

/** 导出作品 JSON（本地素材内嵌 base64，换浏览器/机器也能完整还原） */
export async function exportWorkJson(work: Work): Promise<string | null> {
  const bundle = await buildWorkBundle(work);
  return saveBlob(
    new Blob([JSON.stringify(bundle, null, 1)], { type: "application/json" }),
    `${safeName(work.name)}.json`
  );
}

export function pickJsonFile(): Promise<any> {
  return new Promise((resolve, reject) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = "application/json,.json";
    input.onchange = () => {
      const file = input.files?.[0];
      if (!file) return reject(new Error("未选择文件"));
      const reader = new FileReader();
      reader.onload = () => {
        try {
          const data = JSON.parse(String(reader.result));
          resolve(data);
        } catch (e) {
          reject(new Error("JSON 解析失败"));
        }
      };
      reader.readAsText(file);
    };
    input.click();
  });
}

