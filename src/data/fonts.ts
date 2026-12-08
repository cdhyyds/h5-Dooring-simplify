// 字体：内置使用系统自带的完整字体（覆盖全部汉字）+ 用户导入（全局统一，所有作品可用）
// 说明：旧版本随应用打包的 3 个字体是「字形子集」，输入子集外的字会回退系统字体，
// 容易让人误以为"换字体没生效"，已移除；需要特殊字体请自行导入。
export type FontSource = "builtin" | "system" | "imported";

export interface FontDef {
  key: string;
  /** 面板展示名 */
  name: string;
  /** CSS font-family */
  family: string;
  source: FontSource;
  /** 内置字体文件路径 */
  src?: string;
  /** 导入字体在 IndexedDB 里的 id */
  assetId?: string;
}

export const BUILTIN_FONTS: FontDef[] = [
  {
    key: "heiti",
    name: "黑体（系统）",
    family: "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif",
    source: "system",
  },
  { key: "songti", name: "宋体（系统）", family: "'Songti SC', SimSun, serif", source: "system" },
];

/** 兼容旧引用（现在内置字体本身就是系统字体） */
export const SYSTEM_FONTS: FontDef[] = [];

export const DEFAULT_FONT_KEY = "heiti";

/** 正文回退栈，保证缺字时不出现方框 */
const FALLBACK = "system-ui, -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";

import type { Layer, Work } from "../types";

// ── 运行时注册表（导入字体会在启动时并入） ──
const imported: FontDef[] = [];
const registry: Record<string, FontDef> = {};
[...BUILTIN_FONTS, ...SYSTEM_FONTS].forEach((f) => (registry[f.key] = f));

export function registerFont(def: FontDef) {
  registry[def.key] = def;
  if (!imported.some((f) => f.key === def.key)) imported.push(def);
}

export function unregisterFont(key: string) {
  delete registry[key];
  const i = imported.findIndex((f) => f.key === key);
  if (i >= 0) imported.splice(i, 1);
}

/** 面板里展示的全部字体 */
export function allFonts(): FontDef[] {
  return [...BUILTIN_FONTS, ...SYSTEM_FONTS, ...imported];
}

export function getFont(key: string): FontDef {
  return registry[key] || registry[DEFAULT_FONT_KEY];
}

export function isImported(key: string): boolean {
  return !!registry[key] && registry[key].source === "imported";
}

/** 这个 key 是否还有对应的字体（用于把已移除的旧字体迁移到默认字体） */
export function hasFont(key: string): boolean {
  return !!registry[key];
}

/** 把作品里引用了已不存在字体（如旧的子集字体 mk1/mk2/mk3）的文字改成默认字体 */
export function normalizeWorkFonts(work: Work): boolean {
  let changed = false;
  const walk = (layers: Layer[]) =>
    layers.forEach((l) => {
      if (l.text && !registry[l.text.fontKey]) {
        l.text.fontKey = DEFAULT_FONT_KEY;
        changed = true;
      }
      if (l.children) walk(l.children);
    });
  work.pages.forEach((p) => walk(p.layers));
  return changed;
}

export function fontStack(fontKey: string): string {
  const f = getFont(fontKey);
  if (f.source === "system") return f.family;
  return `'${f.family}', ${FALLBACK}`;
}
