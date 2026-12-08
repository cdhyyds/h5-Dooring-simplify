import { useEffect, useMemo, useRef, useState } from "react";
import type { Layer, Work } from "../types";
import { useEditor } from "../store";
import { runtimeAssetUrl } from "../assets";
import { pageHtml } from "../render/html";
import { textStyleDecl } from "../render/html";
import { getAsset } from "../db";

/** 把 local 素材（IndexedDB Blob）转成 objectURL，编辑器里直接用 */
const urlCache = new Map<string, string>();

/** 素材文件真的被删掉时调用：释放 objectURL，避免 Blob 一直留在内存里 */
export function releaseLocalAssetUrl(id: string) {
  const url = urlCache.get(id);
  if (url) {
    URL.revokeObjectURL(url);
    urlCache.delete(id);
  }
}

export function useLocalAssetUrls(work: Work | null): Record<string, string> {
  const [urls, setUrls] = useState<Record<string, string>>({});

  // 只关心「用到哪些素材」：拖拽/改文字时 work 会不停变化，但素材 id 没变就不该重读数据库
  const idsKey = useMemo(() => {
    if (!work) return "";
    const ids = new Set<string>();
    const walk = (layers: Layer[]) => {
      for (const l of layers) {
        if (l.image?.src?.kind === "local") ids.add(l.image.src.id);
        if (l.children) walk(l.children);
      }
    };
    work.pages.forEach((p) => {
      if (p.background.image?.kind === "local") ids.add(p.background.image.id);
      walk(p.layers);
    });
    if (work.music?.kind === "local") ids.add(work.music.id);
    // 作品素材库里还没用到画布上的素材也要有 URL（素材面板里要显示缩略图）
    (work.assets || []).forEach((a) => ids.add(a.id));
    return Array.from(ids).sort().join("|");
  }, [work]);

  useEffect(() => {
    if (!idsKey) {
      setUrls({});
      return;
    }
    let cancelled = false;
    (async () => {
      const next: Record<string, string> = {};
      for (const id of idsKey.split("|")) {
        if (urlCache.has(id)) {
          next[id] = urlCache.get(id)!;
          continue;
        }
        const stored = await getAsset(id);
        if (stored) {
          const url = URL.createObjectURL(stored.blob);
          urlCache.set(id, url);
          next[id] = url;
        }
      }
      if (cancelled) return;
      // 内容一致就不 setState，避免父组件每次输入都多一轮渲染
      setUrls((prev) => {
        const nextKeys = Object.keys(next);
        if (nextKeys.length === Object.keys(prev).length && nextKeys.every((k) => prev[k] === next[k])) return prev;
        return next;
      });
    })();

    return () => {
      cancelled = true;
    };
  }, [idsKey]);

  return urls;
}
