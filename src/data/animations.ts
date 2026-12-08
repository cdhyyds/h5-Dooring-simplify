import type { Animation, AnimType } from "../types";
import { clampNum, cssIdent } from "../sanitize";

export interface AnimMeta {
  type: AnimType;
  label: string;
  /** 面板上的小示意图（纯 CSS，不依赖图片） */
  preview: string;
}

export const ANIM_LIST: AnimMeta[] = [
  { type: "none", label: "无动画", preview: "" },
  { type: "fadeIn", label: "淡入", preview: "opacity" },
  { type: "pullUp", label: "向上展开", preview: "scaleY" },
  { type: "pullDown", label: "向下展开", preview: "scaleY" },
  { type: "expandOpen", label: "弹入", preview: "scale" },
  { type: "expandFadeIn", label: "弹性淡入", preview: "scale" },
  { type: "fadeInLeft", label: "左侧滑入", preview: "left" },
  { type: "flipInX", label: "3D 翻转", preview: "flip" },
];

export const ANIM_LABEL: Record<AnimType, string> = Object.fromEntries(
  ANIM_LIST.map((a) => [a.type, a.label])
) as Record<AnimType, string>;

/** 7 套常用入场关键帧（从早期翻页 H5 项目提取，逐字复用） */
const KEYFRAMES: Record<string, string> = {
  fadeIn: `0% { transform-origin: center center; opacity: 0; }
  100% { transform-origin: center center; opacity: 1; }`,
  pullUp: `0% { opacity: 0; transform: scaleY(0.1) translateZ(0px); transform-origin: 50% 100%; }
  40% { opacity: 1; transform: scaleY(1.02); transform-origin: 50% 100%; }
  60% { transform: scaleY(0.98); transform-origin: 50% 100%; }
  80% { transform: scaleY(1.01); transform-origin: 50% 100%; }
  100% { transform: scaleY(1); transform-origin: 50% 100%; opacity: 1; }`,
  pullDown: `0% { opacity: 0; transform: scaleY(0.1) translateZ(0px); transform-origin: 50% 0%; }
  40% { opacity: 1; transform: scaleY(1.02) translateZ(0px); transform-origin: 50% 0%; }
  60% { transform: scaleY(0.98) translateZ(0px); transform-origin: 50% 0%; }
  80% { transform: scaleY(1.01) translateZ(0px); transform-origin: 50% 0%; }
  100% { transform: scaleY(1) translateZ(0px); transform-origin: 50% 0%; opacity: 1; }`,
  expandOpen: `0% { transform-origin: center center; opacity: 0; transform: scale(1.8) translateZ(0px); }
  50% { transform-origin: center center; opacity: 1; transform: scale(0.95) translateZ(0px); }
  80% { transform-origin: center center; transform: scale(1.05) translateZ(0px); }
  90% { transform-origin: center center; transform: scale(0.98) translateZ(0px); }
  100% { transform-origin: center center; transform: scale(1) translateZ(0px); opacity: 1; }`,
  expandFadeIn: `0% { transform-origin: center center; transform: rotate3d(0, 0, 1, 0deg) perspective(0px) skew(0deg, 0deg) scale(0, 0); transition-timing-function: linear; opacity: 0; }
  60% { transform-origin: center center; transform: rotate3d(0, 0, 1, 0deg) perspective(0px) skew(0deg, 0deg) scale(1.1, 1.1); transition-timing-function: linear; opacity: 1; }
  80% { transform-origin: center center; transform: rotate3d(0, 0, 1, 0deg) perspective(0px) skew(0deg, 0deg) scale(0.9, 0.9); transition-timing-function: linear; opacity: 1; }
  100% { transform-origin: center center; transform: rotate3d(0, 0, 1, 0deg) perspective(0px) skew(0deg, 0deg) scale(1, 1); transition-timing-function: linear; opacity: 1; }`,
  fadeInLeft: `0% { transform-origin: center center; opacity: 0; transform: translate3d(-100%, 0px, 0px); }
  100% { transform-origin: center center; opacity: 1; transform: translate3d(0px, 0px, 0px); }`,
  flipInX: `0% { backface-visibility: visible; transform-origin: center center; transform: perspective(400px) rotateX(90deg); opacity: 0; }
  40% { backface-visibility: visible; transform-origin: center center; transform: perspective(400px) rotateX(-10deg); }
  70% { backface-visibility: visible; transform-origin: center center; transform: perspective(400px) rotateX(10deg); }
  100% { backface-visibility: visible; transform-origin: center center; transform: perspective(400px) rotateX(0deg); opacity: 1; }`,
};

export const DEFAULT_ANIMATION: Animation = {
  type: "fadeIn",
  delay: 300,
  duration: 1000,
  easing: "ease-out",
};

/** 动画类名前缀：animation_enter_<layerId>（与原作保持一致） */
export const animClass = (layerId: string) => `animation_enter_${cssIdent(layerId)}`;

const ANIM_TYPE_SET = new Set(Object.keys(KEYFRAMES) as AnimType[]);
const EASING_SET = new Set(["linear", "ease", "ease-in", "ease-out", "ease-in-out"]);

/** 为一个图层生成 @keyframes + 播放规则 */
export function animCssFor(layerId: string, anim: Animation): string {
  if (!anim || anim.type === "none") return "";
  const body = KEYFRAMES[anim.type];
  if (!body || !ANIM_TYPE_SET.has(anim.type)) return "";
  // 时间/缓动来自数据，导出的 CSS 不能直接拼未校验的值
  const duration = Math.round(clampNum(anim.duration, 1000, 50, 60000));
  const delay = Math.round(clampNum(anim.delay, 300, 0, 60000));
  const easing = EASING_SET.has(anim.easing) ? anim.easing : "ease-out";
  const id = cssIdent(layerId);
  const name = `${anim.type}_${id}_0`;
  return `@keyframes ${name} { ${body} }
.${animClass(layerId)} {
  animation-duration: ${duration}ms;
  animation-delay: ${delay}ms;
  animation-timing-function: ${easing};
  animation-name: ${name};
  animation-iteration-count: 1;
  animation-direction: normal;
  animation-fill-mode: both;
}`;
}
