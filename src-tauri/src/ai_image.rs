// AI 生图后端代理模块：统一在 Rust 侧发起 HTTP 请求，支持 4 种协议
// API Key 只保存在本机 <config_dir>/h5-anim-studio/ai-config.json（独立于工作区）
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Duration;

use base64::Engine;
use reqwest::multipart::{Form, Part};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::{json, Value};

use crate::workspace;

/// 生图请求超时（秒）
const GENERATE_TIMEOUT_SECS: u64 = 120;
/// 连接测试超时（秒）
const TEST_TIMEOUT_SECS: u64 = 15;
/// 百炼任务轮询间隔（秒）
const DASHSCOPE_POLL_INTERVAL_SECS: u64 = 2;
/// 百炼任务最大轮询次数（45 次 × 2 秒 = 90 秒）
const DASHSCOPE_MAX_POLLS: usize = 45;
/// BFL FLUX 任务轮询间隔（秒）
const BFL_POLL_INTERVAL_SECS: u64 = 2;
/// BFL FLUX 任务最大轮询次数（60 次 × 2 秒 = 120 秒）
const BFL_MAX_POLLS: usize = 60;

fn default_true() -> bool {
    true
}

// ---------------------------------------------------------------------------
// 数据结构（与前端 camelCase 对齐）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
pub enum AiImageProtocol {
    Openai,
    Gemini,
    Dashscope,
    Jimeng,
    Bfl,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiImageProfile {
    pub id: String,
    pub name: String,
    pub protocol: AiImageProtocol,
    pub base_url: String,
    #[serde(default)]
    pub api_key: String,
    pub model: String,
    #[serde(default)]
    pub default_size: Option<String>,
    #[serde(default = "default_true")]
    pub supports_ref_image: bool,
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiImageConfig {
    #[serde(default)]
    pub active_profile_id: Option<String>,
    #[serde(default)]
    pub profiles: Vec<AiImageProfile>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiConfigResponse {
    pub config_path: String,
    pub config: AiImageConfig,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RefImageInput {
    pub name: String,
    pub mime: String,
    /// 纯 base64 或 data URL（代码需兼容剥离 data:*;base64, 前缀）
    pub base64: String,
}

#[derive(Debug, Clone, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AiImageGenerateRequest {
    pub profile_id: String,
    pub prompt: String,
    #[serde(default)]
    pub size: Option<String>,
    /// 通用素材库中的参考图 asset id（后端直接从工作区 assets/<id>.json + .<ext> 安全读取）
    #[serde(default)]
    pub ref_asset_ids: Vec<String>,
    /// 前端临时上传的参考图
    #[serde(default)]
    pub ref_images: Vec<RefImageInput>,
    /// 是否请求原生透明背景 PNG（仅支持 OpenAI / Gemini Nano Banana 3 / 火山方舟 Seedream 5.x）
    #[serde(default)]
    pub transparent: bool,
    /// 是否带水印；留空时默认关闭水印（false），避免各平台自动打水印
    #[serde(default)]
    pub watermark: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiImageGenerateResponse {
    pub mime: String,
    pub base64: String,
    #[serde(default)]
    pub revised_prompt: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiTestResult {
    pub ok: bool,
    pub message: String,
}

// ---------------------------------------------------------------------------
// 配置文件路径与原子读写
// ---------------------------------------------------------------------------

/// AI 配置文件路径：<config_dir>/h5-anim-studio/ai-config.json（与 workspace.json 同目录）
pub fn config_path() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or_else(|| "无法定位用户配置目录".to_string())?;
    Ok(base.join("h5-anim-studio").join("ai-config.json"))
}

fn path_string(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

/// 从指定路径读取 AI 配置（文件不存在或为空时返回默认空配置）
fn read_config_from(path: &Path) -> Result<AiConfigResponse, String> {
    let config_path_str = path_string(path);
    if !path.exists() {
        return Ok(AiConfigResponse {
            config_path: config_path_str,
            config: AiImageConfig::default(),
        });
    }
    let text = fs::read_to_string(path).map_err(|e| format!("读取 AI 配置失败：{e}"))?;
    if text.trim().is_empty() {
        return Ok(AiConfigResponse {
            config_path: config_path_str,
            config: AiImageConfig::default(),
        });
    }
    let config: AiImageConfig =
        serde_json::from_str(&text).map_err(|e| format!("解析 AI 配置失败：{e}"))?;
    Ok(AiConfigResponse {
        config_path: config_path_str,
        config,
    })
}

/// 原子写入 AI 配置到指定路径：先写 `.tmp` 再重命名覆盖
fn save_config_to(path: &Path, cfg: &AiImageConfig) -> Result<String, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败：{e}"))?;
    }
    let text = serde_json::to_string_pretty(cfg).map_err(|e| format!("序列化 AI 配置失败：{e}"))?;
    let mut tmp_os = path.as_os_str().to_os_string();
    tmp_os.push(".tmp");
    let tmp = PathBuf::from(tmp_os);
    fs::write(&tmp, text.as_bytes()).map_err(|e| {
        let _ = fs::remove_file(&tmp);
        format!("写入 AI 配置临时文件失败：{e}")
    })?;
    match fs::rename(&tmp, path) {
        Ok(()) => Ok(path_string(path)),
        Err(first_err) => {
            if path.exists() {
                fs::remove_file(path).map_err(|e| {
                    let _ = fs::remove_file(&tmp);
                    format!("覆盖 AI 配置失败：{e}")
                })?;
            }
            fs::rename(&tmp, path).map_err(|e| {
                let _ = fs::remove_file(&tmp);
                format!("写入 AI 配置失败：{e}（首次重命名错误：{first_err}）")
            })?;
            Ok(path_string(path))
        }
    }
}

/// 读取 AI 配置
pub fn read_config() -> Result<AiConfigResponse, String> {
    let path = config_path()?;
    read_config_from(&path)
}

/// 保存 AI 配置并返回真实配置文件路径
pub fn save_config(cfg: &AiImageConfig) -> Result<String, String> {
    let path = config_path()?;
    save_config_to(&path, cfg)
}

// ---------------------------------------------------------------------------
// 密钥与 URL 工具
// ---------------------------------------------------------------------------

/// 解析 API Key：支持普通字符串与 `env:环境变量名`（大小写不敏感）
pub fn resolve_api_key(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err("未填写 API Key".to_string());
    }
    let is_env = trimmed
        .get(..4)
        .map(|prefix| prefix.eq_ignore_ascii_case("env:"))
        .unwrap_or(false);
    if is_env {
        let name = trimmed[4..].trim();
        if name.is_empty() {
            return Err("未填写 API Key".to_string());
        }
        return match std::env::var(name) {
            Ok(value) => {
                let value = value.trim().to_string();
                if value.is_empty() {
                    Err(format!("未找到环境变量 `{name}`"))
                } else {
                    Ok(value)
                }
            }
            Err(_) => Err(format!("未找到环境变量 `{name}`")),
        };
    }
    Ok(trimmed.to_string())
}

/// 取 URL 的路径部分（不含查询串与锚点）
fn url_path(raw: &str) -> &str {
    let no_query = raw.split(|c| c == '?' || c == '#').next().unwrap_or(raw);
    if let Some(idx) = no_query.find("://") {
        let after_scheme = &no_query[idx + 3..];
        match after_scheme.find('/') {
            Some(pos) => &after_scheme[pos..],
            None => "",
        }
    } else {
        no_query
    }
}

/// 判断单个路径段是否为版本段（如 v1、v2、v3、v1beta）
fn is_version_segment(seg: &str) -> bool {
    let bytes = seg.as_bytes();
    if bytes.len() < 2 || (bytes[0] != b'v' && bytes[0] != b'V') || !bytes[1].is_ascii_digit() {
        return false;
    }
    bytes[1..]
        .iter()
        .all(|b| b.is_ascii_alphanumeric() || *b == b'-' || *b == b'_' || *b == b'.')
}

/// 路径中是否包含 `/v1`、`/v2` 之类的版本段
fn has_version_segment(raw: &str) -> bool {
    url_path(raw)
        .split('/')
        .filter(|seg| !seg.is_empty())
        .any(is_version_segment)
}

/// OpenAI 兼容接口 Base：去掉末尾 `/`，路径为空或不含 `/v` 版本段时自动补 `/v1`
fn openai_base(raw: &str) -> String {
    let base = raw.trim().trim_end_matches('/').to_string();
    if base.is_empty() {
        return base;
    }
    if has_version_segment(&base) {
        return base;
    }
    format!("{base}/v1")
}

/// Gemini API Base：去掉末尾 `/`，不包含 `/v1` 时补 `/v1beta`
fn gemini_api_base(base: &str) -> String {
    let trimmed = base.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.contains("/v1") {
        trimmed.to_string()
    } else {
        format!("{trimmed}/v1beta")
    }
}

/// Gemini 原生生图接口地址：不可信的 key 不要拼在 URL query 中
fn gemini_endpoint(base: &str, model: &str) -> String {
    let api_base = gemini_api_base(base);
    let model = model.trim().trim_start_matches('/');
    let model = model.strip_prefix("models/").unwrap_or(model);
    format!("{api_base}/models/{model}:generateContent")
}

/// 阿里百炼接口 Origin：去掉末尾 `/` 与末尾 `/api/v1`
fn dashscope_origin(base: &str) -> String {
    let mut s = base.trim().trim_end_matches('/').to_string();
    loop {
        if let Some(rest) = s.strip_suffix("/api/v1") {
            s = rest.trim_end_matches('/').to_string();
        } else {
            break;
        }
    }
    s
}

/// 即梦 / 火山方舟 Ark Base：去掉末尾 `/`，不含 `/api/v3` 且不含 `/v` 段时补 `/api/v3`
fn jimeng_base(base: &str) -> String {
    let trimmed = base.trim().trim_end_matches('/');
    if trimmed.is_empty() {
        return String::new();
    }
    if trimmed.contains("/api/v3") || has_version_segment(trimmed) {
        trimmed.to_string()
    } else {
        format!("{trimmed}/api/v3")
    }
}

/// 即梦生图接口地址
fn jimeng_endpoint(base: &str) -> String {
    let b = jimeng_base(base);
    format!("{b}/images/generations")
}

/// 百炼尺寸格式：`1024x1792` -> `1024*1792`
fn dashscope_size(size: &str) -> String {
    size.trim().replace(|c: char| c == 'x' || c == 'X', "*")
}

/// 把常见尺寸或比例归一化为 Gemini 支持的 aspectRatio
fn size_to_aspect_ratio(size: &str) -> Option<&'static str> {
    let norm = size.trim().to_ascii_lowercase().replace(' ', "");
    match norm.as_str() {
        "9:16" | "1024x1792" | "768x1344" | "720x1280" => Some("9:16"),
        "1:1" | "1024x1024" | "512x512" | "2048x2048" | "1280x1280" => Some("1:1"),
        "4:3" | "1024x768" | "1344x1024" | "1472x1088" => Some("4:3"),
        "16:9" | "1792x1024" | "1344x768" | "1728x960" | "3840x2160" => Some("16:9"),
        "3:4" | "768x1024" | "896x1152" | "1088x1472" => Some("3:4"),
        "21:9" => Some("21:9"),
        "3:2" | "1568x1056" => Some("3:2"),
        "2:3" | "1056x1568" => Some("2:3"),
        "4:5" => Some("4:5"),
        "5:4" => Some("5:4"),
        _ => None,
    }
}

/// 把 `1K` / `2K` / `4K` 归一化为 Gemini `imageConfig.imageSize`
fn size_to_gemini_image_size(size: &str) -> Option<&'static str> {
    match size.trim().to_ascii_uppercase().as_str() {
        "1K" => Some("1K"),
        "2K" => Some("2K"),
        "4K" => Some("4K"),
        _ => None,
    }
}

/// 是否为 MiniMax OpenAI 兼容图像接口
fn is_minimax_base(base: &str) -> bool {
    base.to_ascii_lowercase().contains("minimax")
}

/// 是否为智谱 BigModel 图像接口
fn is_zhipu_base(base: &str) -> bool {
    base.to_ascii_lowercase().contains("bigmodel.cn")
}

/// 判断尺寸字符串是否为 `1K` / `1.5K` / `2K` / `4K` 等档位写法
fn is_resolution_tier(size: &str) -> bool {
    matches!(
        size.trim().to_ascii_uppercase().as_str(),
        "1K" | "1.5K" | "2K" | "4K"
    )
}

/// BFL FLUX 生图端点：兼容只填 origin、带 `/v1`、或已填完整模型路径
fn bfl_endpoint(base: &str, model: &str) -> String {
    let trimmed = base.trim().trim_end_matches('/');
    let path = url_path(trimmed);
    if path.to_ascii_lowercase().contains("/flux-") {
        return trimmed.to_string();
    }
    let api_base = openai_base(trimmed);
    let m = model.trim().trim_start_matches('/');
    format!("{api_base}/{m}")
}

/// 解析 `宽x高` / `宽*高` 像素尺寸
fn parse_pixel_size(size: &str) -> Option<(u32, u32)> {
    let s = size.trim();
    let (w, h) = s.split_once(|c| c == 'x' || c == 'X' || c == '*')?;
    let w = w.trim().parse::<u32>().ok()?;
    let h = h.trim().parse::<u32>().ok()?;
    if w == 0 || h == 0 {
        return None;
    }
    Some((w, h))
}

/// 剥离 `data:image/png;base64,...` 前缀，返回 (MIME, 纯 base64 内容)
fn strip_data_url(s: &str) -> (Option<String>, &str) {
    let trimmed = s.trim();
    let is_data = trimmed
        .get(..5)
        .map(|prefix| prefix.eq_ignore_ascii_case("data:"))
        .unwrap_or(false);
    if !is_data {
        return (None, trimmed);
    }
    let Some(rest) = trimmed.get(5..) else {
        return (None, trimmed);
    };
    let Some((meta, payload)) = rest.split_once(',') else {
        return (None, trimmed);
    };
    let mime = meta
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .to_ascii_lowercase();
    let mime_opt = if mime.is_empty() || !mime.contains('/') {
        None
    } else {
        Some(mime)
    };
    (mime_opt, payload.trim())
}

// ---------------------------------------------------------------------------
// 图片编码辅助
// ---------------------------------------------------------------------------

fn encode_base64(bytes: &[u8]) -> String {
    base64::engine::general_purpose::STANDARD.encode(bytes)
}

fn decode_base64(input: &str) -> Result<Vec<u8>, String> {
    let cleaned: String = input.chars().filter(|c| !c.is_whitespace()).collect();
    if cleaned.is_empty() {
        return Err("图片 base64 为空".to_string());
    }
    if let Ok(bytes) = base64::engine::general_purpose::STANDARD.decode(&cleaned) {
        return Ok(bytes);
    }
    let no_pad = cleaned.trim_end_matches('=');
    if let Ok(bytes) = base64::engine::general_purpose::STANDARD_NO_PAD.decode(no_pad) {
        return Ok(bytes);
    }
    if let Ok(bytes) = base64::engine::general_purpose::URL_SAFE.decode(&cleaned) {
        return Ok(bytes);
    }
    if let Ok(bytes) = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(no_pad) {
        return Ok(bytes);
    }
    Err("图片 base64 解码失败，请检查参考图数据".to_string())
}

fn detect_image_mime(bytes: &[u8]) -> &'static str {
    if bytes.starts_with(b"\x89PNG\r\n\x1a\n") {
        "image/png"
    } else if bytes.starts_with(&[0xFF, 0xD8, 0xFF]) {
        "image/jpeg"
    } else if bytes.len() >= 12 && bytes.starts_with(b"RIFF") && &bytes[8..12] == &b"WEBP"[..] {
        "image/webp"
    } else if bytes.starts_with(b"GIF87a") || bytes.starts_with(b"GIF89a") {
        "image/gif"
    } else if bytes.starts_with(b"BM") {
        "image/bmp"
    } else {
        "image/png"
    }
}

fn mime_from_ext(ext: &str) -> String {
    match ext
        .trim()
        .trim_start_matches('.')
        .to_ascii_lowercase()
        .as_str()
    {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "webp" => "image/webp",
        "gif" => "image/gif",
        "bmp" => "image/bmp",
        _ => "image/png",
    }
    .to_string()
}

fn ext_from_mime(mime: &str) -> &'static str {
    match mime.trim().to_ascii_lowercase().as_str() {
        "image/jpeg" | "image/jpg" => "jpg",
        "image/webp" => "webp",
        "image/gif" => "gif",
        "image/bmp" => "bmp",
        _ => "png",
    }
}

// ---------------------------------------------------------------------------
// 参考图读取（工作区素材或前端上传）
// ---------------------------------------------------------------------------

#[derive(Debug, Clone)]
struct RefImage {
    name: String,
    mime: String,
    bytes: Vec<u8>,
    base64: String,
}

fn validate_asset_id(id: &str) -> Result<&str, String> {
    let id = id.trim();
    if id.is_empty() {
        return Err("参考图素材 id 为空".to_string());
    }
    if id == "."
        || id == ".."
        || id.contains("..")
        || id.contains('/')
        || id.contains('\\')
        || id.contains(':')
        || id.contains('\0')
    {
        return Err(format!("非法素材 id：{id}"));
    }
    Ok(id)
}

/// 从工作区 assets/<id>.json + assets/<id>.<ext> 读取参考图（严格走 safe_path）
fn read_ref_asset(root: &Path, id: &str) -> Result<RefImage, String> {
    let id = validate_asset_id(id)?;
    let meta_rel = format!("assets/{id}.json");
    let meta_text = workspace::read_text(root, &meta_rel)?
        .ok_or_else(|| format!("参考图素材不存在：{id}"))?;
    let meta: Value = serde_json::from_str(&meta_text)
        .map_err(|e| format!("参考图素材元数据损坏（{id}）：{e}"))?;

    let ext_raw = meta
        .get("ext")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();
    let ext = if !ext_raw.is_empty() && ext_raw.chars().all(|c| c.is_ascii_alphanumeric()) {
        ext_raw.to_ascii_lowercase()
    } else {
        "bin".to_string()
    };
    let mime_meta = meta
        .get("mime")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim()
        .to_string();
    let name = meta
        .get("name")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or(id)
        .to_string();

    let mut bytes = workspace::read_binary(root, &format!("assets/{id}.{ext}"))?;
    if bytes.is_none() && ext != "bin" {
        bytes = workspace::read_binary(root, &format!("assets/{id}.bin"))?;
    }
    let bytes = bytes.ok_or_else(|| format!("参考图素材文件不存在：{id}"))?;
    if bytes.is_empty() {
        return Err(format!("参考图素材文件为空：{id}"));
    }
    let mime = if mime_meta.is_empty() {
        if ext == "bin" {
            detect_image_mime(&bytes).to_string()
        } else {
            mime_from_ext(&ext)
        }
    } else {
        mime_meta
    };
    let base64 = encode_base64(&bytes);
    Ok(RefImage {
        name,
        mime,
        bytes,
        base64,
    })
}

fn ref_from_input(input: &RefImageInput) -> Result<RefImage, String> {
    let (prefix_mime, raw_b64) = strip_data_url(&input.base64);
    let base64: String = raw_b64.chars().filter(|c| !c.is_whitespace()).collect();
    if base64.is_empty() {
        return Err("参考图 base64 为空".to_string());
    }
    let bytes = decode_base64(&base64)?;
    let mime = prefix_mime
        .filter(|m| !m.trim().is_empty())
        .or_else(|| {
            let m = input.mime.trim();
            if m.is_empty() {
                None
            } else {
                Some(m.to_ascii_lowercase())
            }
        })
        .unwrap_or_else(|| detect_image_mime(&bytes).to_string());
    let raw_name = input.name.trim();
    let name = if raw_name.is_empty() {
        format!("ref.{}", ext_from_mime(&mime))
    } else {
        raw_name.to_string()
    };
    Ok(RefImage {
        name,
        mime,
        bytes,
        base64,
    })
}

fn image_part(r: &RefImage) -> Part {
    let file_name = if r.name.trim().is_empty() {
        format!("ref.{}", ext_from_mime(&r.mime))
    } else {
        r.name.trim().to_string()
    };
    let part = Part::bytes(r.bytes.clone()).file_name(file_name.clone());
    if let Ok(part) = part.mime_str(&r.mime) {
        return part;
    }
    let part = Part::bytes(r.bytes.clone()).file_name(file_name);
    part.mime_str("application/octet-stream")
        .unwrap_or_else(|_| Part::bytes(r.bytes.clone()).file_name("ref.png"))
}

// ---------------------------------------------------------------------------
// HTTP 辅助
// ---------------------------------------------------------------------------

fn snippet(text: &str, max_chars: usize) -> String {
    let cleaned = text.trim();
    if cleaned.is_empty() {
        return "（空响应）".to_string();
    }
    let out: String = cleaned.chars().take(max_chars).collect();
    if cleaned.chars().count() > max_chars {
        format!("{out}…")
    } else {
        out
    }
}

fn extract_error_message(value: &Value) -> Option<String> {
    let obj = value.as_object()?;
    if let Some(err) = obj.get("error") {
        if let Some(s) = err.as_str() {
            let s = s.trim();
            if !s.is_empty() {
                return Some(s.to_string());
            }
        }
        if let Some(m) = err.get("message").and_then(|v| v.as_str()) {
            let m = m.trim();
            if !m.is_empty() {
                return Some(m.to_string());
            }
        }
    }
    for key in ["message", "msg", "error_message"] {
        if let Some(m) = obj.get(key).and_then(|v| v.as_str()) {
            let m = m.trim();
            if !m.is_empty() {
                return Some(m.to_string());
            }
        }
    }
    if let Some(output) = obj.get("output").and_then(|v| v.as_object()) {
        if let Some(m) = output.get("message").and_then(|v| v.as_str()) {
            let m = m.trim();
            if !m.is_empty() {
                return Some(m.to_string());
            }
        }
        if let Some(c) = output.get("code").and_then(|v| v.as_str()) {
            let c = c.trim();
            if !c.is_empty() {
                return Some(c.to_string());
            }
        }
    }
    if let Some(c) = obj.get("code").and_then(|v| v.as_str()) {
        let c = c.trim();
        if !c.is_empty() {
            return Some(c.to_string());
        }
    }
    None
}

fn error_detail_from_text(text: &str) -> String {
    if let Ok(value) = serde_json::from_str::<Value>(text) {
        if let Some(msg) = extract_error_message(&value) {
            return msg;
        }
    }
    snippet(text, 300)
}

fn net_err(label: &str, err: reqwest::Error) -> String {
    if err.is_timeout() {
        format!("{label}超时，请检查网络或稍后重试（{err}）")
    } else if err.is_connect() {
        format!("{label}无法连接服务器，请检查 Base URL 与网络（{err}）")
    } else {
        format!("{label}请求失败：{err}")
    }
}

async fn read_json_checked(resp: reqwest::Response, label: &str) -> Result<Value, String> {
    let status = resp.status();
    let text = resp
        .text()
        .await
        .map_err(|e| format!("{label}响应读取失败：{e}"))?;
    if !status.is_success() {
        return Err(format!(
            "{label}失败（HTTP {}）：{}",
            status.as_u16(),
            error_detail_from_text(&text)
        ));
    }
    serde_json::from_str(&text).map_err(|e| {
        format!(
            "{label}返回内容不是合法 JSON：{e}（{}）",
            snippet(&text, 200)
        )
    })
}

async fn download_image(client: &Client, raw_url: &str) -> Result<(String, Vec<u8>), String> {
    let url = raw_url.trim();
    if url.is_empty() {
        return Err("图片地址为空".to_string());
    }
    let is_data = url
        .get(..5)
        .map(|prefix| prefix.eq_ignore_ascii_case("data:"))
        .unwrap_or(false);
    if is_data {
        let (mime_opt, payload) = strip_data_url(url);
        let bytes = decode_base64(payload)?;
        let mime = mime_opt.unwrap_or_else(|| detect_image_mime(&bytes).to_string());
        return Ok((mime, bytes));
    }

    let resp = client
        .get(url)
        .send()
        .await
        .map_err(|e| net_err("下载图片", e))?;
    let status = resp.status();
    if !status.is_success() {
        let text = resp.text().await.unwrap_or_default();
        return Err(format!(
            "下载图片失败（HTTP {}）：{}",
            status.as_u16(),
            snippet(&text, 200)
        ));
    }
    let header_mime = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .map(|s| {
            s.split(';')
                .next()
                .unwrap_or(s)
                .trim()
                .to_ascii_lowercase()
        })
        .filter(|s| s.starts_with("image/"));
    let bytes = resp
        .bytes()
        .await
        .map_err(|e| format!("下载图片失败：{e}"))?;
    if bytes.is_empty() {
        return Err("下载图片内容为空".to_string());
    }
    let mime = header_mime.unwrap_or_else(|| detect_image_mime(&bytes).to_string());
    Ok((mime, bytes.to_vec()))
}

async fn sleep_secs(secs: u64) -> Result<(), String> {
    tauri::async_runtime::spawn_blocking(move || std::thread::sleep(Duration::from_secs(secs)))
        .await
        .map_err(|e| format!("等待任务轮询失败：{e}"))
}

// ---------------------------------------------------------------------------
// 1. OpenAI 兼容协议（文生图 + 参考图 edits）
// ---------------------------------------------------------------------------

/// 解析 OpenAI 兼容响应中的首项图片元数据（区分 b64_json / url / MiniMax data[].error）
enum OpenAiImageItem {
    B64 { data: String, revised_prompt: Option<String> },
    Url { url: String, revised_prompt: Option<String> },
}

fn parse_openai_item(value: &Value, label: &str) -> Result<OpenAiImageItem, String> {
    let item = value
        .get("data")
        .and_then(|v| v.as_array())
        .and_then(|arr| arr.first())
        .ok_or_else(|| {
            let detail =
                extract_error_message(value).unwrap_or_else(|| snippet(&value.to_string(), 300));
            format!("{label}未返回图片数据：{detail}")
        })?;
    // 适配 MiniMax 等平台：部分成功仍返回 HTTP 200，需检查 data[].error
    if let Some(err_val) = item.get("error").filter(|v| !v.is_null()) {
        let msg = if let Some(s) = err_val.as_str() {
            s.trim().to_string()
        } else {
            extract_error_message(&json!({ "error": err_val }))
                .unwrap_or_else(|| snippet(&err_val.to_string(), 300))
        };
        if !msg.is_empty() {
            return Err(format!("{label}失败：{msg}"));
        }
    }
    let revised_prompt = item
        .get("revised_prompt")
        .and_then(|v| v.as_str())
        .map(|s| s.trim().to_string())
        .filter(|s| !s.is_empty());

    if let Some(b64_json) = item
        .get("b64_json")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        return Ok(OpenAiImageItem::B64 {
            data: b64_json.to_string(),
            revised_prompt,
        });
    }
    if let Some(url) = item
        .get("url")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        return Ok(OpenAiImageItem::Url {
            url: url.to_string(),
            revised_prompt,
        });
    }
    Err(format!("{label}返回中没有 b64_json 或 url 字段"))
}

async fn parse_openai_image(
    client: &Client,
    value: &Value,
    label: &str,
) -> Result<AiImageGenerateResponse, String> {
    match parse_openai_item(value, label)? {
        OpenAiImageItem::B64 {
            data,
            revised_prompt,
        } => {
            let (_, payload) = strip_data_url(&data);
            let bytes = decode_base64(payload)?;
            let mime = detect_image_mime(&bytes).to_string();
            Ok(AiImageGenerateResponse {
                mime,
                base64: encode_base64(&bytes),
                revised_prompt,
            })
        }
        OpenAiImageItem::Url {
            url,
            revised_prompt,
        } => {
            let (mime, bytes) = download_image(client, &url).await?;
            Ok(AiImageGenerateResponse {
                mime,
                base64: encode_base64(&bytes),
                revised_prompt,
            })
        }
    }
}

/// 构造 OpenAI 兼容 /images/generations 请求体（兼顾智谱 GLM-Image 与 MiniMax H3-Image）
fn build_openai_generations_body(
    base_url: &str,
    model: &str,
    prompt: &str,
    size: Option<&str>,
    transparent: bool,
    watermark: bool,
) -> Value {
    let mut body = serde_json::Map::new();
    body.insert("model".to_string(), json!(model));
    body.insert("prompt".to_string(), json!(prompt));

    if is_zhipu_base(base_url) {
        // 智谱 BigModel /api/paas/v4/images/generations：不传多余 n，默认关水印
        if let Some(sz) = size.filter(|s| !s.trim().is_empty()) {
            body.insert("size".to_string(), json!(sz.trim()));
        }
        body.insert("watermark_enabled".to_string(), json!(watermark));
        return Value::Object(body);
    }

    if is_minimax_base(base_url) {
        // MiniMax H3-Image：支持 area(1K/2K/4K) 或 size(宽x高/auto)，默认关水印
        body.insert("n".to_string(), json!(1));
        body.insert("response_format".to_string(), json!("b64_json"));
        body.insert("aigc_watermark".to_string(), json!(watermark));
        if let Some(sz) = size.map(|s| s.trim()).filter(|s| !s.is_empty()) {
            if is_resolution_tier(sz) {
                body.insert("area".to_string(), json!(sz.to_ascii_uppercase()));
                body.insert("aspect_ratio".to_string(), json!("auto"));
            } else {
                body.insert("size".to_string(), json!(sz));
            }
        }
        return Value::Object(body);
    }

    body.insert("n".to_string(), json!(1));
    if let Some(sz) = size.filter(|s| !s.trim().is_empty()) {
        body.insert("size".to_string(), json!(sz.trim()));
    }
    if transparent {
        body.insert("background".to_string(), json!("transparent"));
        body.insert("output_format".to_string(), json!("png"));
    }
    Value::Object(body)
}

/// 构造 MiniMax H3-Image /v1/images/edits 的 JSON 请求体（MiniMax 参考图编辑不是 multipart）
fn build_minimax_edits_body(
    model: &str,
    prompt: &str,
    size: Option<&str>,
    refs: &[RefImage],
    watermark: bool,
) -> Value {
    let images: Vec<Value> = refs
        .iter()
        .map(|r| json!({ "image_url": format!("data:{};base64,{}", r.mime, r.base64) }))
        .collect();
    let mut body = serde_json::Map::new();
    body.insert("model".to_string(), json!(model));
    body.insert("prompt".to_string(), json!(prompt));
    body.insert("images".to_string(), Value::Array(images));
    body.insert("response_format".to_string(), json!("b64_json"));
    body.insert("aigc_watermark".to_string(), json!(watermark));
    if let Some(sz) = size.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        if is_resolution_tier(sz) {
            body.insert("area".to_string(), json!(sz.to_ascii_uppercase()));
            body.insert("aspect_ratio".to_string(), json!("auto"));
        } else {
            body.insert("size".to_string(), json!(sz));
        }
    }
    Value::Object(body)
}

async fn generate_openai(
    client: &Client,
    profile: &AiImageProfile,
    key: &str,
    prompt: &str,
    size: Option<&str>,
    transparent: bool,
    watermark: bool,
    refs: &[RefImage],
) -> Result<AiImageGenerateResponse, String> {
    let base = openai_base(&profile.base_url);
    let model = profile.model.trim();

    if refs.is_empty() {
        let url = format!("{base}/images/generations");
        let body =
            build_openai_generations_body(&base, model, prompt, size, transparent, watermark);
        let resp = client
            .post(&url)
            .bearer_auth(key)
            .json(&body)
            .send()
            .await
            .map_err(|e| net_err("OpenAI 兼容生图", e))?;
        let value = read_json_checked(resp, "OpenAI 兼容生图").await?;
        parse_openai_image(client, &value, "OpenAI 兼容生图").await
    } else if is_minimax_base(&base) {
        let url = format!("{base}/images/edits");
        let body = build_minimax_edits_body(model, prompt, size, refs, watermark);
        let resp = client
            .post(&url)
            .bearer_auth(key)
            .json(&body)
            .send()
            .await
            .map_err(|e| net_err("MiniMax 参考图编辑", e))?;
        let value = read_json_checked(resp, "MiniMax 参考图编辑").await?;
        parse_openai_image(client, &value, "MiniMax 参考图编辑").await
    } else {
        let url = format!("{base}/images/edits");
        let mut form = Form::new()
            .text("model", model.to_string())
            .text("prompt", prompt.to_string());
        if let Some(size) = size {
            form = form.text("size", size.to_string());
        }
        if transparent {
            form = form
                .text("background", "transparent")
                .text("output_format", "png");
        }
        let field = if refs.len() == 1 { "image" } else { "image[]" };
        for r in refs {
            form = form.part(field, image_part(r));
        }
        let resp = client
            .post(&url)
            .bearer_auth(key)
            .multipart(form)
            .send()
            .await
            .map_err(|e| net_err("OpenAI 参考图生图", e))?;
        let value = read_json_checked(resp, "OpenAI 参考图生图").await?;
        parse_openai_image(client, &value, "OpenAI 参考图生图").await
    }
}

// ---------------------------------------------------------------------------
// 2. Google Gemini 原生协议
// ---------------------------------------------------------------------------

fn parse_gemini_image(value: &Value) -> Result<AiImageGenerateResponse, String> {
    let candidates = value.get("candidates").and_then(|v| v.as_array());
    let first = candidates.and_then(|arr| arr.first());

    if let Some(parts) = first
        .and_then(|c| c.get("content"))
        .and_then(|c| c.get("parts"))
        .and_then(|p| p.as_array())
    {
        let mut texts: Vec<String> = Vec::new();
        for part in parts {
            let inline = part.get("inlineData").or_else(|| part.get("inline_data"));
            if let Some(inline) = inline {
                if let Some(data) = inline
                    .get("data")
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    let (mime_from_data, payload) = strip_data_url(data);
                    let bytes = decode_base64(payload)?;
                    let mime_field = inline
                        .get("mimeType")
                        .or_else(|| inline.get("mime_type"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim().to_ascii_lowercase())
                        .filter(|s| !s.is_empty());
                    let mime = mime_field
                        .or(mime_from_data)
                        .unwrap_or_else(|| detect_image_mime(&bytes).to_string());
                    return Ok(AiImageGenerateResponse {
                        mime,
                        base64: encode_base64(&bytes),
                        revised_prompt: None,
                    });
                }
            }
            if let Some(text) = part.get("text").and_then(|v| v.as_str()) {
                let text = text.trim();
                if !text.is_empty() {
                    texts.push(text.to_string());
                }
            }
        }
        if !texts.is_empty() {
            let mut detail = texts.join("\n");
            if let Some(reason) = first
                .and_then(|c| c.get("finishReason"))
                .and_then(|v| v.as_str())
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
            {
                detail = format!("{detail}（finishReason={reason}）");
            }
            return Err(format!("Gemini 未返回图片：{detail}"));
        }
    }

    let block_reason = value
        .get("promptFeedback")
        .and_then(|v| v.get("blockReason"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let finish_reason = first
        .and_then(|c| c.get("finishReason"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty());
    let mut reasons: Vec<String> = Vec::new();
    if let Some(err) = extract_error_message(value) {
        reasons.push(err);
    }
    if let Some(r) = block_reason {
        reasons.push(format!("blockReason={r}"));
    }
    if let Some(r) = finish_reason {
        reasons.push(format!("finishReason={r}"));
    }
    if reasons.is_empty() {
        reasons.push(snippet(&value.to_string(), 300));
    }
    Err(format!("Gemini 未返回图片：{}", reasons.join("；")))
}

/// 构造 Gemini `generateContent` 请求体（Nano Banana 3 支持 `imageConfig.background: "TRANSPARENT"`）
fn build_gemini_body(
    prompt: &str,
    size: Option<&str>,
    transparent: bool,
    refs: &[RefImage],
) -> Value {
    let mut parts: Vec<Value> = Vec::with_capacity(refs.len() + 1);
    for r in refs {
        parts.push(json!({
            "inlineData": {
                "mimeType": r.mime.as_str(),
                "data": r.base64.as_str(),
            }
        }));
    }
    parts.push(json!({ "text": prompt }));

    let mut gen_cfg = serde_json::Map::new();
    gen_cfg.insert(
        "responseModalities".to_string(),
        if transparent {
            json!(["IMAGE"])
        } else {
            json!(["IMAGE", "TEXT"])
        },
    );
    let mut image_cfg = serde_json::Map::new();
    if let Some(size) = size {
        if let Some(ratio) = size_to_aspect_ratio(size) {
            image_cfg.insert("aspectRatio".to_string(), json!(ratio));
        }
        if let Some(img_size) = size_to_gemini_image_size(size) {
            image_cfg.insert("imageSize".to_string(), json!(img_size));
        }
    }
    if transparent {
        image_cfg.insert("background".to_string(), json!("TRANSPARENT"));
    }
    if !image_cfg.is_empty() {
        gen_cfg.insert("imageConfig".to_string(), Value::Object(image_cfg));
    }
    json!({
        "contents": [{ "parts": parts }],
        "generationConfig": Value::Object(gen_cfg),
    })
}

async fn generate_gemini(
    client: &Client,
    profile: &AiImageProfile,
    key: &str,
    prompt: &str,
    size: Option<&str>,
    transparent: bool,
    refs: &[RefImage],
) -> Result<AiImageGenerateResponse, String> {
    let endpoint = gemini_endpoint(&profile.base_url, &profile.model);
    let body = build_gemini_body(prompt, size, transparent, refs);

    let resp = client
        .post(&endpoint)
        .header("x-goog-api-key", key)
        .json(&body)
        .send()
        .await
        .map_err(|e| net_err("Gemini 生图", e))?;
    let value = read_json_checked(resp, "Gemini 生图").await?;
    parse_gemini_image(&value)
}

// ---------------------------------------------------------------------------
// 3. 阿里百炼（支持 Token Plan / 多模态同步接口 wan2.7-image、qwen-image，
//    以及传统通义万相异步任务 + 轮询接口）
// ---------------------------------------------------------------------------

fn is_dashscope_multimodal(base_url: &str, model: &str) -> bool {
    let u = base_url.to_ascii_lowercase();
    let m = model.to_ascii_lowercase();
    u.contains("token-plan")
        || u.contains("maas.aliyuncs.com")
        || u.contains("multimodal-generation")
        || m.starts_with("wan2.7")
        || m.starts_with("qwen-image")
}

fn dashscope_multimodal_endpoint(base_url: &str) -> String {
    let trimmed = base_url.trim().trim_end_matches('/');
    if trimmed.contains("/services/aigc/multimodal-generation") {
        return trimmed.to_string();
    }
    let origin = dashscope_origin(trimmed);
    format!("{origin}/api/v1/services/aigc/multimodal-generation/generation")
}

/// 从百炼多模态同步响应中提取首个图片引用（data URL 或临时 HTTP URL）
fn find_dashscope_multimodal_image(value: &Value) -> Option<String> {
    let content = value
        .get("output")
        .and_then(|o| o.get("choices"))
        .and_then(|c| c.as_array())
        .and_then(|arr| arr.first())
        .and_then(|choice| choice.get("message"))
        .and_then(|msg| msg.get("content"))
        .and_then(|c| c.as_array())?;

    for item in content {
        if let Some(img_ref) = item
            .get("image")
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
        {
            return Some(img_ref.to_string());
        }
    }
    None
}

async fn extract_dashscope_multimodal_image(
    client: &Client,
    value: &Value,
) -> Result<Option<AiImageGenerateResponse>, String> {
    let Some(img_ref) = find_dashscope_multimodal_image(value) else {
        return Ok(None);
    };
    if img_ref.starts_with("data:") {
        let (mime_opt, b64) = strip_data_url(&img_ref);
        return Ok(Some(AiImageGenerateResponse {
            mime: mime_opt.unwrap_or_else(|| "image/png".to_string()),
            base64: b64.to_string(),
            revised_prompt: None,
        }));
    }
    let (mime, bytes) = download_image(client, &img_ref).await?;
    Ok(Some(AiImageGenerateResponse {
        mime,
        base64: encode_base64(&bytes),
        revised_prompt: None,
    }))
}

/// 构造百炼 Token Plan / 多模态同步生图请求体
fn build_dashscope_multimodal_body(
    model: &str,
    prompt: &str,
    size: Option<&str>,
    watermark: bool,
    refs: &[RefImage],
) -> Value {
    let mut content: Vec<Value> = Vec::new();
    for r in refs {
        content.push(json!({
            "image": format!("data:{};base64,{}", r.mime, r.base64)
        }));
    }
    content.push(json!({ "text": prompt }));

    let mut params = serde_json::Map::new();
    if let Some(sz) = size.filter(|s| !s.trim().is_empty()) {
        params.insert("size".to_string(), json!(dashscope_size(sz)));
    }
    params.insert("watermark".to_string(), json!(watermark));

    json!({
        "model": model,
        "input": {
            "messages": [
                {
                    "role": "user",
                    "content": content
                }
            ]
        },
        "parameters": Value::Object(params),
    })
}

async fn generate_dashscope(
    client: &Client,
    profile: &AiImageProfile,
    key: &str,
    prompt: &str,
    size: Option<&str>,
    watermark: bool,
    refs: &[RefImage],
) -> Result<AiImageGenerateResponse, String> {
    let model = profile.model.trim().to_string();

    // Token Plan（sk-sp-）以及 wan2.7-image / qwen-image 走同步 multimodal-generation 接口
    if is_dashscope_multimodal(&profile.base_url, &model) {
        let endpoint = dashscope_multimodal_endpoint(&profile.base_url);
        let body = build_dashscope_multimodal_body(&model, prompt, size, watermark, refs);

        let resp = client
            .post(&endpoint)
            .bearer_auth(key)
            .json(&body)
            .send()
            .await
            .map_err(|e| net_err("百炼 Token Plan 生图", e))?;
        let value = read_json_checked(resp, "百炼 Token Plan 生图").await?;
        if let Some(img) = extract_dashscope_multimodal_image(client, &value).await? {
            return Ok(img);
        }
        let detail =
            extract_error_message(&value).unwrap_or_else(|| snippet(&value.to_string(), 300));
        return Err(format!("百炼未返回图片结果：{detail}"));
    }

    let origin = dashscope_origin(&profile.base_url);
    let (endpoint, input) = if refs.is_empty() {
        (
            format!("{origin}/api/v1/services/aigc/text2image/image-synthesis"),
            json!({ "prompt": prompt }),
        )
    } else {
        // 有参考图时用数据 URL 作为 base_image_url，并附上 ref_img 兼容字段
        let data_url = format!("data:{};base64,{}", refs[0].mime, refs[0].base64);
        (
            format!("{origin}/api/v1/services/aigc/image2image/image-synthesis"),
            json!({
                "prompt": prompt,
                "base_image_url": data_url.clone(),
                "ref_img": data_url,
            }),
        )
    };
    let body = json!({
        "model": model.clone(),
        "input": input,
        "parameters": {
            "size": dashscope_size(size.unwrap_or("1024*1024")),
            "n": 1,
        },
    });

    let resp = client
        .post(&endpoint)
        .bearer_auth(key)
        .header("X-DashScope-Async", "enable")
        .json(&body)
        .send()
        .await
        .map_err(|e| net_err("百炼提交生图任务", e))?;
    let value = read_json_checked(resp, "百炼提交生图任务").await?;

    let output = value.get("output");
    if let Some(task_id) = output
        .and_then(|o| o.get("task_id"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
    {
        let task_url = format!("{origin}/api/v1/tasks/{task_id}");
        for attempt in 0..DASHSCOPE_MAX_POLLS {
            let resp = client
                .get(&task_url)
                .bearer_auth(key)
                .send()
                .await
                .map_err(|e| net_err("查询百炼任务", e))?;
            let task_value = read_json_checked(resp, "查询百炼任务").await?;
            let task_output = task_value.get("output");
            let status = task_output
                .and_then(|o| o.get("task_status"))
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .trim()
                .to_ascii_uppercase();

            if status == "SUCCEEDED" {
                let url = task_output
                    .and_then(|o| o.get("results"))
                    .and_then(|r| r.as_array())
                    .and_then(|arr| arr.first())
                    .and_then(|r| r.get("url"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                    .ok_or_else(|| "百炼任务已完成，但未返回图片地址".to_string())?;
                let (mime, bytes) = download_image(client, url).await?;
                return Ok(AiImageGenerateResponse {
                    mime,
                    base64: encode_base64(&bytes),
                    revised_prompt: None,
                });
            }
            if status == "FAILED" || status == "CANCELED" {
                let mut msg = String::new();
                if let Some(m) = task_output
                    .and_then(|o| o.get("message"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.trim())
                    .filter(|s| !s.is_empty())
                {
                    msg = m.to_string();
                }
                if msg.is_empty() {
                    if let Some(c) = task_output
                        .and_then(|o| o.get("code"))
                        .and_then(|v| v.as_str())
                        .map(|s| s.trim())
                        .filter(|s| !s.is_empty())
                    {
                        msg = c.to_string();
                    }
                }
                if msg.is_empty() {
                    if let Some(m) = extract_error_message(&task_value) {
                        msg = m;
                    }
                }
                if msg.is_empty() {
                    msg = "未知错误".to_string();
                }
                return Err(format!("百炼图片生成失败（{status}）：{msg}"));
            }

            if attempt + 1 < DASHSCOPE_MAX_POLLS {
                sleep_secs(DASHSCOPE_POLL_INTERVAL_SECS).await?;
            }
        }
        return Err("百炼图片生成超时（90 秒），请稍后重试".to_string());
    }

    // 兼容服务端同步直接返回结果的情况
    if let Some(url) = output
        .and_then(|o| o.get("results"))
        .and_then(|r| r.as_array())
        .and_then(|arr| arr.first())
        .and_then(|r| r.get("url"))
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
    {
        let (mime, bytes) = download_image(client, url).await?;
        return Ok(AiImageGenerateResponse {
            mime,
            base64: encode_base64(&bytes),
            revised_prompt: None,
        });
    }

    let detail =
        extract_error_message(&value).unwrap_or_else(|| snippet(&value.to_string(), 300));
    Err(format!("百炼未返回任务 ID：{detail}"))
}

// ---------------------------------------------------------------------------
// 4. 即梦 / 火山方舟 Ark 协议（豆包 Seedream 5.5 / 5.0 / 4.0）
// ---------------------------------------------------------------------------

/// 构造火山方舟 Seedream 请求体：显式控制 watermark（默认 false 去水印）与透明背景 PNG
fn build_jimeng_body(
    model: &str,
    prompt: &str,
    size: Option<&str>,
    transparent: bool,
    watermark: bool,
    refs: &[RefImage],
) -> Value {
    let mut body = serde_json::Map::new();
    body.insert("model".to_string(), json!(model));
    body.insert("prompt".to_string(), json!(prompt));
    if let Some(size) = size.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        body.insert("size".to_string(), json!(size));
    }
    body.insert("response_format".to_string(), json!("b64_json"));
    body.insert("watermark".to_string(), json!(watermark));
    if transparent {
        body.insert("background".to_string(), json!("transparent"));
        body.insert("output_format".to_string(), json!("png"));
    }
    if !refs.is_empty() {
        let data_urls: Vec<String> = refs
            .iter()
            .map(|r| format!("data:{};base64,{}", r.mime, r.base64))
            .collect();
        if data_urls.len() == 1 {
            body.insert("image".to_string(), json!(data_urls[0].clone()));
        } else {
            body.insert("image".to_string(), json!(data_urls));
        }
    }
    Value::Object(body)
}

async fn generate_jimeng(
    client: &Client,
    profile: &AiImageProfile,
    key: &str,
    prompt: &str,
    size: Option<&str>,
    transparent: bool,
    watermark: bool,
    refs: &[RefImage],
) -> Result<AiImageGenerateResponse, String> {
    let url = jimeng_endpoint(&profile.base_url);
    let body = build_jimeng_body(
        profile.model.trim(),
        prompt,
        size,
        transparent,
        watermark,
        refs,
    );
    let resp = client
        .post(&url)
        .bearer_auth(key)
        .json(&body)
        .send()
        .await
        .map_err(|e| net_err("即梦 / 火山方舟生图", e))?;
    let value = read_json_checked(resp, "即梦 / 火山方舟生图").await?;
    parse_openai_image(client, &value, "即梦 / 火山方舟生图").await
}

// ---------------------------------------------------------------------------
// 5. Black Forest Labs (FLUX 3.1 / FLUX.2) 异步轮询协议
// ---------------------------------------------------------------------------

/// 构造 BFL FLUX 请求体
fn build_bfl_body(prompt: &str, size: Option<&str>, refs: &[RefImage]) -> Value {
    let mut body = serde_json::Map::new();
    body.insert("prompt".to_string(), json!(prompt));
    body.insert("output_format".to_string(), json!("png"));
    if let Some(sz) = size.map(|s| s.trim()).filter(|s| !s.is_empty()) {
        if is_resolution_tier(sz) {
            body.insert("resolution".to_string(), json!(sz.to_ascii_lowercase()));
        } else if let Some((w, h)) = parse_pixel_size(sz) {
            let area = (w as u64) * (h as u64);
            if (250_000..=16_822_272).contains(&area) {
                body.insert("width".to_string(), json!(w));
                body.insert("height".to_string(), json!(h));
            } else if let Some(ratio) = size_to_aspect_ratio(sz) {
                body.insert("aspect_ratio".to_string(), json!(ratio));
            }
        } else if sz.contains(':') {
            body.insert("aspect_ratio".to_string(), json!(sz));
        }
    }
    if !refs.is_empty() {
        let images: Vec<String> = refs
            .iter()
            .take(10)
            .map(|r| format!("data:{};base64,{}", r.mime, r.base64))
            .collect();
        body.insert("images".to_string(), json!(images));
    }
    Value::Object(body)
}

/// 判定 BFL 轮询响应：Ready 返回 `Ok(Some(sample_url))`，进行中返回 `Ok(None)`，失败返回 `Err`
fn classify_bfl_poll_response(poll_val: &Value) -> Result<Option<String>, String> {
    let status = poll_val
        .get("status")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .trim();

    if status.eq_ignore_ascii_case("Ready") {
        let sample = poll_val
            .get("result")
            .and_then(|r| r.get("sample"))
            .and_then(|v| v.as_str())
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .ok_or_else(|| "BFL FLUX 任务已完成，但未返回 result.sample 图片地址".to_string())?;
        return Ok(Some(sample.to_string()));
    }

    let upper = status.to_ascii_uppercase();
    if matches!(
        upper.as_str(),
        "ERROR" | "FAILED" | "CONTENT MODERATED" | "REQUEST MODERATED"
    ) {
        let detail = extract_error_message(poll_val)
            .unwrap_or_else(|| snippet(&poll_val.to_string(), 300));
        return Err(format!("BFL FLUX 生成失败（{status}）：{detail}"));
    }
    Ok(None)
}

async fn generate_bfl(
    client: &Client,
    profile: &AiImageProfile,
    key: &str,
    prompt: &str,
    size: Option<&str>,
    refs: &[RefImage],
) -> Result<AiImageGenerateResponse, String> {
    let endpoint = bfl_endpoint(&profile.base_url, &profile.model);
    let body = build_bfl_body(prompt, size, refs);

    let resp = client
        .post(&endpoint)
        .header("x-key", key)
        .json(&body)
        .send()
        .await
        .map_err(|e| net_err("BFL FLUX 提交生图任务", e))?;
    let submit_val = read_json_checked(resp, "BFL FLUX 提交生图任务").await?;
    let polling_url = submit_val
        .get("polling_url")
        .and_then(|v| v.as_str())
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .ok_or_else(|| {
            let detail = extract_error_message(&submit_val)
                .unwrap_or_else(|| snippet(&submit_val.to_string(), 300));
            format!("BFL FLUX 未返回 polling_url：{detail}")
        })?
        .to_string();

    for attempt in 0..BFL_MAX_POLLS {
        let poll_resp = client
            .get(&polling_url)
            .header("x-key", key)
            .send()
            .await
            .map_err(|e| net_err("查询 BFL FLUX 任务", e))?;
        let poll_val = read_json_checked(poll_resp, "查询 BFL FLUX 任务").await?;
        if let Some(sample) = classify_bfl_poll_response(&poll_val)? {
            let (mime, bytes) = download_image(client, &sample).await?;
            return Ok(AiImageGenerateResponse {
                mime,
                base64: encode_base64(&bytes),
                revised_prompt: None,
            });
        }

        if attempt + 1 < BFL_MAX_POLLS {
            sleep_secs(BFL_POLL_INTERVAL_SECS).await?;
        }
    }
    Err("BFL FLUX 生成超时（120 秒），请稍后重试".to_string())
}

// ---------------------------------------------------------------------------
// 统一生图入口
// ---------------------------------------------------------------------------

pub async fn generate(
    root: &Path,
    request: AiImageGenerateRequest,
) -> Result<AiImageGenerateResponse, String> {
    let wanted = request.profile_id.trim();
    let cfg = read_config()?.config;
    let profile = (if wanted.is_empty() {
        cfg.active_profile_id
            .as_deref()
            .map(|s| s.trim())
            .filter(|s| !s.is_empty())
            .and_then(|id| cfg.profiles.iter().find(|p| p.id == id))
            .cloned()
    } else {
        cfg.profiles.iter().find(|p| p.id == wanted).cloned()
    })
    .ok_or_else(|| {
        if wanted.is_empty() {
            "未选择 AI 配置，请先在设置中添加并选择".to_string()
        } else {
            format!("未找到 AI 配置：{wanted}")
        }
    })?;

    let base_url = profile.base_url.trim();
    if base_url.is_empty() {
        return Err("未填写 Base URL".to_string());
    }
    let model = profile.model.trim();
    if model.is_empty() {
        return Err("未填写模型名称".to_string());
    }
    let prompt = request.prompt.trim();
    if prompt.is_empty() {
        return Err("请输入提示词".to_string());
    }
    let prompt = prompt.to_string();
    let api_key = resolve_api_key(&profile.api_key)?;

    let mut refs: Vec<RefImage> = Vec::new();
    for id in &request.ref_asset_ids {
        if id.trim().is_empty() {
            continue;
        }
        refs.push(read_ref_asset(root, id.trim())?);
    }
    for input in &request.ref_images {
        if input.base64.trim().is_empty() {
            continue;
        }
        refs.push(ref_from_input(input)?);
    }

    let size = request
        .size
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .map(|s| s.to_string())
        .or_else(|| {
            profile
                .default_size
                .as_deref()
                .map(|s| s.trim())
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
        });

    let client = Client::builder()
        .timeout(Duration::from_secs(GENERATE_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败：{e}"))?;

    let transparent = request.transparent;
    let watermark = request.watermark.unwrap_or(false);

    match &profile.protocol {
        AiImageProtocol::Openai => {
            generate_openai(
                &client,
                &profile,
                &api_key,
                &prompt,
                size.as_deref(),
                transparent,
                watermark,
                &refs,
            )
            .await
        }
        AiImageProtocol::Gemini => {
            generate_gemini(
                &client,
                &profile,
                &api_key,
                &prompt,
                size.as_deref(),
                transparent,
                &refs,
            )
            .await
        }
        AiImageProtocol::Dashscope => {
            generate_dashscope(
                &client,
                &profile,
                &api_key,
                &prompt,
                size.as_deref(),
                watermark,
                &refs,
            )
            .await
        }
        AiImageProtocol::Jimeng => {
            generate_jimeng(
                &client,
                &profile,
                &api_key,
                &prompt,
                size.as_deref(),
                transparent,
                watermark,
                &refs,
            )
            .await
        }
        AiImageProtocol::Bfl => {
            generate_bfl(&client, &profile, &api_key, &prompt, size.as_deref(), &refs).await
        }
    }
}

// ---------------------------------------------------------------------------
// 连接测试
// ---------------------------------------------------------------------------

fn probe_error_message(label: &str, code: u16, body: &str) -> String {
    let detail = error_detail_from_text(body);
    let base = match code {
        401 | 403 => format!("{label}鉴权失败（HTTP {code}），请检查 API Key 是否正确"),
        429 => format!("{label}请求过于频繁（HTTP 429），请稍后重试"),
        404 => format!("{label}接口路径不存在（HTTP 404），请检查 Base URL"),
        400 => format!("{label}请求被拒绝（HTTP 400）"),
        500..=599 => format!("{label}服务端异常（HTTP {code}），请稍后重试"),
        _ => format!("{label}连接失败（HTTP {code}）"),
    };
    if detail.is_empty() || detail == "（空响应）" {
        base
    } else {
        format!("{base}：{detail}")
    }
}

async fn probe_bearer_models(
    client: &Client,
    url: &str,
    api_key: &str,
    label: &str,
    allow_missing_models: bool,
) -> Result<AiTestResult, String> {
    match client.get(url).bearer_auth(api_key).send().await {
        Ok(resp) => {
            let status = resp.status();
            let code = status.as_u16();
            if status.is_success() {
                Ok(AiTestResult {
                    ok: true,
                    message: "连接成功，鉴权通过".to_string(),
                })
            } else if allow_missing_models && (code == 404 || code == 405) {
                Ok(AiTestResult {
                    ok: true,
                    message: "接口可达，但服务端未开放 /models，可直接试生图".to_string(),
                })
            } else {
                let text = resp.text().await.unwrap_or_default();
                Ok(AiTestResult {
                    ok: false,
                    message: probe_error_message(label, code, &text),
                })
            }
        }
        Err(e) => {
            let prefix = format!("连接{label}");
            Ok(AiTestResult {
                ok: false,
                message: net_err(&prefix, e),
            })
        }
    }
}

/// 连接测试：先校验参数与 Key，再发轻量探测请求
pub async fn test_connection(profile: AiImageProfile) -> Result<AiTestResult, String> {
    let base_url = profile.base_url.trim();
    if base_url.is_empty() {
        return Ok(AiTestResult {
            ok: false,
            message: "未填写 Base URL".to_string(),
        });
    }
    if profile.model.trim().is_empty() {
        return Ok(AiTestResult {
            ok: false,
            message: "未填写模型名称".to_string(),
        });
    }
    let api_key = match resolve_api_key(&profile.api_key) {
        Ok(key) => key,
        Err(err) => {
            return Ok(AiTestResult {
                ok: false,
                message: err,
            })
        }
    };
    let client = match Client::builder()
        .timeout(Duration::from_secs(TEST_TIMEOUT_SECS))
        .build()
    {
        Ok(client) => client,
        Err(e) => {
            return Ok(AiTestResult {
                ok: false,
                message: format!("初始化 HTTP 客户端失败：{e}"),
            })
        }
    };

    match &profile.protocol {
        AiImageProtocol::Openai => {
            let url = format!("{}/models", openai_base(&profile.base_url));
            probe_bearer_models(&client, &url, &api_key, "OpenAI 兼容接口", true).await
        }
        AiImageProtocol::Jimeng => {
            let url = format!("{}/models", jimeng_base(&profile.base_url));
            probe_bearer_models(&client, &url, &api_key, "即梦 / 火山方舟接口", true).await
        }
        AiImageProtocol::Gemini => {
            let url = format!("{}/models", gemini_api_base(&profile.base_url));
            match client
                .get(&url)
                .header("x-goog-api-key", api_key.as_str())
                .send()
                .await
            {
                Ok(resp) => {
                    let status = resp.status();
                    let code = status.as_u16();
                    if status.is_success() {
                        Ok(AiTestResult {
                            ok: true,
                            message: "连接成功，鉴权通过".to_string(),
                        })
                    } else {
                        let text = resp.text().await.unwrap_or_default();
                        Ok(AiTestResult {
                            ok: false,
                            message: probe_error_message("Gemini 接口", code, &text),
                        })
                    }
                }
                Err(e) => Ok(AiTestResult {
                    ok: false,
                    message: net_err("连接 Gemini 接口", e),
                }),
            }
        }
        AiImageProtocol::Bfl => {
            let api_base = openai_base(&profile.base_url);
            let url = format!("{api_base}/get_result?id=probe");
            match client
                .get(&url)
                .header("x-key", api_key.as_str())
                .send()
                .await
            {
                Ok(resp) => {
                    let status = resp.status();
                    let code = status.as_u16();
                    if status.is_success() {
                        Ok(AiTestResult {
                            ok: true,
                            message: "连接成功，鉴权通过".to_string(),
                        })
                    } else if code == 401 || code == 403 {
                        let text = resp.text().await.unwrap_or_default();
                        Ok(AiTestResult {
                            ok: false,
                            message: probe_error_message("BFL FLUX 接口", code, &text),
                        })
                    } else if code == 400 || code == 404 || code == 422 {
                        Ok(AiTestResult {
                            ok: true,
                            message: format!(
                                "BFL 域名可达且鉴权已过网关（探测返回 HTTP {code}），可直接试生图"
                            ),
                        })
                    } else {
                        let text = resp.text().await.unwrap_or_default();
                        Ok(AiTestResult {
                            ok: false,
                            message: probe_error_message("BFL FLUX 接口", code, &text),
                        })
                    }
                }
                Err(e) => Ok(AiTestResult {
                    ok: false,
                    message: net_err("连接 BFL FLUX 接口", e),
                }),
            }
        }
        AiImageProtocol::Dashscope => {
            let url = format!("{}/api/v1/tasks/probe", dashscope_origin(&profile.base_url));
            match client.get(&url).bearer_auth(api_key.as_str()).send().await {
                Ok(resp) => {
                    let status = resp.status();
                    let code = status.as_u16();
                    if status.is_success() {
                        return Ok(AiTestResult {
                            ok: true,
                            message: "连接成功，鉴权通过".to_string(),
                        });
                    }
                    let text = resp.text().await.unwrap_or_default();
                    if code == 401 || code == 403 {
                        return Ok(AiTestResult {
                            ok: false,
                            message: probe_error_message("百炼接口", code, &text),
                        });
                    }
                    if code == 404 || code == 400 {
                        return Ok(AiTestResult {
                            ok: true,
                            message: format!(
                                "域名可达且鉴权已过网关（/tasks/probe 返回 HTTP {code}），可直接试生图"
                            ),
                        });
                    }
                    Ok(AiTestResult {
                        ok: false,
                        message: probe_error_message("百炼接口", code, &text),
                    })
                }
                Err(e) => Ok(AiTestResult {
                    ok: false,
                    message: net_err("连接百炼接口", e),
                }),
            }
        }
    }
}

// ---------------------------------------------------------------------------
// 单元测试
// ---------------------------------------------------------------------------

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use std::time::{SystemTime, UNIX_EPOCH};

    static COUNTER: AtomicUsize = AtomicUsize::new(0);

    struct TempDir(PathBuf);

    impl TempDir {
        fn new() -> Self {
            let seq = COUNTER.fetch_add(1, Ordering::SeqCst);
            let nanos = SystemTime::now()
                .duration_since(UNIX_EPOCH)
                .unwrap()
                .as_nanos();
            let dir = std::env::temp_dir().join(format!(
                "h5-anim-ai-image-test-{}-{}-{}",
                std::process::id(),
                seq,
                nanos
            ));
            fs::create_dir_all(&dir).unwrap();
            TempDir(dir)
        }

        fn path(&self) -> &Path {
            &self.0
        }
    }

    impl Drop for TempDir {
        fn drop(&mut self) {
            let _ = fs::remove_dir_all(&self.0);
        }
    }

    #[test]
    fn resolve_api_key_plain_and_empty() {
        assert_eq!(resolve_api_key("  sk-abc123  ").unwrap(), "sk-abc123");
        assert_eq!(resolve_api_key("sk-plain").unwrap(), "sk-plain");
        assert!(resolve_api_key("").is_err());
        assert!(resolve_api_key("   ").is_err());
        let err = resolve_api_key("   ").unwrap_err();
        assert!(err.contains("未填写 API Key"));
    }

    #[test]
    fn resolve_api_key_env_prefix() {
        let name = format!("H5_ANIM_TEST_AI_KEY_{}", std::process::id());
        std::env::remove_var(&name);

        // 缺失环境变量时给出明确中文错误
        let missing = format!("env:{name}");
        let err = resolve_api_key(&missing).unwrap_err();
        assert!(err.contains(&format!("未找到环境变量 `{name}`")));

        // 大小写不敏感前缀
        std::env::set_var(&name, "  sk-from-env  ");
        assert_eq!(resolve_api_key(&format!("env:{name}")).unwrap(), "sk-from-env");
        assert_eq!(resolve_api_key(&format!("ENV:{name}")).unwrap(), "sk-from-env");
        assert_eq!(resolve_api_key(&format!("  Env:{name}  ")).unwrap(), "sk-from-env");
        std::env::remove_var(&name);
    }

    #[test]
    fn openai_base_normalization() {
        assert_eq!(
            openai_base("https://api.openai.com"),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            openai_base("https://api.openai.com/"),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            openai_base("https://api.openai.com/v1"),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            openai_base("https://api.openai.com/v1/"),
            "https://api.openai.com/v1"
        );
        assert_eq!(
            openai_base("https://api.example.com/v2"),
            "https://api.example.com/v2"
        );
        assert_eq!(
            openai_base("http://127.0.0.1:3000"),
            "http://127.0.0.1:3000/v1"
        );
        assert_eq!(
            openai_base("https://api.siliconflow.cn/v1/"),
            "https://api.siliconflow.cn/v1"
        );
        assert_eq!(
            openai_base("https://api.example.com/api"),
            "https://api.example.com/api/v1"
        );
    }

    #[test]
    fn gemini_endpoint_normalization() {
        assert_eq!(
            gemini_endpoint("https://generativelanguage.googleapis.com", "gemini-2.5-flash-image"),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"
        );
        assert_eq!(
            gemini_endpoint("https://generativelanguage.googleapis.com/v1beta/", "gemini-2.5-flash-image"),
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash-image:generateContent"
        );
        assert_eq!(
            gemini_endpoint("https://example.com/v1", "gemini-2.5-flash-image"),
            "https://example.com/v1/models/gemini-2.5-flash-image:generateContent"
        );
        assert_eq!(
            gemini_endpoint("https://example.com/", "models/gemini-2.5-flash-image"),
            "https://example.com/v1beta/models/gemini-2.5-flash-image:generateContent"
        );
    }

    #[test]
    fn dashscope_origin_normalization() {
        assert_eq!(
            dashscope_origin("https://dashscope.aliyuncs.com"),
            "https://dashscope.aliyuncs.com"
        );
        assert_eq!(
            dashscope_origin("https://dashscope.aliyuncs.com/"),
            "https://dashscope.aliyuncs.com"
        );
        assert_eq!(
            dashscope_origin("https://dashscope.aliyuncs.com/api/v1"),
            "https://dashscope.aliyuncs.com"
        );
        assert_eq!(
            dashscope_origin("https://dashscope.aliyuncs.com/api/v1/"),
            "https://dashscope.aliyuncs.com"
        );
    }

    #[test]
    fn jimeng_endpoint_normalization() {
        assert_eq!(
            jimeng_endpoint("https://ark.cn-beijing.volces.com"),
            "https://ark.cn-beijing.volces.com/api/v3/images/generations"
        );
        assert_eq!(
            jimeng_endpoint("https://ark.cn-beijing.volces.com/"),
            "https://ark.cn-beijing.volces.com/api/v3/images/generations"
        );
        assert_eq!(
            jimeng_endpoint("https://ark.cn-beijing.volces.com/api/v3/"),
            "https://ark.cn-beijing.volces.com/api/v3/images/generations"
        );
        assert_eq!(
            jimeng_endpoint("https://example.com/v3"),
            "https://example.com/v3/images/generations"
        );
    }

    #[test]
    fn dashscope_size_normalization() {
        assert_eq!(dashscope_size("1024x1792"), "1024*1792");
        assert_eq!(dashscope_size("1024X1792"), "1024*1792");
        assert_eq!(dashscope_size(" 1024*1024 "), "1024*1024");
        assert_eq!(dashscope_size("768x1344"), "768*1344");
    }

    #[test]
    fn aspect_ratio_mapping() {
        assert_eq!(size_to_aspect_ratio("1024x1792"), Some("9:16"));
        assert_eq!(size_to_aspect_ratio("768x1344"), Some("9:16"));
        assert_eq!(size_to_aspect_ratio("9:16"), Some("9:16"));
        assert_eq!(size_to_aspect_ratio("1024x1024"), Some("1:1"));
        assert_eq!(size_to_aspect_ratio("1:1"), Some("1:1"));
        assert_eq!(size_to_aspect_ratio("1024x768"), Some("4:3"));
        assert_eq!(size_to_aspect_ratio("4:3"), Some("4:3"));
        assert_eq!(size_to_aspect_ratio("1792x1024"), Some("16:9"));
        assert_eq!(size_to_aspect_ratio("16:9"), Some("16:9"));
        assert_eq!(size_to_aspect_ratio("3:4"), Some("3:4"));
        assert_eq!(size_to_aspect_ratio("1024X1792"), Some("9:16"));
        assert_eq!(size_to_aspect_ratio("999x999"), None);
        assert_eq!(size_to_aspect_ratio(""), None);
    }

    #[test]
    fn strip_data_url_behavior() {
        let (mime, payload) = strip_data_url("data:image/png;base64,AAAA");
        assert_eq!(mime.as_deref(), Some("image/png"));
        assert_eq!(payload, "AAAA");

        let (mime, payload) = strip_data_url("data:image/jpeg;base64,/9j/4AAQ");
        assert_eq!(mime.as_deref(), Some("image/jpeg"));
        assert_eq!(payload, "/9j/4AAQ");

        let (mime, payload) = strip_data_url("  data:image/webp;charset=utf-8;base64,BBBB  ");
        assert_eq!(mime.as_deref(), Some("image/webp"));
        assert_eq!(payload, "BBBB");

        let (mime, payload) = strip_data_url("AAAA");
        assert!(mime.is_none());
        assert_eq!(payload, "AAAA");

        let (mime, payload) = strip_data_url("  AAAA  ");
        assert!(mime.is_none());
        assert_eq!(payload, "AAAA");

        let (mime, payload) = strip_data_url("data:;base64,CCCC");
        assert!(mime.is_none());
        assert_eq!(payload, "CCCC");
    }

    #[test]
    fn config_save_and_read_atomically() {
        let tmp = TempDir::new();
        let path = tmp.path().join("nested").join("ai-config.json");

        // 文件不存在时返回默认空配置 + 真实路径
        let resp = read_config_from(&path).unwrap();
        assert_eq!(resp.config_path, path_string(&path));
        assert!(resp.config.active_profile_id.is_none());
        assert!(resp.config.profiles.is_empty());

        let cfg = AiImageConfig {
            active_profile_id: Some("p1".to_string()),
            profiles: vec![AiImageProfile {
                id: "p1".to_string(),
                name: "测试配置".to_string(),
                protocol: AiImageProtocol::Gemini,
                base_url: "https://generativelanguage.googleapis.com".to_string(),
                api_key: "env:GEMINI_API_KEY".to_string(),
                model: "gemini-2.5-flash-image".to_string(),
                default_size: Some("1024x1792".to_string()),
                supports_ref_image: true,
            }],
        };
        let saved_path = save_config_to(&path, &cfg).unwrap();
        assert_eq!(saved_path, path_string(&path));
        assert!(path.exists());
        assert!(!tmp.path().join("nested").join("ai-config.json.tmp").exists());

        let read = read_config_from(&path).unwrap();
        assert_eq!(read.config_path, path_string(&path));
        assert_eq!(read.config.active_profile_id.as_deref(), Some("p1"));
        assert_eq!(read.config.profiles.len(), 1);
        let p = &read.config.profiles[0];
        assert_eq!(p.id, "p1");
        assert_eq!(p.name, "测试配置");
        assert_eq!(p.protocol, AiImageProtocol::Gemini);
        assert_eq!(p.model, "gemini-2.5-flash-image");
        assert_eq!(p.default_size.as_deref(), Some("1024x1792"));
        assert!(p.supports_ref_image);

        // 序列化字段使用 camelCase，protocol 使用小写
        let raw = fs::read_to_string(&path).unwrap();
        assert!(raw.contains("\"activeProfileId\""));
        assert!(raw.contains("\"baseUrl\""));
        assert!(raw.contains("\"apiKey\""));
        assert!(raw.contains("\"defaultSize\""));
        assert!(raw.contains("\"supportsRefImage\""));
        assert!(raw.contains("\"protocol\": \"gemini\""));

        // 覆盖写入不残留 .tmp
        let mut cfg2 = cfg.clone();
        cfg2.active_profile_id = None;
        cfg2.profiles.clear();
        save_config_to(&path, &cfg2).unwrap();
        assert!(!tmp.path().join("nested").join("ai-config.json.tmp").exists());
        let read2 = read_config_from(&path).unwrap();
        assert!(read2.config.active_profile_id.is_none());
        assert!(read2.config.profiles.is_empty());
    }

    #[test]
    fn config_defaults_for_optional_fields() {
        let tmp = TempDir::new();
        let path = tmp.path().join("ai-config.json");
        let raw = r#"{
            "activeProfileId": "p1",
            "profiles": [{
                "id": "p1",
                "name": "n",
                "protocol": "openai",
                "baseUrl": "https://api.openai.com",
                "model": "gpt-image-1"
            }]
        }"#;
        fs::write(&path, raw).unwrap();
        let resp = read_config_from(&path).unwrap();
        let p = &resp.config.profiles[0];
        assert_eq!(p.api_key, "");
        assert!(p.default_size.is_none());
        assert!(p.supports_ref_image);
        assert_eq!(p.protocol, AiImageProtocol::Openai);
    }

    #[test]
    fn read_ref_asset_rejects_traversal_and_reads_workspace() {
        let tmp = TempDir::new();
        let root = tmp.path();
        workspace::init(root).unwrap();

        assert!(read_ref_asset(root, "../secret").is_err());
        assert!(read_ref_asset(root, "a/b").is_err());
        assert!(read_ref_asset(root, "").is_err());
        assert!(read_ref_asset(root, "missing").is_err());

        // 写入一个合法素材（png 文件头 + 元数据）
        let png = b"\x89PNG\r\n\x1a\nhello";
        workspace::write_binary(root, "assets/img_1.png", png).unwrap();
        workspace::write_text(
            root,
            "assets/img_1.json",
            r#"{"id":"img_1","name":"参考图.png","mime":"image/png","ext":"png"}"#,
        )
        .unwrap();

        let img = read_ref_asset(root, "img_1").unwrap();
        assert_eq!(img.name, "参考图.png");
        assert_eq!(img.mime, "image/png");
        assert_eq!(img.bytes, png.to_vec());
        assert_eq!(decode_base64(&img.base64).unwrap(), png.to_vec());
    }

    #[test]
    fn dashscope_multimodal_helpers() {
        assert!(is_dashscope_multimodal(
            "https://token-plan.cn-beijing.maas.aliyuncs.com",
            "wan2.7-image"
        ));
        assert!(is_dashscope_multimodal(
            "https://dashscope.aliyuncs.com",
            "wan2.7-image-pro"
        ));
        assert!(is_dashscope_multimodal(
            "https://dashscope.aliyuncs.com",
            "qwen-image-3.0-pro"
        ));
        assert!(!is_dashscope_multimodal(
            "https://dashscope.aliyuncs.com",
            "wanx2.1-t2i-turbo"
        ));
        assert_eq!(
            dashscope_multimodal_endpoint("https://token-plan.cn-beijing.maas.aliyuncs.com"),
            "https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
        );
        assert_eq!(
            dashscope_multimodal_endpoint("https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation/"),
            "https://token-plan.cn-beijing.maas.aliyuncs.com/api/v1/services/aigc/multimodal-generation/generation"
        );
        let body = build_dashscope_multimodal_body("wan2.7-image", "画只猫", Some("1024x1024"), false, &[]);
        assert_eq!(body["model"], "wan2.7-image");
        assert_eq!(body["parameters"]["size"], "1024*1024");
        assert_eq!(body["parameters"]["watermark"], false);
        assert_eq!(body["input"]["messages"][0]["content"][0]["text"], "画只猫");
    }

    #[test]
    fn openai_zhipu_minimax_body_adaptation() {
        // 标准 OpenAI + 透明底
        let oai = build_openai_generations_body(
            "https://api.openai.com/v1",
            "gpt-image-2.6-flare",
            "贴纸",
            Some("1024x1024"),
            true,
            false,
        );
        assert_eq!(oai["background"], "transparent");
        assert_eq!(oai["output_format"], "png");
        assert_eq!(oai["n"], 1);

        // 智谱 GLM-Image：无 n 字段，带 watermark_enabled: false
        let zp = build_openai_generations_body(
            "https://open.bigmodel.cn/api/paas/v4",
            "glm-image",
            "小猫",
            Some("1280x1280"),
            false,
            false,
        );
        assert!(zp.get("n").is_none());
        assert_eq!(zp["watermark_enabled"], false);
        assert_eq!(zp["size"], "1280x1280");

        // MiniMax H3-Image：2K 映射为 area + aspect_ratio，关水印
        let mm = build_openai_generations_body(
            "https://api.minimax.cn/v1",
            "MiniMax-H3-Image",
            "插画",
            Some("2K"),
            false,
            false,
        );
        assert_eq!(mm["area"], "2K");
        assert_eq!(mm["aspect_ratio"], "auto");
        assert_eq!(mm["response_format"], "b64_json");
        assert_eq!(mm["aigc_watermark"], false);

        // MiniMax 参考图编辑 JSON
        let r = RefImage {
            name: "a.png".to_string(),
            mime: "image/png".to_string(),
            bytes: vec![1, 2, 3],
            base64: "AQID".to_string(),
        };
        let mm_edit = build_minimax_edits_body("MiniMax-H3-Image", "改风格", Some("1024x1024"), &[r], false);
        assert_eq!(mm_edit["images"][0]["image_url"], "data:image/png;base64,AQID");
        assert_eq!(mm_edit["aigc_watermark"], false);
    }

    #[test]
    fn jimeng_and_gemini_transparent_payloads() {
        let jm = build_jimeng_body(
            "doubao-seedream-5-5-261028",
            "透明图标",
            Some("2K"),
            true,
            false,
            &[],
        );
        assert_eq!(jm["watermark"], false);
        assert_eq!(jm["background"], "transparent");
        assert_eq!(jm["output_format"], "png");
        assert_eq!(jm["size"], "2K");

        let gm = build_gemini_body("透明贴纸", Some("2K"), true, &[]);
        assert_eq!(gm["generationConfig"]["responseModalities"][0], "IMAGE");
        assert_eq!(gm["generationConfig"]["imageConfig"]["background"], "TRANSPARENT");
        assert_eq!(gm["generationConfig"]["imageConfig"]["imageSize"], "2K");

        let gm2 = build_gemini_body("竖屏背景", Some("1024x1792"), false, &[]);
        assert_eq!(gm2["generationConfig"]["imageConfig"]["aspectRatio"], "9:16");
        assert!(gm2["generationConfig"]["imageConfig"].get("background").is_none());
    }

    #[test]
    fn bfl_endpoint_and_body() {
        assert_eq!(
            bfl_endpoint("https://api.bfl.ai", "flux-3.1-image"),
            "https://api.bfl.ai/v1/flux-3.1-image"
        );
        assert_eq!(
            bfl_endpoint("https://api.bfl.ai/v1/", "flux-3.1-image"),
            "https://api.bfl.ai/v1/flux-3.1-image"
        );
        assert_eq!(
            bfl_endpoint("https://api.bfl.ai/v1/flux-3.1-image", "flux-3.1-image"),
            "https://api.bfl.ai/v1/flux-3.1-image"
        );

        let b1 = build_bfl_body("校园插画", Some("2K"), &[]);
        assert_eq!(b1["resolution"], "2k");
        assert_eq!(b1["output_format"], "png");

        let b2 = build_bfl_body("海报", Some("1024x1792"), &[]);
        assert_eq!(b2["width"], 1024);
        assert_eq!(b2["height"], 1792);

        let b3 = build_bfl_body("横幅", Some("16:9"), &[]);
        assert_eq!(b3["aspect_ratio"], "16:9");
    }

    #[test]
    fn bfl_poll_response_classification() {
        assert_eq!(classify_bfl_poll_response(&json!({ "status": "Pending" })).unwrap(), None);
        assert_eq!(classify_bfl_poll_response(&json!({ "status": "Reasoning" })).unwrap(), None);
        assert_eq!(classify_bfl_poll_response(&json!({ "status": "Generating" })).unwrap(), None);
        assert_eq!(
            classify_bfl_poll_response(&json!({
                "status": "Ready",
                "result": { "sample": "https://cdn.bfl.ai/out.png?sig=1" }
            }))
            .unwrap(),
            Some("https://cdn.bfl.ai/out.png?sig=1".to_string())
        );
        assert!(classify_bfl_poll_response(&json!({ "status": "Ready", "result": {} }))
            .unwrap_err()
            .contains("result.sample"));
        assert!(classify_bfl_poll_response(&json!({
            "status": "Content Moderated",
            "error": { "message": "safety blocked" }
        }))
        .unwrap_err()
        .contains("safety blocked"));
        assert!(classify_bfl_poll_response(&json!({ "status": "Failed", "message": "boom" }))
            .unwrap_err()
            .contains("boom"));
    }

    #[test]
    fn parse_openai_item_handles_b64_url_and_partial_error() {
        match parse_openai_item(
            &json!({
                "data": [{ "b64_json": "AAAA", "revised_prompt": "优化后的提示词" }]
            }),
            "OpenAI",
        )
        .unwrap()
        {
            OpenAiImageItem::B64 { data, revised_prompt } => {
                assert_eq!(data, "AAAA");
                assert_eq!(revised_prompt.as_deref(), Some("优化后的提示词"));
            }
            _ => panic!("expected b64"),
        }

        match parse_openai_item(
            &json!({ "data": [{ "url": "https://example.com/a.png" }] }),
            "OpenAI",
        )
        .unwrap()
        {
            OpenAiImageItem::Url { url, revised_prompt } => {
                assert_eq!(url, "https://example.com/a.png");
                assert!(revised_prompt.is_none());
            }
            _ => panic!("expected url"),
        }

        // MiniMax 部分成功 HTTP 200 但 data[0].error 有值
        let err = parse_openai_item(
            &json!({ "data": [{ "error": { "message": "prompt rejected" } }] }),
            "MiniMax",
        );
        match err {
            Err(msg) => assert!(msg.contains("prompt rejected")),
            Ok(_) => panic!("expected error"),
        }

        // data 为空或缺失 b64_json/url
        assert!(parse_openai_item(&json!({ "data": [] }), "OpenAI").is_err());
        assert!(parse_openai_item(&json!({ "data": [{}] }), "OpenAI").is_err());
    }

    #[test]
    fn dashscope_multimodal_response_extraction() {
        let val = json!({
            "output": {
                "choices": [{
                    "message": {
                        "content": [
                            { "text": "已生成" },
                            { "image": "https://dashscope-result.oss-cn-beijing.aliyuncs.com/out.png" }
                        ]
                    }
                }]
            }
        });
        assert_eq!(
            find_dashscope_multimodal_image(&val).as_deref(),
            Some("https://dashscope-result.oss-cn-beijing.aliyuncs.com/out.png")
        );
        assert!(find_dashscope_multimodal_image(&json!({ "output": {} })).is_none());
    }
}
