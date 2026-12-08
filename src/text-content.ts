// 文本内容的 HTML ↔ 纯文本 互转
// 内部统一存 <p> 段落，界面上让用户看到纯文本（不暴露标签）。
import { sanitizeTextHtml } from "./sanitize";

const ENTITY: Record<string, string> = {
  "&nbsp;": " ",
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
};

function decodeEntities(s: string): string {
  return s.replace(/&(nbsp|amp|lt|gt|quot|#39);/g, (m) => ENTITY[m] || m);
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}

/** HTML → 多行纯文本（每个 <p> 一行，<br> 也当换行） */
export function htmlToText(html: string): string {
  if (!html) return "";
  let s = String(html);
  s = s.replace(/<br\s*\/?>/gi, "\n");
  s = s.replace(/<\/p>\s*<p[^>]*>/gi, "\n");
  s = s.replace(/<p[^>]*>/gi, "").replace(/<\/p>/gi, "\n");
  s = s.replace(/<[^>]+>/g, ""); // 去掉其它标签（span 等），保留文字
  s = decodeEntities(s);
  // 去掉末尾多余换行
  return s.replace(/\n+$/, "");
}

/** 多行纯文本 → <p> 段落 HTML */
export function textToHtml(text: string): string {
  if (text === "") return "<p></p>";
  return text
    .split(/\r?\n/)
    .map((line) => (line === "" ? "<p></p>" : `<p>${escapeHtml(line)}</p>`))
    .join("");
}

/** 把任意来源的 HTML 规整成 <p> 结构（行内编辑器回填用） */
export function normalizeHtml(html: string): string {
  const s = String(html || "").trim();
  if (!s) return "<p></p>";
  // 粘贴/手改的内容可能带 on* 属性或脚本，入库前统一清洗
  const cleaned = sanitizeTextHtml(/^\s*<p[\s>]/i.test(s) ? s : textToHtml(htmlToText(s)));
  return cleaned.trim() || "<p></p>";
}

/** 用离屏元素量出这段文字在给定宽度下的实际高度 */
export function measureTextHeight(html: string, styleDecl: string, width: number): number {
  const el = document.createElement("div");
  el.className = "mk-text-ruler";
  el.style.cssText = `${styleDecl};position:absolute;left:-9999px;top:0;width:${width}px;white-space:pre-wrap;word-break:break-word;`;
  el.innerHTML = sanitizeTextHtml(html) || "<p></p>";
  document.body.appendChild(el);
  const h = el.getBoundingClientRect().height;
  el.remove();
  return Math.ceil(h);
}

/** 量出这段文字不换行时的自然宽度（取最宽的一行） */
export function measureTextNaturalWidth(html: string, styleDecl: string): number {
  const el = document.createElement("div");
  el.className = "mk-text-ruler";
  el.style.cssText = `${styleDecl};position:absolute;left:-9999px;top:0;width:max-content;max-width:2000px;white-space:pre;`;
  el.innerHTML = sanitizeTextHtml(html) || "<p></p>";
  document.body.appendChild(el);
  const w = el.getBoundingClientRect().width;
  el.remove();
  return Math.ceil(w);
}
