// 导出时的字体子集化：只保留作品里实际用到的字，避免把整份中文字体内联进 HTML。
// 本地字体库仍然是完整的（编辑器画布用完整字体），只有导出产物是子集。
import { inflate } from "pako";
import { builtinUrl, fetchBuiltinBlob } from "./assets";

const HB_WASM = "/vendor/harfbuzz-subset.wasm";
const HB_MEMORY_MODE_WRITABLE = 2;
const HB_SUBSET_SETS_LAYOUT_FEATURE_TAG = 6;

let hbPromise: Promise<any> | null = null;

async function loadHarfbuzz(): Promise<any> {
  if (!hbPromise) {
    hbPromise = (async () => {
      const blob = await fetchBuiltinBlob(HB_WASM);
      const bytes = await blob.arrayBuffer();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex: any = instance.exports;
      if (typeof ex._initialize === "function") ex._initialize();
      return ex;
    })();
  }
  return hbPromise;
}

const tagAt = (u8: Uint8Array, off: number) =>
  String.fromCharCode(u8[off], u8[off + 1], u8[off + 2], u8[off + 3]);

function tableChecksum(data: Uint8Array): number {
  let sum = 0;
  const n = data.length;
  for (let i = 0; i < n; i += 4) {
    const b0 = data[i] || 0;
    const b1 = data[i + 1] || 0;
    const b2 = data[i + 2] || 0;
    const b3 = data[i + 3] || 0;
    sum = (sum + (((b0 << 24) | (b1 << 16) | (b2 << 8) | b3) >>> 0)) >>> 0;
  }
  return sum >>> 0;
}

/** WOFF1 → 未压缩的 sfnt（ttf/otf 字节） */
function woffToSfnt(u8: Uint8Array): Uint8Array {
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const flavor = dv.getUint32(4);
  const numTables = dv.getUint16(12);
  const entries: { tag: string; data: Uint8Array }[] = [];

  for (let i = 0; i < numTables; i++) {
    const o = 44 + i * 20;
    const tag = tagAt(u8, o);
    const offset = dv.getUint32(o + 4);
    const compLength = dv.getUint32(o + 8);
    const origLength = dv.getUint32(o + 12);
    const raw = u8.subarray(offset, offset + compLength);
    const data = compLength < origLength ? inflate(raw) : raw.slice();
    entries.push({ tag, data });
  }

  entries.sort((a, b) => (a.tag < b.tag ? -1 : a.tag > b.tag ? 1 : 0));
  const headerSize = 12 + numTables * 16;
  let total = headerSize;
  const offsets = entries.map((e) => {
    const off = (total + 3) & ~3;
    total = off + e.data.length;
    return off;
  });
  total = (total + 3) & ~3;

  const out = new Uint8Array(total);
  const odv = new DataView(out.buffer);
  odv.setUint32(0, flavor);
  odv.setUint16(4, numTables);
  const maxPow2 = 2 ** Math.floor(Math.log2(Math.max(1, numTables)));
  odv.setUint16(6, maxPow2 * 16);
  odv.setUint16(8, Math.log2(maxPow2));
  odv.setUint16(10, numTables * 16 - maxPow2 * 16);

  entries.forEach((e, i) => {
    const o = 12 + i * 16;
    for (let k = 0; k < 4; k++) out[o + k] = e.tag.charCodeAt(k);
    odv.setUint32(o + 4, tableChecksum(e.data));
    odv.setUint32(o + 8, offsets[i]);
    odv.setUint32(o + 12, e.data.length);
    out.set(e.data, offsets[i]);
  });
  return out;
}

/**
 * WOFF2 → sfnt。
 * 浏览器里可用的 woff2 解码器很少（wawoff2 的 ESM 封装在浏览器里会卡在初始化），
 * 这里用它底层 emscripten 模块：以普通 <script> 加载、预置 Module 接住 onRuntimeInitialized，
 * 初始化完成后再调用 Module.decompress。只有真正用到 woff2 字体时才会加载。
 */
let woff2Promise: Promise<any> | null = null;

function loadWoff2Decoder(): Promise<any> {
  if (!woff2Promise) {
    woff2Promise = new Promise((resolve, reject) => {
      const w: any = window as any;
      if (w.Module && w.Module.calledRun) return resolve(w.Module);
      w.Module = { ...(w.Module || {}), onRuntimeInitialized: () => resolve(w.Module) };
      const script = document.createElement("script");
      script.src = builtinUrl("vendor/wawoff2/decompress_binding.js");
      script.onerror = () => reject(new Error("woff2 解码器加载失败"));
      document.head.appendChild(script);
      const t0 = performance.now();
      const timer = setInterval(() => {
        const m = w.Module;
        if (m && m.calledRun) {
          clearInterval(timer);
          resolve(m);
        } else if (performance.now() - t0 > 8000) {
          clearInterval(timer);
          reject(new Error("woff2 解码器初始化超时"));
        }
      }, 50);
    });
  }
  return woff2Promise;
}

async function woff2ToSfnt(u8: Uint8Array): Promise<Uint8Array> {
  const em: any = await loadWoff2Decoder();
  let fn = em.decompress;
  if (typeof fn !== "function") {
    await new Promise((r) => setTimeout(r, 100));
    fn = em.decompress;
  }
  if (typeof fn !== "function") throw new Error("woff2 解码器不可用");
  const out = fn(u8);
  if (!out) throw new Error("woff2 解码失败");
  return out instanceof Uint8Array ? out : new Uint8Array(out);
}

async function toSfnt(bytes: Uint8Array): Promise<Uint8Array> {
  const tag = tagAt(bytes, 0);
  if (tag === "wOFF") return woffToSfnt(bytes);
  if (tag === "wOF2") return woff2ToSfnt(bytes);
  if (tag === "ttcf") throw new Error("暂不支持字体集合（ttc）");
  return bytes;
}

async function subsetSfnt(sfnt: Uint8Array, text: string): Promise<Uint8Array> {
  const ex = await loadHarfbuzz();
  const input = ex.hb_subset_input_create_or_fail();
  if (!input) throw new Error("harfbuzz 初始化子集参数失败");

  try {
    const ptr = ex.malloc(sfnt.byteLength);
    new Uint8Array(ex.memory.buffer).set(sfnt, ptr);
    const blob = ex.hb_blob_create(ptr, sfnt.byteLength, HB_MEMORY_MODE_WRITABLE, 0, 0);
    const face = ex.hb_face_create(blob, 0);
    ex.hb_blob_destroy(blob);

    try {
      // 保留全部 layout feature（与直接使用完整字体一致）
      const features = ex.hb_subset_input_set(input, HB_SUBSET_SETS_LAYOUT_FEATURE_TAG);
      ex.hb_set_clear(features);
      ex.hb_set_invert(features);

      const unicodes = ex.hb_subset_input_unicode_set(input);
      for (const ch of text) {
        const cp = ch.codePointAt(0);
        if (cp !== undefined) ex.hb_set_add(unicodes, cp);
      }

      const subset = ex.hb_subset_or_fail(face, input);
      if (!subset) throw new Error("harfbuzz 子集化失败（字体可能损坏）");
      try {
        const result = ex.hb_face_reference_blob(subset);
        const offset = ex.hb_blob_get_data(result, 0);
        const length = ex.hb_blob_get_length(result);
        if (!length) {
          ex.hb_blob_destroy(result);
          throw new Error("子集字体为空");
        }
        const out = new Uint8Array(ex.memory.buffer).slice(offset, offset + length);
        ex.hb_blob_destroy(result);
        return out;
      } finally {
        ex.hb_face_destroy(subset);
      }
    } finally {
      ex.hb_face_destroy(face);
      ex.free(ptr);
    }
  } finally {
    ex.hb_subset_input_destroy(input);
  }
}

export interface SubsetResult {
  blob: Blob;
  format: "truetype" | "opentype";
  /** 原始字体字节数 / 子集字节数，用于日志/调试 */
  before: number;
  after: number;
}

/**
 * 把字体裁成「只包含 text 里出现的字」。
 * 失败（字体格式不支持/损坏）时返回 null，调用方回退为内联完整字体。
 */
export async function subsetFontBlob(blob: Blob, text: string): Promise<SubsetResult | null> {
  if (!text || !text.trim()) return null;
  try {
    const raw = new Uint8Array(await blob.arrayBuffer());
    const sfnt = await toSfnt(raw);
    const out = await subsetSfnt(sfnt, text);
    const tag = tagAt(out, 0);
    const format: "truetype" | "opentype" = tag === "OTTO" ? "opentype" : "truetype";
    const mime = format === "opentype" ? "font/otf" : "font/ttf";
    return {
      blob: new Blob([out as unknown as BlobPart], { type: mime }),
      format,
      before: raw.byteLength,
      after: out.byteLength,
    };
  } catch (e) {
    console.warn("字体子集化失败，将内联完整字体", e);
    return null;
  }
}
