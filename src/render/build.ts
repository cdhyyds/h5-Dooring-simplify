// 把作品模型编译成可部署的静态站点（或单文件 HTML）
import type { AssetRef, Layer, Work } from "../types";
import { animCssFor } from "../data/animations";
import { getFont } from "../data/fonts";
import { getImportedFontBlob } from "../fonts-boot";
import { getAsset } from "../db";
import { PAGE_RUNTIME_JS, STAGE_CSS, VIEWPORT_CSS } from "./css";
import { collectAssets, workStackHtml, type ResolveAsset } from "./html";
import { assetExt, blobToDataUrl, fetchBuiltinBlob } from "../assets";
import { subsetFontBlob } from "../font-subset";
import { htmlToText } from "../text-content";

export interface BuiltSite {
  /** 相对路径 → 内容（字符串或二进制） */
  files: Record<string, string | Blob>;
  /** 用于预览的完整 HTML（素材已内联） */
  html: string;
}

interface BuildOptions {
  /** true: 单文件（图片/字体/音乐全部内联 base64） */
  inline?: boolean;
}

const esc = (s: string) => String(s).replace(/</g, "&lt;").replace(/>/g, "&gt;");

async function refToBlob(ref: AssetRef): Promise<{ blob: Blob; name: string }> {
  if (ref.kind === "builtin") {
    const blob = await fetchBuiltinBlob(ref.path);
    return { blob, name: ref.path.split("/").pop() || "asset" };
  }
  const stored = await getAsset(ref.id);
  if (!stored) throw new Error(`本地素材缺失：${ref.id}`);
  return { blob: stored.blob, name: stored.name || `${ref.id}.${assetExt(stored.mime)}` };
}

/** 收集作品里所有图层（含组合子元素） */
function eachLayer(work: Work, fn: (l: Layer) => void) {
  const walk = (layers: Layer[]) => {
    for (const l of layers) {
      fn(l);
      if (l.children) walk(l.children);
    }
  };
  work.pages.forEach((p) => walk(p.layers));
}

export async function buildSite(work: Work, options: BuildOptions = {}): Promise<BuiltSite> {
  const inline = !!options.inline;
  const files: Record<string, string | Blob> = {};

  // ── 1. 素材：分配导出路径 / 内联 dataURL ──
  const refs = collectAssets(work);
  const pathOf: Record<string, string> = {}; // key -> 导出路径（relative to index.html）
  const dataUrlOf: Record<string, string> = {};

  for (const ref of refs) {
    const key = ref.kind === "builtin" ? `b:${ref.path}` : `l:${ref.id}`;
    const { blob, name } = await refToBlob(ref);
    if (inline) {
      dataUrlOf[key] = await blobToDataUrl(blob);
      continue;
    }
    const isAudio = /^audio\//.test(blob.type) || /\.(mp3|m4a|wav|ogg|aac)$/i.test(name);
    const dir = isAudio ? "assets/audio" : "assets/img";
    let fileName = name;
    if (ref.kind === "local") {
      fileName = `local-${ref.id}.${assetExt(blob.type, isAudio ? "mp3" : "png")}`;
    }
    // 背景音乐保留真实格式后缀，wav/m4a 也能在浏览器里正常播放
    if (isAudio) fileName = `music.${assetExt(blob.type, "mp3")}`;
    pathOf[key] = `${dir}/${fileName}`;
    files[`${dir}/${fileName}`] = blob;
  }

  const resolveAsset: ResolveAsset = (ref) => {
    if (!ref) return "";
    const key = ref.kind === "builtin" ? `b:${ref.path}` : `l:${ref.id}`;
    return inline ? dataUrlOf[key] || "" : pathOf[key] || "";
  };

  // ── 2. 字体：内置字体内联 base64 ──
  const usedFontKeys = new Set<string>();
  // 每种字体实际用到的文字（用于导出时做字体子集化，避免整份中文字体内联）
  const fontTexts = new Map<string, string>();
  eachLayer(work, (l) => {
    if (l.type === "text" && l.text) {
      const key = l.text.fontKey;
      usedFontKeys.add(key);
      fontTexts.set(key, (fontTexts.get(key) || "") + htmlToText(l.text.html));
    }
  });
  const fontFaces: string[] = [];
  for (const key of usedFontKeys) {
    const f = getFont(key);
    if (!f || f.source === "system") continue;
    try {
      let blob: Blob | undefined;
      if (f.source === "imported" && f.assetId) {
        blob = await getImportedFontBlob(f.assetId);
        // 只保留用到的字，体积通常能小两个数量级
        if (blob) {
          const sub = await subsetFontBlob(blob, fontTexts.get(key) || "");
          if (sub && sub.after < sub.before) blob = sub.blob;
        }
      } else if (f.src) {
        blob = await fetchBuiltinBlob(f.src);
      }
      if (!blob) continue;
      const dataUrl = await blobToDataUrl(blob);
      // 内置字体是 woff；导入字体可能是 ttf/otf/woff，格式交给浏览器嗅探
      fontFaces.push(`@font-face{font-family:'${f.family}';src:url(${dataUrl});font-display:block;}`);
    } catch (e) {
      console.warn("字体加载失败", f.name, e);
    }
  }

  // ── 3. 动画 CSS（每个元素一条规则 + 关键帧）──
  const animRules: string[] = [];
  eachLayer(work, (l) => {
    if (l.animation && l.animation.type !== "none") {
      animRules.push(animCssFor(l.id, l.animation));
    }
  });

  // style.css 必须同时包含元素样式与视口/页面样式，
  // 否则解压后（非单文件模式）页面定位、缩放、背景会全部丢失。
  const styleCss = `${fontFaces.join("\n")}\n${STAGE_CSS}\n${VIEWPORT_CSS}`;
  const animCss = animRules.join("\n");

  const stageSize = `width:${work.canvas.width}px;height:${work.canvas.height}px;`;
  const pagesHtml = workStackHtml(work, resolveAsset);

  const musicRef = work.music;
  const musicTag = musicRef
    ? `<audio id="mk-audio" loop preload="none" src="${resolveAsset(musicRef)}"></audio>
  <button id="mk-music" type="button" aria-label="背景音乐开关" title="背景音乐"><span class="mk-note">&#9835;</span></button>`
    : "";

  // 多页作品：底部给一个“还有内容，上滑”的动效提示
  const moreTag =
    work.pages.length > 1
      ? `<div id="mk-more" aria-hidden="true"><i></i><i></i><b>上滑继续</b></div>`
      : "";

  const body = `<div id="mk-viewport" class="mk-wait">
  <div id="mk-stage" data-w="${work.canvas.width}" data-h="${work.canvas.height}" style="${stageSize}">
${pagesHtml}
  </div>
  <div id="mk-progress"><i></i></div>
  ${musicTag}
  ${moreTag}
</div>`;

  const title = esc(work.name || "H5");

  const html = inline
    ? `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<title>${title}</title>
<style>${styleCss}</style>
<style>${animCss}</style>
</head>
<body>
${body}
<script>${PAGE_RUNTIME_JS}</script>
</body>
</html>`
    : `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no,viewport-fit=cover">
<meta name="format-detection" content="telephone=no,email=no,address=no">
<title>${title}</title>
<link rel="stylesheet" href="css/anim.css">
<link rel="stylesheet" href="css/style.css">
</head>
<body>
${body}
<script src="js/app.js"></script>
</body>
</html>`;

  if (!inline) {
    files["index.html"] = html;
    files["css/style.css"] = styleCss;
    files["css/anim.css"] = animCss;
    files["js/app.js"] = PAGE_RUNTIME_JS;
    // 源数据：方便以后重新导入继续编辑
    files["source.json"] = JSON.stringify(work, null, 2);
  }

  return { files, html };
}

/** 预览用：单文件 HTML（素材内联） */
export async function buildPreviewHtml(work: Work): Promise<string> {
  const { html } = await buildSite(work, { inline: true });
  return html;
}
