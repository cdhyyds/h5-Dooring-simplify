import type { AssetRef, Layer, ShapeProps, TextProps, Work } from "./types";
import { DEFAULT_ANIMATION } from "./data/animations";
import { DEFAULT_FONT_KEY } from "./data/fonts";
import { nextZIndex, uid } from "./store";

export function createEmptyWork(name = "未命名作品"): Work {
  const now = Date.now();
  return {
    id: "w_" + now.toString(36) + Math.random().toString(36).slice(2, 6),
    name,
    canvas: { width: 375, height: 738 },
    turning: "layer",
    createdAt: now,
    updatedAt: now,
    pages: [
      {
        id: uid("page"),
        background: { color: "#ffffff" },
        layers: [],
      },
    ],
  };
}

const TEXT_PRESETS: Record<string, Partial<TextProps> & { w: number; h: number; text: string }> = {
  h1: { w: 300, h: 60, text: "大标题", fontSize: 40, lineHeight: 1.2, weight: "bold", letterSpacing: 2 },
  h2: { w: 280, h: 40, text: "小标题", fontSize: 24, lineHeight: 1.3, weight: "bold", letterSpacing: 1 },
  body: { w: 280, h: 80, text: "正文内容，双击可编辑", fontSize: 16, lineHeight: 1.6, weight: "normal", letterSpacing: 0 },
};

export function createTextLayer(preset: "h1" | "h2" | "body", canvasW: number, zIndex = 1): Layer {
  const p = TEXT_PRESETS[preset];
  return {
    id: uid("text"),
    type: "text",
    name: p.text,
    x: Math.round((canvasW - p.w) / 2),
    y: 120,
    width: p.w,
    height: p.h,
    zIndex,
    opacity: 1,
    animation: { ...DEFAULT_ANIMATION },
    text: {
      html: `<p>${p.text}</p>`,
      fontKey: DEFAULT_FONT_KEY,
      fontSize: p.fontSize!,
      lineHeight: p.lineHeight!,
      letterSpacing: p.letterSpacing!,
      color: "rgba(31,35,41,1)",
      align: "center",
      weight: p.weight as any,
    },
  };
}

export function createImageLayer(ref: AssetRef, naturalW: number, naturalH: number, zIndex = 1): Layer {
  // 默认按宽度 200 等比缩放
  const width = Math.min(200, naturalW || 200);
  const height = naturalH ? Math.round((width / naturalW) * naturalH) : width;
  return {
    id: uid("img"),
    type: "image",
    name: "图片",
    x: 88,
    y: 200,
    width,
    height,
    zIndex,
    opacity: 1,
    animation: { ...DEFAULT_ANIMATION },
    image: {
      src: ref,
      baseW: width,
      baseH: height,
      crop: { left: 0, top: 0, width, height },
      radius: 0,
    },
  };
}

export function createShapeLayer(kind: ShapeProps["kind"], zIndex = 1): Layer {
  return {
    id: uid("shape"),
    type: "shape",
    name: kind === "circle" ? "圆形" : kind === "line" ? "线条" : "矩形",
    x: 60,
    y: 260,
    width: kind === "line" ? 240 : 160,
    height: kind === "line" ? 2 : 120,
    zIndex,
    opacity: 1,
    animation: { ...DEFAULT_ANIMATION },
    shape: {
      kind,
      fill: kind === "line" ? "" : "rgba(37,99,235,0.16)",
      border: "rgba(37,99,235,1)",
      borderWidth: kind === "line" ? 0 : 1,
      radius: 8,
    },
  };
}

export function appendLayer(work: Work, pageIndex: number, layer: Layer) {
  const page = work.pages[pageIndex];
  layer.zIndex = nextZIndex(page.layers);
  page.layers.push(layer);
}
