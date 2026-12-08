import type { AssetRef } from "./types";
import { getDesktop } from "./desktop";

/** Vite base（开发是 "/"，打包是 "./"），保证子目录部署也能找到内置素材 */
const BASE = import.meta.env.BASE_URL || "/";

const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  svg: "image/svg+xml",
  mp3: "audio/mpeg",
  m4a: "audio/mp4",
  wav: "audio/wav",
  ogg: "audio/ogg",
  woff: "font/woff",
  woff2: "font/woff2",
  ttf: "font/ttf",
  otf: "font/otf",
};

export function builtinUrl(path: string): string {
  if (!path) return "";
  const p = path.startsWith("/") ? path.slice(1) : path;
  return BASE + p;
}

/** 运行时素材地址（编辑器画布 / 预览用） */
export function runtimeAssetUrl(ref: AssetRef | undefined, localUrls: Record<string, string>): string {
  if (!ref) return "";
  if (ref.kind === "builtin") return builtinUrl(ref.path);
  return localUrls[ref.id] || "";
}

export async function fetchBuiltinBlob(path: string): Promise<Blob> {
  // 桌面端是 file:// 页面，fetch 读不了本地资源，改走主进程读文件
  const desk = getDesktop();
  if (desk?.storage.readBuiltinFile) {
    const bytes = await desk.storage.readBuiltinFile(path);
    if (!bytes) throw new Error(`素材加载失败：${path}`);
    const ext = (path.split(".").pop() || "").toLowerCase();
    return new Blob([bytes as BlobPart], { type: MIME[ext] || "application/octet-stream" });
  }
  const res = await fetch(builtinUrl(path));
  if (!res.ok) throw new Error(`素材加载失败：${path}`);
  return res.blob();
}

export function blobToDataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = reject;
    reader.readAsDataURL(blob);
  });
}

export function assetExt(mime: string, fallback = "png"): string {
  const m = /image\/(png|jpeg|jpg|gif|webp|svg\+xml)/i.exec(mime || "");
  if (m) return m[1].toLowerCase().replace("jpeg", "jpg").replace("svg+xml", "svg");
  const a = /audio\/(mpeg|mp3|mp4|m4a|x-m4a|wav|x-wav|ogg|aac)/i.exec(mime || "");
  if (a) return a[1].toLowerCase().replace("x-m4a", "m4a").replace("x-wav", "wav");
  return fallback;
}
