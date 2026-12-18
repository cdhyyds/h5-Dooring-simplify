import type { AssetRef, Layer, Page, TextProps, Work } from "../types";
import { animClass } from "../data/animations";
import { fontStack } from "../data/fonts";
import { clampNum, cssIdent, cssUrl, safeColor, sanitizeTextHtml } from "../sanitize";

export type ResolveAsset = (ref: AssetRef) => string;

export interface RenderOptions {
  resolveAsset: ResolveAsset;
  /** 编辑态：给元素挂 data-id 供选择，文本不可选中 */
  editable?: boolean;
}

const esc = (s: unknown) =>
  String(s ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const px = (n: number) => `${Math.round((Number(n) || 0) * 1000) / 1000}px`;

export function textStyleDecl(t: TextProps): string {
  const ls = clampNum(t.letterSpacing, 0, -100, 100);
  return [
    `font-family:${fontStack(t.fontKey)}`,
    `font-size:${px(t.fontSize)}`,
    `line-height:${clampNum(t.lineHeight, 1, 0.5, 5)}`,
    `letter-spacing:${ls ? `${ls / 100}em` : "normal"}`,
    `color:${safeColor(t.color, "rgba(31,35,41,1)")}`,
    `text-align:${t.align === "center" || t.align === "right" || t.align === "justify" ? t.align : "left"}`,
    `font-weight:${t.weight === "bold" ? "bold" : "normal"}`,
  ].join(";");
}

const SVG_SHAPES: Record<string, string> = {
  diamond: "50,0 100,50 50,100 0,50",
  triangle: "50,0 100,100 0,100",
  arrowDown: "35,0 65,0 65,55 100,55 50,100 0,55 35,55",
  arrowUp: "35,100 65,100 65,45 100,45 50,0 0,45 35,45",
  arrowRight: "0,35 55,35 55,0 100,50 55,100 55,65 0,65",
  arrowLeft: "100,35 45,35 45,0 0,50 45,100 45,65 100,65",
};

function shapeSvg(s: NonNullable<Layer["shape"]>): string {
  const points = SVG_SHAPES[s.kind];
  if (!points) return "";
  const fill = safeColor(s.fill, "none", true) || "none";
  const bw = clampNum(s.borderWidth, 0, 0, 100);
  const stroke = bw > 0 ? safeColor(s.border, "none", true) || "none" : "none";
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 100" preserveAspectRatio="none" style="width:100%;height:100%;display:block"><polygon points="${points}" fill="${fill}" stroke="${stroke}" stroke-width="${bw}" stroke-linejoin="round" vector-effect="non-scaling-stroke"/></svg>`;
}

export function shapeStyleDecl(s: Layer["shape"]): string {
  if (!s) return "";
  const bw = clampNum(s.borderWidth, 1, 0, 100);
  const radius = clampNum(s.radius, 0, 0, 100000);
  const fill = safeColor(s.fill, "rgba(37,99,235,0.16)", true);
  const border = safeColor(s.border, "rgba(37,99,235,1)");
  if (s.kind === "circle") {
    return `background:${fill};border:${bw}px solid ${border};border-radius:50%;`;
  }
  if (s.kind === "line") {
    return `background:${fill || border};`;
  }
  return `background:${fill};border:${bw}px solid ${border};border-radius:${radius}px;`;
}

function renderLayerContent(layer: Layer, opts: RenderOptions): string {
  if (layer.type === "text" && layer.text) {
    return `<div class="mk-text" style="${textStyleDecl(layer.text)}">${sanitizeTextHtml(layer.text.html)}</div>`;
  }
  if (layer.type === "image" && layer.image) {
    const url = cssUrl(opts.resolveAsset(layer.image.src));
    const { crop, baseW, baseH, radius } = layer.image;
    const decls = [
      url ? `background-image:${url}` : "background-color:transparent",
      `background-size:${px(baseW)} ${px(baseH)}`,
      `background-position:${px(-crop.left)} ${px(-crop.top)}`,
      radius ? `border-radius:${px(radius)}` : "",
    ]
      .filter(Boolean)
      .join(";");
    return `<div class="mk-pic" style="${decls}"></div>`;
  }
  if (layer.type === "shape") {
    if (layer.shape && SVG_SHAPES[layer.shape.kind]) {
      return `<div class="mk-shape" style="width:100%;height:100%">${shapeSvg(layer.shape)}</div>`;
    }
    return `<div class="mk-shape" style="${shapeStyleDecl(layer.shape)}"></div>`;
  }
  if (layer.type === "group" && layer.children?.length) {
    return layer.children.map((c) => renderLayer(c, opts)).join("");
  }
  return "";
}

export function renderLayer(layer: Layer, opts: RenderOptions): string {
  if (layer.visible === false) return "";
  const rot = Number(layer.rotation) || 0;
  const transform = `translate(${px(layer.x)},${px(layer.y)})${rot ? ` rotate(${Math.round(rot * 100) / 100}deg)` : ""}`;
  const box = [
    `transform:${transform}`,
    `width:${px(layer.width)}`,
    `height:${px(layer.height)}`,
    `z-index:${layer.zIndex ?? 1}`,
    layer.opacity !== undefined && layer.opacity !== 1 ? `opacity:${layer.opacity}` : "",
  ]
    .filter(Boolean)
    .join(";");

  const animated = !!(layer.animation && layer.animation.type !== "none");
  const animId = cssIdent(layer.id);
  const an = `<div class="mk-an${animated ? " has-anim" : ""}"${animated ? ` data-a="${esc(animId)}"` : ""}>${renderLayerContent(
    layer,
    opts
  )}</div>`;

  return `<div class="mk-it"${opts.editable ? ` data-id="${esc(layer.id)}"` : ""} style="${box}">${an}</div>`;
}

export function renderPage(page: Page, opts: RenderOptions & { width: number; height: number; index?: number }): string {
  const bg = safeColor(page.background?.color, "#ffffff");
  const bgImg = page.background?.image ? cssUrl(opts.resolveAsset(page.background.image)) : "";
  const style = [
    `width:${px(opts.width)}`,
    `height:${px(opts.height)}`,
    `background:${bg}`,
    bgImg ? `background-image:${bgImg};background-size:cover;background-position:center` : "",
  ]
    .filter(Boolean)
    .join(";");
  const layers = page.layers.map((l) => renderLayer(l, opts)).join("");
  // 首屏就把每一页摆到位（第一页当前、其余在下方），避免打开时看到整叠页面“滑下来”
  const state =
    opts.index === undefined ? "" : ` data-state="${opts.index === 0 ? "current" : "after"}"`;
  return `<section class="mk-page"${opts.index !== undefined ? ` data-index="${opts.index}"` : ""}${state} style="${style}">${layers}</section>`;
}

/** 编辑器画布用：单页 HTML */
export function pageHtml(work: Work, page: Page, resolveAsset: ResolveAsset, editable = true): string {
  return renderPage(page, { resolveAsset, editable, width: work.canvas.width, height: work.canvas.height });
}

/** 预览/导出用：完整页面栈 */
export function workStackHtml(work: Work, resolveAsset: ResolveAsset): string {
  return work.pages
    .map((p, i) => renderPage(p, { resolveAsset, editable: false, width: work.canvas.width, height: work.canvas.height, index: i }))
    .join("\n");
}

/** 收集作品用到的所有素材引用（导出时用于打包） */
export function collectAssets(work: Work): AssetRef[] {
  const out: AssetRef[] = [];
  const seen = new Set<string>();
  const push = (ref?: AssetRef) => {
    if (!ref) return;
    const key = ref.kind === "builtin" ? `b:${ref.path}` : `l:${ref.id}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push(ref);
  };
  if (work.music) push(work.music);
  for (const page of work.pages) {
    if (page.background.image) push(page.background.image);
    const walk = (layers: Layer[]) => {
      for (const l of layers) {
        if (l.image) push(l.image.src);
        if (l.children) walk(l.children);
      }
    };
    walk(page.layers);
  }
  return out;
}

export { animClass };
