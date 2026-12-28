// 导入/渲染时的数据清洗
// - 作品 JSON 可能来自别人（导入、旧版本、手改过），不能直接信：id / 颜色 / 数值 / 文本 HTML 都要收口
// - id 会进文件路径、CSS 选择器和 class，非法字符会越权写文件或破坏样式，这里统一成安全字符
import type {
  AnimType,
  Animation,
  AssetFolder,
  AssetRef,
  Easing,
  Layer,
  Page,
  ShapeKind,
  TextProps,
  Work,
  WorkAsset,
} from "./types";
import { DEFAULT_FONT_KEY } from "./data/fonts";

const SAFE_ID = /^[A-Za-z0-9_-]{1,64}$/;

export function isSafeId(v: unknown): v is string {
  return typeof v === "string" && SAFE_ID.test(v);
}

/** 用于 class / @keyframes 后缀：非法字符替换成下划线，保证与运行时拼出来的类名一致 */
export function cssIdent(v: unknown): string {
  const s = String(v ?? "").replace(/[^A-Za-z0-9_-]/g, "_");
  if (!s) return "x";
  return /^[A-Za-z_-]/.test(s) ? s : "x" + s;
}

const SHAPE_KINDS = new Set<ShapeKind>([
  "rect",
  "circle",
  "line",
  "diamond",
  "triangle",
  "arrowDown",
  "arrowUp",
  "arrowLeft",
  "arrowRight",
]);

export function clampNum(v: unknown, fallback: number, min: number, max: number): number {
  const n = typeof v === "number" ? v : Number(v);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

const COLOR_RE =
  /^(#[0-9a-fA-F]{3,8}|(rgb|rgba|hsl|hsla)\(\s*[0-9.,%\s/+-]*\)|[a-zA-Z]{3,20}|transparent|currentColor)$/;

/** 只放行普通 CSS 颜色；非法值（含引号、分号等会跳出 style 的字符）一律回退 */
export function safeColor(v: unknown, fallback: string, allowEmpty = false): string {
  const s = String(v ?? "").trim();
  if (!s) return allowEmpty ? "" : fallback;
  return COLOR_RE.test(s) ? s : fallback;
}

export interface GradientStop {
  color: string;
  pos: number;
}
export interface ParsedGradient {
  angle: number;
  stops: GradientStop[];
}

/** 按顶层逗号切分（不切 rgb(...) 里的逗号） */
function splitTopLevelCommas(s: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    if (ch === "(") depth++;
    else if (ch === ")") depth = Math.max(0, depth - 1);
    else if (ch === "," && depth === 0) {
      out.push(s.slice(start, i));
      start = i + 1;
    }
  }
  out.push(s.slice(start));
  return out;
}

const GRADIENT_RE = /^linear-gradient\(\s*(-?(?:\d+\.?\d*|\.\d+))deg\s*,\s*(.+)\)$/i;

/** 解析我们约定的线性渐变：linear-gradient(<角度>deg, <颜色> <位置>%, ...)，非法返回 null */
export function parseLinearGradient(v: unknown): ParsedGradient | null {
  const s = String(v ?? "").trim();
  const m = GRADIENT_RE.exec(s);
  if (!m) return null;
  const angle = Math.round(clampNum(m[1], 180, -360, 360) * 10) / 10;
  const parts = splitTopLevelCommas(m[2]).map((x) => x.trim()).filter(Boolean);
  if (parts.length < 2 || parts.length > 8) return null;
  const stops: { color: string; pos: number | null }[] = [];
  for (const part of parts) {
    let colorPart = part;
    let pos: number | null = null;
    const pm = /^(.*?)\s+(-?(?:\d+\.?\d*|\.\d+))%\s*$/.exec(part);
    if (pm) {
      colorPart = pm[1].trim();
      pos = clampNum(pm[2], 0, -1000, 1000);
    }
    const color = safeColor(colorPart, "");
    if (!color) return null;
    stops.push({ color, pos });
  }
  const resolved: GradientStop[] = stops.map((st, i) => ({
    color: st.color,
    pos: st.pos === null ? Math.round((i / (stops.length - 1)) * 1000) / 10 : Math.round(st.pos * 10) / 10,
  }));
  return { angle, stops: resolved };
}

export function buildLinearGradient(angle: number, stops: GradientStop[]): string {
  const a = Math.round(clampNum(angle, 180, -360, 360) * 10) / 10;
  const body = stops
    .map((st) => `${safeColor(st.color, "#ffffff")} ${Math.round(clampNum(st.pos, 0, -1000, 1000) * 10) / 10}%`)
    .join(", ");
  return `linear-gradient(${a}deg, ${body})`;
}

/** 背景/填充等"可渐变"的画笔颜色：纯色或合法的 linear-gradient()，非法值回退 */
export function safePaint(v: unknown, fallback: string, allowEmpty = false): string {
  const s = String(v ?? "").trim();
  if (!s) return allowEmpty ? "" : fallback;
  if (/^linear-gradient\(/i.test(s)) {
    const g = parseLinearGradient(s);
    return g ? buildLinearGradient(g.angle, g.stops) : fallback;
  }
  return safeColor(s, fallback, allowEmpty);
}

/** 背景图 / 图片地址：去掉可能跳出 url() 的字符 */
export function cssUrl(v: unknown): string {
  const s = String(v ?? "").trim();
  if (!s || /["'()\\\s<>]/.test(s)) return "";
  return `url('${s}')`;
}

// ── 文本 HTML ───────────────────────────────────────────────
const ALLOWED_TAGS = new Set(["P", "BR", "SPAN", "B", "STRONG", "I", "EM", "U", "S", "DEL", "INS", "SUB", "SUP"]);
// 有内容语义的标签直接丢掉（连同内容），其余未知标签只剥标签保留文字
const DROP_TAGS = new Set([
  "SCRIPT",
  "STYLE",
  "IFRAME",
  "OBJECT",
  "EMBED",
  "LINK",
  "META",
  "BASE",
  "FORM",
  "INPUT",
  "TEXTAREA",
  "SELECT",
  "BUTTON",
  "SVG",
  "MATH",
  "IMG",
  "VIDEO",
  "AUDIO",
  "SOURCE",
  "TRACK",
  "CANVAS",
  "TEMPLATE",
  "NOSCRIPT",
]);
// 粘贴带来的块级标签转成 <p>，保留分行
const BLOCK_AS_P = new Set([
  "DIV",
  "H1",
  "H2",
  "H3",
  "H4",
  "H5",
  "H6",
  "LI",
  "UL",
  "OL",
  "BLOCKQUOTE",
  "PRE",
  "SECTION",
  "ARTICLE",
  "HEADER",
  "FOOTER",
  "TABLE",
  "TBODY",
  "THEAD",
  "TR",
  "TD",
  "TH",
]);

const htmlCache = new Map<string, string>();

function cleanChildren(parent: Node) {
  for (const node of Array.from(parent.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) continue;
    if (node.nodeType !== Node.ELEMENT_NODE) {
      node.parentNode?.removeChild(node);
      continue;
    }
    const el = node as Element;
    const tag = el.tagName;

    if (DROP_TAGS.has(tag)) {
      el.remove();
      continue;
    }
    if (BLOCK_AS_P.has(tag)) {
      cleanChildren(el);
      const p = el.ownerDocument.createElement("p");
      while (el.firstChild) p.appendChild(el.firstChild);
      el.parentNode?.replaceChild(p, el);
      continue;
    }
    if (!ALLOWED_TAGS.has(tag)) {
      // 行内未知标签：保留文字，剥掉标签本身
      cleanChildren(el);
      while (el.firstChild) el.parentNode?.insertBefore(el.firstChild, el);
      el.remove();
      continue;
    }
    // 白名单标签也一律去掉属性：编辑器不依赖行内属性，去掉可杜绝 on* / style 注入
    for (const attr of Array.from(el.attributes)) el.removeAttribute(attr.name);
    cleanChildren(el);
  }
}

/**
 * 清洗一段文本 HTML。
 * DOMParser 只解析不执行，因此 <img onerror> 之类不会在清洗阶段触发；
 * 输出只保留 p / br / span / b / strong / i / em / u / s 等纯排版标签且无任何属性。
 */
export function sanitizeTextHtml(html: unknown): string {
  const input = String(html ?? "");
  if (!input) return "";
  const hit = htmlCache.get(input);
  if (hit !== undefined) return hit;

  let out: string;
  if (typeof DOMParser === "undefined") {
    // 非浏览器环境（理论上不会走到）：退化成纯文本，宁可不显示也不冒注入风险
    out = input.replace(/[<>]/g, "");
  } else {
    const doc = new DOMParser().parseFromString(`<body>${input}</body>`, "text/html");
    cleanChildren(doc.body);
    out = doc.body.innerHTML;
  }

  if (htmlCache.size > 5000) htmlCache.clear();
  htmlCache.set(input, out);
  return out;
}

// ── 素材引用 ────────────────────────────────────────────────
function safeAssetRef(v: any): AssetRef | undefined {
  if (!v || typeof v !== "object") return undefined;
  if (v.kind === "builtin") {
    // 旧数据里的内置路径带前导斜杠（/studio-assets/...），去掉后再校验相对路径
    const p = String(v.path ?? "").replace(/^\/+/, "");
    // 只允许相对路径，禁止 .. 和盘符（桌面端会拿去读文件）
    if (!p || p.includes("..") || /["'<>\\]/.test(p)) return undefined;
    if (!/^[A-Za-z0-9_\-./]+$/.test(p)) return undefined;
    return { kind: "builtin", path: p };
  }
  if (v.kind === "local" && isSafeId(v.id)) {
    return typeof v.name === "string" && v.name
      ? { kind: "local", id: v.id, name: v.name.slice(0, 120) }
      : { kind: "local", id: v.id };
  }
  return undefined;
}

// ── 作品 ────────────────────────────────────────────────────
const ANIM_TYPES = new Set<AnimType>([
  "none",
  "fadeIn",
  "pullUp",
  "pullDown",
  "expandOpen",
  "expandFadeIn",
  "fadeInLeft",
  "flipInX",
]);
const EASINGS = new Set<Easing>(["linear", "ease", "ease-in", "ease-out", "ease-in-out"]);
const ALIGNS = new Set(["left", "center", "right", "justify"]);

interface IdBag {
  seen: Set<string>;
  make(v: unknown, prefix: string): string;
}

function idBag(): IdBag {
  const seen = new Set<string>();
  return {
    seen,
    make(v, prefix) {
      let id = isSafeId(v) ? v : `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
      while (seen.has(id)) id = `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
      seen.add(id);
      return id;
    },
  };
}

function safeAnimation(v: any): Animation | undefined {
  if (!v || typeof v !== "object") return undefined;
  const type = ANIM_TYPES.has(v.type) ? (v.type as AnimType) : "none";
  return {
    type,
    delay: Math.round(clampNum(v.delay, 300, 0, 60000)),
    duration: Math.round(clampNum(v.duration, 1000, 50, 60000)),
    easing: EASINGS.has(v.easing) ? (v.easing as Easing) : "ease-out",
  };
}

function safeText(v: any): TextProps | undefined {
  if (!v || typeof v !== "object") return undefined;
  return {
    html: sanitizeTextHtml(v.html),
    fontKey: /^[A-Za-z0-9_-]{1,40}$/.test(String(v.fontKey ?? "")) ? String(v.fontKey) : DEFAULT_FONT_KEY,
    fontSize: clampNum(v.fontSize, 16, 1, 500),
    lineHeight: clampNum(v.lineHeight, 1.4, 0.5, 5),
    letterSpacing: clampNum(v.letterSpacing, 0, -100, 100),
    color: safePaint(v.color, "rgba(31,35,41,1)"),
    align: ALIGNS.has(v.align) ? v.align : "left",
    weight: v.weight === "bold" ? "bold" : "normal",
  };
}

interface LayerBudget {
  total: number;
}

function safeLayer(v: any, ids: IdBag, depth: number, budget: LayerBudget): Layer | null {
  if (!v || typeof v !== "object") return null;
  if (depth > 8 || budget.total <= 0) return null;
  budget.total--;

  const type = v.type;
  if (type !== "text" && type !== "image" && type !== "shape" && type !== "group") return null;

  const layer: Layer = {
    id: ids.make(v.id, type),
    type,
    name: typeof v.name === "string" && v.name ? v.name.slice(0, 80) : type === "text" ? "文本" : type === "image" ? "图片" : type === "group" ? "组合" : "形状",
    x: clampNum(v.x, 0, -100000, 100000),
    y: clampNum(v.y, 0, -100000, 100000),
    width: clampNum(v.width, 100, 1, 100000),
    height: clampNum(v.height, 100, 1, 100000),
    zIndex: Math.round(clampNum(v.zIndex, 1, -100000, 100000)),
    opacity: clampNum(v.opacity, 1, 0, 1),
  };
  const rot = Math.round(clampNum(v.rotation, 0, -3600, 3600) * 10) / 10;
  if (rot !== 0) layer.rotation = rot;
  if (v.locked === true) layer.locked = true;
  if (v.visible === false) layer.visible = false;
  const anim = safeAnimation(v.animation);
  if (anim) layer.animation = anim;

  if (type === "text") {
    const text = safeText(v.text);
    if (!text) return null;
    layer.text = text;
  } else if (type === "image") {
    const src = safeAssetRef(v.image?.src);
    if (!src) return null;
    const baseW = clampNum(v.image?.baseW, layer.width, 1, 100000);
    const baseH = clampNum(v.image?.baseH, layer.height, 1, 100000);
    layer.image = {
      src,
      baseW,
      baseH,
      crop: {
        left: clampNum(v.image?.crop?.left, 0, -100000, 100000),
        top: clampNum(v.image?.crop?.top, 0, -100000, 100000),
        width: clampNum(v.image?.crop?.width, baseW, 1, 100000),
        height: clampNum(v.image?.crop?.height, baseH, 1, 100000),
      },
      radius: clampNum(v.image?.radius, 0, 0, 100000),
      lockAspect: v.image?.lockAspect === false ? false : undefined,
    };
  } else if (type === "shape") {
    const kind = v.shape?.kind;
    const k: ShapeKind = SHAPE_KINDS.has(kind) ? kind : "rect";
    layer.shape = {
      kind: k,
      fill: safePaint(v.shape?.fill, k === "line" ? "" : "rgba(37,99,235,0.16)", true),
      border: safeColor(v.shape?.border, "rgba(37,99,235,1)"),
      borderWidth: clampNum(v.shape?.borderWidth, 1, 0, 100),
      radius: clampNum(v.shape?.radius, 0, 0, 100000),
    };
  } else {
    const children = Array.isArray(v.children)
      ? (v.children.map((c: any) => safeLayer(c, ids, depth + 1, budget)).filter(Boolean) as Layer[])
      : [];
    if (!children.length) return null;
    layer.children = children;
  }
  return layer;
}

function safeAssetList(v: any, folders: AssetFolder[]): WorkAsset[] {
  if (!Array.isArray(v)) return [];
  const out: WorkAsset[] = [];
  const used = new Set<string>();
  for (const a of v.slice(0, 2000)) {
    if (!a || typeof a !== "object" || !isSafeId(a.id) || used.has(a.id)) continue;
    used.add(a.id);
    const mime = typeof a.mime === "string" ? a.mime.slice(0, 120) : "";
    const meta: WorkAsset = {
      id: a.id,
      name: (typeof a.name === "string" && a.name ? a.name : "素材").slice(0, 120),
      mime,
      kind: a.kind === "audio" ? "audio" : "image",
    };
    const folderId = a.folderId;
    // 目标夹必须存在且类型一致，防止图片/音频跨类型错误引用
    const folder = isSafeId(folderId) ? folders.find((f) => f.id === folderId) : undefined;
    if (folder && (folder.kind || "image") === meta.kind) meta.folderId = folderId;
    out.push(meta);
  }
  return out;
}

/**
 * 把外部 JSON 变成可信的 Work：
 * 丢掉不认识的字段、限制数量和数值范围、清洗文本/颜色/id。
 * 数据不像作品时直接抛错，由调用方提示「不是有效的作品文件」。
 */
export function sanitizeWork(raw: any): Work {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) throw new Error("不是有效的作品文件");
  if (!Array.isArray(raw.pages) || raw.pages.length === 0) throw new Error("作品里没有页面");

  const pageIds = idBag();
  const layerIds = idBag();
  const budget: LayerBudget = { total: 20000 };

  const folders: AssetFolder[] = [];
  const folderIds = new Set<string>();
  if (Array.isArray(raw.assetFolders)) {
    for (const f of raw.assetFolders.slice(0, 200)) {
      if (!f || !isSafeId(f.id) || folderIds.has(f.id)) continue;
      folderIds.add(f.id);
      const folder: AssetFolder = {
        id: f.id,
        name: (typeof f.name === "string" && f.name ? f.name : "素材夹").slice(0, 60),
      };
      // 仅保留可识别的可选类型；旧数据缺省按图片处理，不额外写入 kind
      if (f.kind === "audio") folder.kind = "audio";
      folders.push(folder);
    }
  }

  const pages: Page[] = [];
  for (const p of raw.pages.slice(0, 300)) {
    if (!p || typeof p !== "object") continue;
    const layers = Array.isArray(p.layers)
      ? (p.layers.map((l: any) => safeLayer(l, layerIds, 0, budget)).filter(Boolean) as Layer[])
      : [];
    const bg: Page["background"] = { color: safePaint(p.background?.color, "#ffffff") };
    const bgImg = safeAssetRef(p.background?.image);
    if (bgImg) bg.image = bgImg;
    pages.push({ id: pageIds.make(p.id, "page"), background: bg, layers });
  }
  if (!pages.length) throw new Error("作品里没有可用页面");

  const music = safeAssetRef(raw.music);
  const now = Date.now();
  const work: Work = {
    id: isSafeId(raw.id) ? raw.id : `w_${Math.random().toString(36).slice(2, 10)}`,
    name: (typeof raw.name === "string" && raw.name.trim() ? raw.name.trim() : "导入作品").slice(0, 120),
    canvas: {
      width: Math.round(clampNum(raw.canvas?.width, 375, 100, 4000)),
      height: Math.round(clampNum(raw.canvas?.height, 738, 100, 4000)),
    },
    turning: raw.turning === "slide" ? "slide" : "layer",
    pages,
    createdAt: clampNum(raw.createdAt, now, 0, Number.MAX_SAFE_INTEGER),
    updatedAt: clampNum(raw.updatedAt, now, 0, Number.MAX_SAFE_INTEGER),
  };
  if (music) work.music = music;
  const assets = safeAssetList(raw.assets, folders);
  if (assets.length) work.assets = assets;
  if (folders.length) work.assetFolders = folders;
  return work;
}
