// 导出长图：把所有页面按顺序竖向拼成一张连续图片（Canvas 重绘静态最终态）
import type { AssetRef, Layer, Page, ShapeProps, TextProps, Work } from "../types";
import { fontStack } from "../data/fonts";
import { htmlToText } from "../text-content";
import { safeColor, safePaint, clampNum, parseLinearGradient } from "../sanitize";

export type LongImageFormat = "png" | "jpeg";

export interface LongImageOptions {
  /** 1x / 2x，默认 1 */
  scale?: number;
  /** 页与页之间的间距（1x 像素），默认 0 无缝 */
  gap?: number;
  format?: LongImageFormat;
}

export type ResolveAssetUrl = (ref: AssetRef) => string;

const MAX_DIM = 32000;

interface LoadedImage {
  img: HTMLImageElement;
  naturalW: number;
  naturalH: number;
}

function loadImage(url: string, cache: Map<string, Promise<LoadedImage | null>>): Promise<LoadedImage | null> {
  if (!url) return Promise.resolve(null);
  let p = cache.get(url);
  if (!p) {
    p = new Promise((resolve) => {
      const img = new Image();
      img.onload = () =>
        resolve({ img, naturalW: img.naturalWidth || 1, naturalH: img.naturalHeight || 1 });
      img.onerror = () => resolve(null);
      img.src = url;
    });
    cache.set(url, p);
  }
  return p;
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const radius = Math.max(0, Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2));
  ctx.beginPath();
  if (typeof (ctx as any).roundRect === "function") {
    (ctx as any).roundRect(x, y, w, h, radius);
    return;
  }
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function polygonPoints(kind: ShapeProps["kind"]): [number, number][] | null {
  switch (kind) {
    case "diamond":
      return [
        [50, 0],
        [100, 50],
        [50, 100],
        [0, 50],
      ];
    case "triangle":
      return [
        [50, 0],
        [100, 100],
        [0, 100],
      ];
    case "arrowDown":
      return [
        [35, 0],
        [65, 0],
        [65, 55],
        [100, 55],
        [50, 100],
        [0, 55],
        [35, 55],
      ];
    case "arrowUp":
      return [
        [35, 100],
        [65, 100],
        [65, 45],
        [100, 45],
        [50, 0],
        [0, 45],
        [35, 45],
      ];
    case "arrowRight":
      return [
        [0, 35],
        [55, 35],
        [55, 0],
        [100, 50],
        [55, 100],
        [55, 65],
        [0, 65],
      ];
    case "arrowLeft":
      return [
        [100, 35],
        [45, 35],
        [45, 0],
        [0, 50],
        [45, 100],
        [45, 65],
        [100, 65],
      ];
    default:
      return null;
  }
}

/** 把纯色或线性渐变转换成 Canvas 可用的 fillStyle（坐标相对于当前变换后的局部框） */
function paintStyle(ctx: CanvasRenderingContext2D, paint: unknown, x: number, y: number, w: number, h: number): string | CanvasGradient {
  const p = safePaint(paint, "#000000");
  const g = parseLinearGradient(p);
  if (!g) return safeColor(p, "#000000");
  const rad = (g.angle * Math.PI) / 180;
  // CSS 角度：0deg 朝上、90deg 朝右（屏幕坐标 y 向下）
  const dx = Math.sin(rad);
  const dy = -Math.cos(rad);
  const len = Math.abs(w * dx) + Math.abs(h * dy);
  const cx = x + w / 2;
  const cy = y + h / 2;
  const grad = ctx.createLinearGradient(cx - (dx * len) / 2, cy - (dy * len) / 2, cx + (dx * len) / 2, cy + (dy * len) / 2);
  for (const st of g.stops) grad.addColorStop(Math.max(0, Math.min(1, st.pos / 100)), st.color);
  return grad;
}

function drawShape(ctx: CanvasRenderingContext2D, s: ShapeProps, w: number, h: number) {
  const fill = safePaint(s.fill, "", true);
  const border = safeColor(s.border, "", true);
  const bw = clampNum(s.borderWidth, 1, 0, 100);
  if (s.kind === "circle") {
    ctx.beginPath();
    ctx.ellipse(w / 2, h / 2, Math.max(0, w / 2 - bw / 2), Math.max(0, h / 2 - bw / 2), 0, 0, Math.PI * 2);
    if (fill) {
      ctx.fillStyle = paintStyle(ctx, fill, 0, 0, w, h);
      ctx.fill();
    }
    if (bw > 0 && border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = bw;
      ctx.stroke();
    }
    return;
  }
  if (s.kind === "line") {
    ctx.fillStyle = fill ? paintStyle(ctx, fill, 0, 0, w, h) : border || "transparent";
    ctx.fillRect(0, 0, w, h);
    return;
  }
  if (s.kind === "rect") {
    const r = clampNum(s.radius, 0, 0, 100000);
    roundRectPath(ctx, bw / 2, bw / 2, Math.max(0, w - bw), Math.max(0, h - bw), r);
    if (fill) {
      ctx.fillStyle = paintStyle(ctx, fill, 0, 0, w, h);
      ctx.fill();
    }
    if (bw > 0 && border) {
      ctx.strokeStyle = border;
      ctx.lineWidth = bw;
      ctx.stroke();
    }
    return;
  }
  const pts = polygonPoints(s.kind);
  if (!pts) return;
  ctx.beginPath();
  pts.forEach(([px, py], i) => {
    const x = (px / 100) * w;
    const y = (py / 100) * h;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  });
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = paintStyle(ctx, fill, 0, 0, w, h);
    ctx.fill();
  }
  if (bw > 0 && border) {
    ctx.strokeStyle = border;
    ctx.lineWidth = bw;
    ctx.lineJoin = "round";
    ctx.stroke();
  }
}

function wrapTextLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number): string[] {
  const out: string[] = [];
  for (const para of text.split("\n")) {
    if (para === "") {
      out.push("");
      continue;
    }
    let line = "";
    for (const ch of Array.from(para)) {
      const test = line + ch;
      if (line && ctx.measureText(test).width > maxWidth + 0.4) {
        out.push(line);
        line = ch;
      } else {
        line = test;
      }
    }
    out.push(line);
  }
  return out;
}

function drawText(ctx: CanvasRenderingContext2D, t: TextProps, w: number, h: number) {
  const text = htmlToText(t.html || "");
  if (!text) return;
  const fontSize = clampNum(t.fontSize, 16, 1, 500);
  const lineHeight = clampNum(t.lineHeight, 1.4, 0.5, 5) * fontSize;
  const letterSpacing = clampNum(t.letterSpacing, 0, -100, 100) * 0.01 * fontSize;
  const weight = t.weight === "bold" ? "bold" : "normal";
  ctx.font = `${weight} ${fontSize}px ${fontStack(t.fontKey)}`;
  ctx.fillStyle = paintStyle(ctx, t.color, 0, 0, w, Math.max(h, 1));
  ctx.textBaseline = "alphabetic";
  const anyCtx = ctx as any;
  if ("letterSpacing" in anyCtx) anyCtx.letterSpacing = `${letterSpacing}px`;

  const lines = wrapTextLines(ctx, text, Math.max(1, w));
  const align = t.align === "center" || t.align === "right" ? t.align : "left";
  const x = align === "center" ? w / 2 : align === "right" ? w : 0;
  ctx.textAlign = align;
  // 与 CSS 行盒近似：半行距 + 西文字体基线
  const baselineOffset = Math.max(0, (lineHeight - fontSize) / 2) + fontSize * 0.82;
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], x, i * lineHeight + baselineOffset);
  }
  if ("letterSpacing" in anyCtx) anyCtx.letterSpacing = "0px";
}

interface DrawCtx {
  ctx: CanvasRenderingContext2D;
  resolveUrl: ResolveAssetUrl;
  images: Map<string, Promise<LoadedImage | null>>;
  preloaded: Map<string, LoadedImage | null>;
}

function drawLayer(dctx: DrawCtx, layer: Layer, ox: number, oy: number, parentOpacity: number) {
  if (layer.visible === false) return;
  const opacity = clampNum(layer.opacity, 1, 0, 1) * parentOpacity;
  if (opacity <= 0) return;
  const { ctx } = dctx;
  const x = ox + layer.x;
  const y = oy + layer.y;
  const w = layer.width;
  const h = layer.height;

  ctx.save();
  ctx.translate(x, y);
  const rot = ((Number(layer.rotation) || 0) * Math.PI) / 180;
  if (rot) {
    ctx.translate(w / 2, h / 2);
    ctx.rotate(rot);
    ctx.translate(-w / 2, -h / 2);
  }

  if (layer.type === "group" && layer.children?.length) {
    // 组合本身不直接画，把组合透明度乘给每个子元素
    const sorted = [...layer.children].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    for (const c of sorted) drawLayer(dctx, c, 0, 0, opacity);
  } else if (opacity > 0) {
    ctx.globalAlpha = opacity;
    if (layer.type === "text" && layer.text) {
      drawText(ctx, layer.text, w, h);
    } else if (layer.type === "shape" && layer.shape) {
      drawShape(ctx, layer.shape, w, h);
    } else if (layer.type === "image" && layer.image) {
      const url = dctx.resolveUrl(layer.image.src);
      const loaded = dctx.preloaded.get(url);
      if (loaded && url) {
        const { crop, baseW, baseH, radius } = layer.image;
        ctx.save();
        roundRectPath(ctx, 0, 0, w, h, radius || 0);
        ctx.clip();
        ctx.drawImage(loaded.img, -crop.left, -crop.top, baseW, baseH);
        ctx.restore();
      }
    }
  }
  ctx.restore();
}

function drawPageBg(
  ctx: CanvasRenderingContext2D,
  page: Page,
  w: number,
  h: number,
  bgImage: LoadedImage | null
) {
  ctx.fillStyle = paintStyle(ctx, page.background?.color, 0, 0, w, h);
  ctx.fillRect(0, 0, w, h);
  if (bgImage) {
    const s = Math.max(w / bgImage.naturalW, h / bgImage.naturalH);
    const dw = bgImage.naturalW * s;
    const dh = bgImage.naturalH * s;
    ctx.drawImage(bgImage.img, (w - dw) / 2, (h - dh) / 2, dw, dh);
  }
}

/** 在画布上绘制整份作品长图（供导出和预览共用） */
export async function drawLongImage(
  work: Work,
  resolveUrl: ResolveAssetUrl,
  options: LongImageOptions = {}
): Promise<HTMLCanvasElement> {
  const scale = options.scale === 2 ? 2 : 1;
  const gap = Math.max(0, Number(options.gap) || 0);
  const W = work.canvas.width;
  const H = work.canvas.height;
  const totalW = Math.round(W * scale);
  const totalH = Math.round((H * work.pages.length + gap * Math.max(0, work.pages.length - 1)) * scale);
  if (totalW > MAX_DIM || totalH > MAX_DIM) {
    throw new Error(`长图尺寸过大（${totalW}×${totalH}），请降低倍率或减少页面`);
  }

  // 收集需要预加载的图片并把字体都加载好
  const images = new Map<string, Promise<LoadedImage | null>>();
  const urls = new Set<string>();
  const fontFamilies = new Set<string>();
  const collect = (layers: Layer[]) =>
    layers.forEach((l) => {
      if (l.image) {
        const u = resolveUrl(l.image.src);
        if (u) urls.add(u);
      }
      if (l.text) fontFamilies.add(fontStack(l.text.fontKey));
      if (l.children) collect(l.children);
    });
  work.pages.forEach((p) => {
    if (p.background.image) {
      const u = resolveUrl(p.background.image);
      if (u) urls.add(u);
    }
    collect(p.layers);
  });
  if (typeof document !== "undefined" && document.fonts) {
    const loads: Promise<unknown>[] = [document.fonts.ready];
    fontFamilies.forEach((f) => {
      try {
        loads.push(document.fonts.load(`16px ${f}`).catch(() => undefined));
      } catch {
        /* ignore */
      }
    });
    await Promise.all(loads);
  }
  const entries = await Promise.all(
    Array.from(urls).map(async (u) => [u, await loadImage(u, images)] as const)
  );
  const preloaded = new Map<string, LoadedImage | null>(entries);

  const canvas = document.createElement("canvas");
  canvas.width = totalW;
  canvas.height = totalH;
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("当前环境不支持 Canvas");

  // 页间距与不透明底使用白色；无缝时页面会铺满
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, totalW, totalH);

  const dctx: DrawCtx = { ctx, resolveUrl, images, preloaded };
  for (let i = 0; i < work.pages.length; i++) {
    const page = work.pages[i];
    const pageY = i * (H + gap) * scale;
    ctx.save();
    ctx.translate(0, Math.round(pageY));
    ctx.scale(scale, scale);
    const bgUrl = page.background.image ? resolveUrl(page.background.image) : "";
    drawPageBg(ctx, page, W, H, bgUrl ? preloaded.get(bgUrl) || null : null);
    // 背景图层之外的元素按 zIndex 升序绘制
    const sorted = [...page.layers].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    for (const l of sorted) drawLayer(dctx, l, 0, 0, 1);
    ctx.restore();
  }
  return canvas;
}

export async function renderLongImageBlob(
  work: Work,
  resolveUrl: ResolveAssetUrl,
  options: LongImageOptions = {}
): Promise<{ blob: Blob; width: number; height: number }> {
  const canvas = await drawLongImage(work, resolveUrl, options);
  const format = options.format === "jpeg" ? "jpeg" : "png";
  const mime = format === "jpeg" ? "image/jpeg" : "image/png";
  const blob = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error("长图生成失败"))),
      mime,
      format === "jpeg" ? 0.92 : undefined
    );
  });
  return { blob, width: canvas.width, height: canvas.height };
}
