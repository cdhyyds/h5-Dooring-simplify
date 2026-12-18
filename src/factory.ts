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

// ── 图形预设：常用卡片/胶囊/徽章/序号点/箭头，拼版式不用从零调属性 ──
export type ShapePreset =
  | "card"
  | "pill"
  | "pillLight"
  | "badge"
  | "circleNum"
  | "diamond"
  | "arrowDown"
  | "arrowRight"
  | "arrowLeft"
  | "arrowUp";

export const SHAPE_PRESETS: { key: ShapePreset; label: string }[] = [
  { key: "card", label: "圆角卡片" },
  { key: "pill", label: "胶囊" },
  { key: "pillLight", label: "描边胶囊" },
  { key: "badge", label: "徽章" },
  { key: "circleNum", label: "序号圆点" },
  { key: "diamond", label: "菱形" },
  { key: "arrowDown", label: "箭头 ↓" },
  { key: "arrowRight", label: "箭头 →" },
  { key: "arrowLeft", label: "箭头 ←" },
  { key: "arrowUp", label: "箭头 ↑" },
];

const NONE_BORDER = "rgba(0,0,0,0)";

export function createPresetShape(preset: ShapePreset, canvasW: number, zIndex = 1): Layer {
  const centerX = (w: number) => Math.max(8, Math.round((canvasW - w) / 2));

  if (preset === "circleNum") {
    const size = 24;
    const circle: Layer = {
      id: uid("shape"),
      type: "shape",
      name: "圆点",
      x: 0,
      y: 0,
      width: size,
      height: size,
      zIndex: 1,
      opacity: 1,
      shape: { kind: "circle", fill: "rgba(75,46,100,1)", border: NONE_BORDER, borderWidth: 0, radius: 0 },
    };
    const num: Layer = {
      id: uid("text"),
      type: "text",
      name: "序号",
      x: 0,
      y: 2,
      width: size,
      height: 20,
      zIndex: 2,
      opacity: 1,
      text: {
        html: "<p>1</p>",
        fontKey: DEFAULT_FONT_KEY,
        fontSize: 14,
        lineHeight: 1.2,
        letterSpacing: 0,
        color: "rgba(255,255,255,1)",
        align: "center",
        weight: "bold",
      },
    };
    return {
      id: uid("group"),
      type: "group",
      name: "序号圆点",
      x: centerX(size),
      y: 220,
      width: size,
      height: size,
      zIndex,
      opacity: 1,
      animation: { ...DEFAULT_ANIMATION },
      children: [circle, num],
    };
  }

  if (preset === "card") {
    return {
      id: uid("shape"),
      type: "shape",
      name: "圆角卡片",
      x: centerX(300),
      y: 120,
      width: 300,
      height: 420,
      zIndex,
      opacity: 1,
      animation: { ...DEFAULT_ANIMATION },
      shape: { kind: "rect", fill: "rgba(255,255,255,1)", border: "rgba(200,196,222,1)", borderWidth: 2, radius: 20 },
    };
  }
  if (preset === "pill" || preset === "pillLight") {
    const light = preset === "pillLight";
    const w = light ? 180 : 150;
    const h = 44;
    return {
      id: uid("shape"),
      type: "shape",
      name: light ? "描边胶囊" : "胶囊",
      x: centerX(w),
      y: 140,
      width: w,
      height: h,
      zIndex,
      opacity: 1,
      animation: { ...DEFAULT_ANIMATION },
      shape: {
        kind: "rect",
        fill: light ? "rgba(255,255,255,1)" : "rgba(75,46,100,1)",
        border: light ? "rgba(127,184,230,1)" : NONE_BORDER,
        borderWidth: light ? 2 : 0,
        radius: h / 2,
      },
    };
  }
  if (preset === "badge") {
    return {
      id: uid("shape"),
      type: "shape",
      name: "徽章",
      x: centerX(96),
      y: 200,
      width: 96,
      height: 30,
      zIndex,
      opacity: 1,
      animation: { ...DEFAULT_ANIMATION },
      shape: { kind: "rect", fill: "rgba(245,158,11,1)", border: NONE_BORDER, borderWidth: 0, radius: 8 },
    };
  }
  if (preset === "diamond") {
    return {
      id: uid("shape"),
      type: "shape",
      name: "菱形",
      x: centerX(140),
      y: 220,
      width: 140,
      height: 86,
      zIndex,
      opacity: 1,
      animation: { ...DEFAULT_ANIMATION },
      shape: { kind: "diamond", fill: "rgba(214,247,255,1)", border: "rgba(74,168,224,1)", borderWidth: 2, radius: 0 },
    };
  }
  if (preset === "arrowDown" || preset === "arrowRight" || preset === "arrowLeft" || preset === "arrowUp") {
    const vertical = preset === "arrowDown" || preset === "arrowUp";
    const w = vertical ? 30 : 48;
    const h = vertical ? 48 : 30;
    const label = preset === "arrowDown" ? "向下箭头" : preset === "arrowUp" ? "向上箭头" : preset === "arrowLeft" ? "向左箭头" : "向右箭头";
    return {
      id: uid("shape"),
      type: "shape",
      name: label,
      x: centerX(w),
      y: 220,
      width: w,
      height: h,
      zIndex,
      opacity: 1,
      animation: { ...DEFAULT_ANIMATION },
      shape: {
        kind: preset,
        fill: "rgba(245,158,11,1)",
        border: NONE_BORDER,
        borderWidth: 0,
        radius: 0,
      },
    };
  }
  // 兜底：理论上不会走到
  return createShapeLayer("rect", zIndex);
}
