// AI 生图：前端类型、协议预设与 Tauri 命令封装
// - API Key 只保存在本机配置文件里（独立于工作区，不会随作品/ZIP 导出）
// - 所有网络请求由 Rust 侧代理，避免 WebView2 的 CORS / CSP 限制
import { invoke } from "@tauri-apps/api/core";

export type AiImageProtocol = "openai" | "gemini" | "dashscope" | "jimeng" | "bfl";

export interface AiImageProfile {
  id: string;
  name: string;
  protocol: AiImageProtocol;
  baseUrl: string;
  apiKey: string;
  model: string;
  /** 默认尺寸，如 1024x1792；留空则由调用方决定 */
  defaultSize?: string;
  /** 是否支持传入参考图 */
  supportsRefImage: boolean;
}

export interface AiImageConfig {
  activeProfileId?: string;
  profiles: AiImageProfile[];
}

export interface AiConfigResponse {
  /** 本机真实配置文件路径 */
  configPath: string;
  config: AiImageConfig;
}

export interface RefImageInput {
  name: string;
  mime: string;
  /** 纯 base64 或 data URL（Rust 侧均兼容） */
  base64: string;
}

export interface AiImageGenerateRequest {
  profileId: string;
  prompt: string;
  size?: string;
  /** 通用素材库中的参考图 asset id */
  refAssetIds?: string[];
  /** 前端临时上传的参考图 */
  refImages?: RefImageInput[];
  /** 是否请求原生透明背景 PNG（仅支持支持透明底的协议/模型） */
  transparent?: boolean;
  /** 是否带水印，默认 false（关闭） */
  watermark?: boolean;
}

export interface AiImageGenerateResponse {
  mime: string;
  base64: string;
  revisedPrompt?: string;
}

export interface AiTestResult {
  ok: boolean;
  message: string;
}

export interface AiProtocolPreset {
  /** 中文名称 */
  label: string;
  /** 默认 Base URL */
  baseUrl: string;
  /** 示例模型名 */
  model: string;
  /** API Key 输入框占位提示 */
  keyHint: string;
  /** 该协议是否支持传入参考图 */
  supportsRefImage: boolean;
  /** 该协议是否支持原生透明背景 PNG */
  supportsTransparent: boolean;
  /** 简要说明 */
  description: string;
}

/** 快捷平台模板：一键填入 Base URL / 模型名 / 协议与参考图能力 */
export interface AiQuickTemplate {
  id: string;
  label: string;
  protocol: AiImageProtocol;
  baseUrl: string;
  model: string;
  defaultSize: string;
  supportsRefImage: boolean;
  note: string;
}

export const AI_PROTOCOLS: Record<AiImageProtocol, AiProtocolPreset> = {
  openai: {
    label: "OpenAI 兼容（OpenAI / 智谱 / MiniMax / Recraft / 中转）",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-image-2.6-flare",
    keyHint: "sk-...",
    supportsRefImage: true,
    supportsTransparent: true,
    description:
      "支持标准 OpenAI /images/generations 与 /images/edits；自动适配智谱 BigModel（关水印）与 MiniMax H3-Image（JSON 编辑格式）。原生透明底取决于模型（如 gpt-image-2.6 / 2.5 / 1.5）。",
  },
  gemini: {
    label: "Google Gemini 原生（Nano Banana）",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-nano-banana-3",
    keyHint: "AIza...",
    supportsRefImage: true,
    supportsTransparent: true,
    description:
      "使用 Gemini v1beta generateContent 接口，支持 inlineData 参考图；Nano Banana 3 支持原生透明背景（imageConfig.background: TRANSPARENT）。",
  },
  dashscope: {
    label: "阿里百炼（Token Plan / 通义万相）",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com",
    model: "wan2.7-image",
    keyHint: "sk-sp-... 或 sk-...",
    supportsRefImage: true,
    supportsTransparent: false,
    description:
      "sk-sp- Key 与 wan2.7-image / wan2.7-image-pro / qwen-image 自动走同步 multimodal-generation 接口（已默认关水印）；传统万相模型自动走异步轮询。暂不支持原生透明底（参考图请避免带透明通道）。",
  },
  jimeng: {
    label: "即梦 / 火山方舟 Ark（Seedream）",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "doubao-seedream-5-5-261028",
    keyHint: "火山方舟 ARK API Key",
    supportsRefImage: true,
    supportsTransparent: true,
    description:
      "火山方舟 Seedream 5.5 / 5.0 同步接口，已默认关闭水印（watermark: false），原生支持透明背景 PNG（background: transparent）及多图参考。",
  },
  bfl: {
    label: "Black Forest Labs（FLUX 3.1 / FLUX.2）",
    baseUrl: "https://api.bfl.ai",
    model: "flux-3.1-image",
    keyHint: "BFL API Key（x-key）",
    supportsRefImage: true,
    supportsTransparent: false,
    description:
      "使用 x-key 鉴权与 polling_url 异步轮询，支持最多 10 张参考图与 1K/2K/4K 输出；暂不支持原生透明底。",
  },
};

/** 常用平台一键配置模板 */
export const AI_QUICK_TEMPLATES: AiQuickTemplate[] = [
  {
    id: "seedream-5.5",
    label: "火山 Seedream 5.5（透明PNG）",
    protocol: "jimeng",
    baseUrl: "https://ark.cn-beijing.volces.com/api/v3",
    model: "doubao-seedream-5-5-261028",
    defaultSize: "2K",
    supportsRefImage: true,
    note: "原生透明背景、已默认关水印",
  },
  {
    id: "gemini-nb3",
    label: "Gemini Nano Banana 3（透明PNG）",
    protocol: "gemini",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta",
    model: "gemini-nano-banana-3",
    defaultSize: "2K",
    supportsRefImage: true,
    note: "需付费档，原生透明背景",
  },
  {
    id: "bailian-wan27",
    label: "阿里百炼 Token Plan（wan2.7-image）",
    protocol: "dashscope",
    baseUrl: "https://token-plan.cn-beijing.maas.aliyuncs.com",
    model: "wan2.7-image",
    defaultSize: "1024x1024",
    supportsRefImage: true,
    note: "sk-sp- Key 专用域名",
  },
  {
    id: "openai-gpt-image-2.6",
    label: "OpenAI GPT Image 2.6 Flare",
    protocol: "openai",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-image-2.6-flare",
    defaultSize: "1024x1024",
    supportsRefImage: true,
    note: "质量高，gpt-image-1 已关停",
  },
  {
    id: "zhipu-glm-image",
    label: "智谱 BigModel（GLM-Image）",
    protocol: "openai",
    baseUrl: "https://open.bigmodel.cn/api/paas/v4",
    model: "glm-image",
    defaultSize: "1280x1280",
    supportsRefImage: false,
    note: "仅文生图，已默认关水印",
  },
  {
    id: "minimax-h3",
    label: "MiniMax（H3-Image）",
    protocol: "openai",
    baseUrl: "https://api.minimax.cn/v1",
    model: "MiniMax-H3-Image",
    defaultSize: "2K",
    supportsRefImage: true,
    note: "自动走 JSON 参考图编辑格式",
  },
  {
    id: "bfl-flux31",
    label: "BFL FLUX 3.1 Image",
    protocol: "bfl",
    baseUrl: "https://api.bfl.ai",
    model: "flux-3.1-image",
    defaultSize: "2K",
    supportsRefImage: true,
    note: "x-key 鉴权 + 异步轮询",
  },
  {
    id: "recraft-v41",
    label: "Recraft V4.1（设计/图标）",
    protocol: "openai",
    baseUrl: "https://external.api.recraft.ai/v1",
    model: "recraftv4_1",
    defaultSize: "1024x1024",
    supportsRefImage: true,
    note: "OpenAI 兼容接口",
  },
];

/** 贴合 H5 竖屏与高清素材场景的常用尺寸预设 */
export const AI_SIZE_PRESETS: { label: string; value: string }[] = [
  { label: "竖屏 9:16（1024x1792）", value: "1024x1792" },
  { label: "方图 1:1（1024x1024）", value: "1024x1024" },
  { label: "方图高清（1280x1280）", value: "1280x1280" },
  { label: "横图 4:3（1024x768）", value: "1024x768" },
  { label: "宽屏 16:9（1792x1024）", value: "1792x1024" },
  { label: "1K 档位", value: "1K" },
  { label: "2K 档位（推荐）", value: "2K" },
  { label: "4K 档位", value: "4K" },
  { label: "自定义", value: "custom" },
];

/** 快捷提示词标签 */
export const AI_STYLE_TAGS: string[] = [
  "扁平插画",
  "渐变背景",
  "儿童绘本",
  "透明感贴纸",
  "简约卡片",
  "校园清新",
];

/** 是否运行在带 Rust 后端的 Tauri 桌面环境 */
export function isAiImageSupported(): boolean {
  return typeof window !== "undefined" && Boolean((window as any).__TAURI_INTERNALS__);
}

async function invokeAi<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  if (!isAiImageSupported()) {
    throw new Error("AI 生图功能仅在桌面版可用");
  }
  return invoke<T>(cmd, args);
}

/** 读取本机 AI 配置（含配置文件真实路径） */
export function getAiConfig(): Promise<AiConfigResponse> {
  return invokeAi<AiConfigResponse>("ai_config_get");
}

/** 保存 AI 配置到本机，返回真实配置文件路径 */
export function saveAiConfig(config: AiImageConfig): Promise<string> {
  return invokeAi<string>("ai_config_save", { config });
}

/** 测试某个模型配置的连通性 */
export function testAiConnection(profile: AiImageProfile): Promise<AiTestResult> {
  return invokeAi<AiTestResult>("ai_test_connection", { profile });
}

/** 调用模型生成图片，返回 base64 结果 */
export function generateAiImage(
  req: AiImageGenerateRequest
): Promise<AiImageGenerateResponse> {
  return invokeAi<AiImageGenerateResponse>("ai_image_generate", { request: req });
}

/** 把 base64（兼容 data URL 前缀）转成 File */
export function base64ToFile(base64: string, mime: string, name: string): File {
  const raw = (base64 || "").trim();
  const pure = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;
  const binary = atob(pure.replace(/\s+/g, ""));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new File([bytes], name, { type: mime || "image/png" });
}
