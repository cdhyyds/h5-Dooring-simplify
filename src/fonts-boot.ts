// 导入字体：存 IndexedDB/工作区 → 注册到字体表 → 注入 @font-face
import { getFontRec, listFontRecs, putFont, removeFontRec } from "./db";
import { registerFont, unregisterFont, type FontDef } from "./data/fonts";
import { uid } from "./store";

const STYLE_ID = "mk-imported-fonts";
const urlCache = new Map<string, string>();

function styleEl(): HTMLStyleElement {
  let el = document.getElementById(STYLE_ID) as HTMLStyleElement | null;
  if (!el) {
    el = document.createElement("style");
    el.id = STYLE_ID;
    document.head.appendChild(el);
  }
  return el;
}

function fontFaceCss(def: FontDef, url: string): string {
  return `@font-face{font-family:'${def.family}';src:url("${url}");font-display:block;}`;
}

/** 应用启动时调用：把已导入的字体注册进运行时 */
export async function initImportedFonts(): Promise<FontDef[]> {
  const recs = await listFontRecs();
  const css: string[] = [];
  const defs: FontDef[] = [];
  for (const rec of recs) {
    const key = `imp_${rec.id}`;
    const def: FontDef = {
      key,
      name: rec.name,
      family: `MF_${rec.id}`,
      source: "imported",
      assetId: rec.id,
    };
    let url = urlCache.get(rec.id);
    if (!url) {
      url = URL.createObjectURL(rec.blob);
      urlCache.set(rec.id, url);
    }
    registerFont(def);
    defs.push(def);
    css.push(fontFaceCss(def, url));
  }
  styleEl().textContent = css.join("\n");
  return defs;
}

/** 导入一个字体文件（ttf / otf / woff / woff2） */
export async function importFontFile(file: File): Promise<FontDef> {
  if (!/\.(ttf|otf|woff2?|TTF|OTF|WOFF2?)$/.test(file.name)) {
    throw new Error("只支持 ttf / otf / woff / woff2");
  }
  const id = uid("f");
  const blob = file.slice(0, file.size, file.type || "font/ttf");
  await putFont({ id, name: file.name.replace(/\.(ttf|otf|woff2?)$/i, ""), mime: blob.type, blob });

  const url = URL.createObjectURL(blob);
  urlCache.set(id, url);
  const def: FontDef = { key: `imp_${id}`, name: file.name.replace(/\.(ttf|otf|woff2?)$/i, ""), family: `MF_${id}`, source: "imported", assetId: id };
  registerFont(def);
  styleEl().textContent = [styleEl().textContent || "", fontFaceCss(def, url)].join("\n");
  return def;
}

export async function deleteImportedFont(key: string, assetId?: string) {
  unregisterFont(key);
  if (assetId) {
    await removeFontRec(assetId);
    const url = urlCache.get(assetId);
    if (url) {
      URL.revokeObjectURL(url);
      urlCache.delete(assetId);
    }
  }
  // 重建 style（保留随应用提供的字体）
  const css: string[] = [];
  for (const [id, url] of urlCache) css.push(fontFaceCss({ key: `imp_${id}`, name: "", family: `MF_${id}`, source: "imported" }, url));
  styleEl().textContent = css.join("\n");
}

/** 导出时用：取字体文件字节 */
export async function getImportedFontBlob(assetId: string): Promise<Blob | undefined> {
  const rec = await getFontRec(assetId);
  return rec?.blob;
}
