// ─────────────────────────────────────────────────────────────
// 数据模型：作品 / 页面 / 图层
// 采用「绝对定位 + 逐元素动画」的结构，与翻页 H5 的渲染方式一致，
// 因此编辑器所见即为导出所得。
// ─────────────────────────────────────────────────────────────

/** 入场动画类型（与 7 个关键帧模板一一对应） */
export type AnimType =
  | "none"
  | "fadeIn"
  | "pullUp"
  | "pullDown"
  | "expandOpen"
  | "expandFadeIn"
  | "fadeInLeft"
  | "flipInX";

export type Easing = "linear" | "ease" | "ease-in" | "ease-out" | "ease-in-out";

export interface Animation {
  type: AnimType;
  /** 延迟（毫秒） */
  delay: number;
  /** 时长（毫秒） */
  duration: number;
  easing: Easing;
}

/** 素材引用：内置素材随应用打包；本地素材存 IndexedDB（Blob） */
export type AssetRef =
  | { kind: "builtin"; path: string }
  | { kind: "local"; id: string; name?: string };

export type Align = "left" | "center" | "right" | "justify";

export interface TextProps {
  /** 富文本内容（允许 <p> / <span> 等简单标签） */
  html: string;
  /** 字体 key，见 src/data/fonts.ts */
  fontKey: string;
  fontSize: number;
  /** 无单位倍数 */
  lineHeight: number;
  /** 百分比，5 表示 0.05em */
  letterSpacing: number;
  color: string;
  align: Align;
  weight: "normal" | "bold";
}

export interface ImageProps {
  src: AssetRef;
  /** 原图在画布中的完整展示尺寸（未裁切时） */
  baseW: number;
  baseH: number;
  /** 裁切窗口（相对 base 坐标系） */
  crop: { left: number; top: number; width: number; height: number };
  radius: number;
  /** 改宽/高时是否保持比例（默认锁） */
  lockAspect?: boolean;
}

export type ShapeKind =
  | "rect"
  | "circle"
  | "line"
  | "diamond"
  | "triangle"
  | "arrowDown"
  | "arrowUp"
  | "arrowLeft"
  | "arrowRight";

export interface ShapeProps {
  kind: ShapeKind;
  fill: string;
  border: string;
  borderWidth: number;
  radius: number;
}

export type LayerType = "text" | "image" | "shape" | "group";

export interface Layer {
  id: string;
  type: LayerType;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
  zIndex: number;
  opacity: number;
  /** 旋转角度（度，顺时针，绕元素中心） */
  rotation?: number;
  locked?: boolean;
  visible?: boolean;
  animation?: Animation;
  text?: TextProps;
  image?: ImageProps;
  shape?: ShapeProps;
  /** 组合的子元素（坐标相对组合） */
  children?: Layer[];
}

export interface PageBackground {
  color: string;
  image?: AssetRef;
}

export interface Page {
  id: string;
  background: PageBackground;
  layers: Layer[];
}

export type Turning = "layer" | "slide";

/** 素材类型：图片 / 音频 */
export type AssetKind = "image" | "audio";

/** 作品自己的素材（内置素材不在这里，它是只读资源库） */
export interface WorkAsset {
  id: string;
  name: string;
  mime: string;
  /** 图片 / 音频；缺省按图片处理（兼容旧数据） */
  kind?: AssetKind;
  /** 所属素材夹（作品级） */
  folderId?: string;
}

/** 作品的素材夹 */
export interface AssetFolder {
  id: string;
  name: string;
  /** 所属素材类型；缺省按 "image" 处理（兼容旧工作区数据） */
  kind?: AssetKind;
}

/**
 * 通用素材：不属于任何作品、所有作品都可以「复制一份」使用的素材。
 * Blob 存在 IndexedDB（asset:*），这里只是索引。
 */
export interface GlobalAsset {
  id: string;
  name: string;
  mime: string;
  kind: AssetKind;
  /** 所属通用素材夹 */
  folderId?: string;
  createdAt: number;
}

export interface Work {
  id: string;
  name: string;
  canvas: { width: number; height: number };
  turning: Turning;
  music?: AssetRef;
  pages: Page[];
  /** 本作品上传的素材清单（Blob 存在 IndexedDB，这里只是索引） */
  assets?: WorkAsset[];
  /** 素材夹 */
  assetFolders?: AssetFolder[];
  createdAt: number;
  updatedAt: number;
}

// ── 列表页用的轻量摘要 ──
export interface WorkSummary {
  id: string;
  name: string;
  pageCount: number;
  updatedAt: number;
  /** 第一页的封面（内联样式，用于列表缩略图） */
  cover?: string;
}
