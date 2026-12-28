// Tauri 2 主进程：窗口 + 工作区（作品/素材/字体）文件存储
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::sync::Mutex;

use serde::{Deserialize, Serialize};
use tauri::window::Color;
use tauri::{AppHandle, Manager, State, Url, WebviewUrl, WebviewWindowBuilder};
use tauri_plugin_dialog::{DialogExt, FilePath, MessageDialogButtons, MessageDialogKind};
use tauri_plugin_opener::OpenerExt;

pub mod ai_image;
pub mod workspace;

/// 当前工作区根目录（首次调用时解析）
pub struct AppState {
    pub root: Mutex<Option<PathBuf>>,
}

#[derive(Debug, Default, Serialize, Deserialize)]
struct WorkspaceConfig {
    #[serde(default)]
    root: Option<String>,
}

// ---------------------------------------------------------------------------
// 配置与工作区解析
// ---------------------------------------------------------------------------

/// 配置文件路径：<config_dir>/h5-anim-studio/workspace.json（与原 Electron 版一致）
fn config_path() -> Result<PathBuf, String> {
    let base = dirs::config_dir().ok_or_else(|| "无法定位用户配置目录".to_string())?;
    Ok(base.join("h5-anim-studio").join("workspace.json"))
}

fn read_config() -> Option<PathBuf> {
    let path = config_path().ok()?;
    let text = fs::read_to_string(path).ok()?;
    let cfg: WorkspaceConfig = serde_json::from_str(&text).ok()?;
    let root = cfg.root?;
    if root.trim().is_empty() {
        return None;
    }
    Some(PathBuf::from(root))
}

fn write_config(root: &Path) -> Result<(), String> {
    let path = config_path()?;
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建配置目录失败：{e}"))?;
    }
    let cfg = WorkspaceConfig {
        root: Some(root_string(root)),
    };
    let text = serde_json::to_string_pretty(&cfg).map_err(|e| format!("序列化配置失败：{e}"))?;
    fs::write(&path, text).map_err(|e| format!("写入配置失败：{e}"))?;
    Ok(())
}

fn root_string(root: &Path) -> String {
    root.to_string_lossy().into_owned()
}

/// 默认工作区：文档目录下的「H5动画工坊」
fn default_root() -> Result<PathBuf, String> {
    let docs = dirs::document_dir().ok_or_else(|| "无法定位文档目录".to_string())?;
    Ok(docs.join("H5动画工坊"))
}

fn normalize_dir_path(path: PathBuf) -> Result<PathBuf, String> {
    if path.is_absolute() {
        return Ok(path);
    }
    let cur = std::env::current_dir().map_err(|e| format!("获取当前目录失败：{e}"))?;
    Ok(cur.join(path))
}

/// 首次启动：确定工作区
/// 1. `H5_WORKSPACE` 直接指定数据目录
/// 2. 配置文件里的有效工作区
/// 3. 默认「文档\H5动画工坊」（已有直接用，没有就创建）
fn resolve_initial(state: &AppState) -> Result<PathBuf, String> {
    let mut guard = state
        .root
        .lock()
        .map_err(|_| "工作区状态锁异常".to_string())?;
    if let Some(root) = guard.as_ref() {
        return Ok(root.clone());
    }

    // 便于企业部署/自动化：H5_WORKSPACE 直接指定数据目录
    if let Ok(env_root) = std::env::var("H5_WORKSPACE") {
        if !env_root.trim().is_empty() {
            let dir = normalize_dir_path(PathBuf::from(env_root))?;
            fs::create_dir_all(&dir).map_err(|e| format!("创建工作区目录失败：{e}"))?;
            workspace::init(&dir)?;
            write_config(&dir)?;
            *guard = Some(dir.clone());
            return Ok(dir);
        }
    }

    if let Some(cfg_root) = read_config() {
        if workspace::is_valid_workspace(&cfg_root) {
            *guard = Some(cfg_root.clone());
            return Ok(cfg_root);
        }
    }

    // 默认直接用「文档\H5动画工坊」：已有就直接用，没有就创建，不再弹目录选择
    let dir = default_root()?;
    fs::create_dir_all(&dir).map_err(|e| format!("创建工作区目录失败：{e}"))?;
    if !workspace::is_valid_workspace(&dir) {
        workspace::init(&dir)?;
    }
    write_config(&dir)?;
    *guard = Some(dir.clone());
    Ok(dir)
}

/// 切换工作区并持久化配置
fn switch_root(state: &AppState, dir: &Path) -> Result<(), String> {
    write_config(dir)?;
    let mut guard = state
        .root
        .lock()
        .map_err(|_| "工作区状态锁异常".to_string())?;
    *guard = Some(dir.to_path_buf());
    Ok(())
}

// ---------------------------------------------------------------------------
// 工具函数
// ---------------------------------------------------------------------------

/// 纯 Rust 百分号解码：处理 `%XX` UTF-8 字节序列（用于 `x-rel` 与 `x-filename`）
pub fn percent_decode(input: &str) -> Result<String, String> {
    let src = input.as_bytes();
    let mut out: Vec<u8> = Vec::with_capacity(src.len());
    let mut i = 0usize;
    while i < src.len() {
        if src[i] == b'%' {
            if i + 2 >= src.len() {
                return Err("百分号编码不完整".to_string());
            }
            let hi = hex_value(src[i + 1]).ok_or_else(|| "百分号编码非法".to_string())?;
            let lo = hex_value(src[i + 2]).ok_or_else(|| "百分号编码非法".to_string())?;
            out.push((hi << 4) | lo);
            i += 3;
        } else {
            out.push(src[i]);
            i += 1;
        }
    }
    String::from_utf8(out).map_err(|_| "百分号编码不是有效的 UTF-8".to_string())
}

fn hex_value(b: u8) -> Option<u8> {
    match b {
        b'0'..=b'9' => Some(b - b'0'),
        b'a'..=b'f' => Some(b - b'a' + 10),
        b'A'..=b'F' => Some(b - b'A' + 10),
        _ => None,
    }
}

fn header_percent_value(request: &tauri::ipc::Request<'_>, key: &str) -> Result<String, String> {
    let raw = request
        .headers()
        .get(key)
        .ok_or_else(|| format!("缺少 {key} 请求头"))?
        .to_str()
        .map_err(|_| format!("{key} 请求头非法"))?;
    percent_decode(raw)
}

fn extract_raw_body(request: &tauri::ipc::Request<'_>) -> Result<Vec<u8>, String> {
    match request.body() {
        tauri::ipc::InvokeBody::Raw(bytes) => Ok(bytes.clone()),
        _ => Err("请求体必须为二进制数据".to_string()),
    }
}

/// 保存文件名只保留 basename，防止带路径分隔符写出目标目录
fn extract_save_filename(request: &tauri::ipc::Request<'_>) -> Result<String, String> {
    let decoded = header_percent_value(request, "x-filename")?;
    // 统一分隔符后再取 basename，Windows / 类 Unix 下都只保留纯文件名
    let normalized = decoded.replace('\\', "/");
    let name = Path::new(&normalized)
        .file_name()
        .and_then(|n| n.to_str())
        .filter(|n| !n.is_empty())
        .map(|n| n.to_string())
        .unwrap_or_else(|| "export".to_string());
    Ok(name)
}

fn file_path_to_path(fp: FilePath) -> Option<PathBuf> {
    match fp {
        FilePath::Path(p) => Some(p),
        FilePath::Url(u) => u.to_file_path().ok(),
    }
}

/// 归一化内嵌资源相对路径；拒绝 `..`、盘符与绝对路径组件
fn normalize_builtin_rel(rel: &str) -> Result<String, String> {
    let mut s = rel.replace('\\', "/");
    loop {
        if let Some(rest) = s.strip_prefix("./") {
            s = rest.to_string();
        } else if let Some(rest) = s.strip_prefix('/') {
            s = rest.to_string();
        } else {
            break;
        }
    }
    if s.is_empty() {
        return Err("__NOT_FOUND__".to_string());
    }

    let bytes = s.as_bytes();
    if bytes[0] == b'/' || bytes[0] == b'\\' {
        return Err("非法资源路径".to_string());
    }
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err("非法资源路径".to_string());
    }

    let mut segments: Vec<String> = Vec::new();
    for comp in Path::new(&s).components() {
        match comp {
            Component::Normal(part) => {
                let seg = part.to_string_lossy().into_owned();
                if seg.contains(':') || seg.contains('\0') {
                    return Err("非法资源路径".to_string());
                }
                segments.push(seg);
            }
            Component::CurDir => {}
            _ => return Err("非法资源路径".to_string()),
        }
    }
    if segments.is_empty() {
        return Err("__NOT_FOUND__".to_string());
    }
    Ok(segments.join("/"))
}

fn is_allowed_navigation(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "data" | "blob" => true,
        "http" | "https" => match url.host_str() {
            Some("tauri.localhost") => true,
            Some("127.0.0.1") => url.scheme() == "http" && url.port() == Some(5180),
            _ => false,
        },
        _ => false,
    }
}

// ---------------------------------------------------------------------------
// IPC commands
// ---------------------------------------------------------------------------

#[tauri::command]
fn ws_ensure(state: State<'_, AppState>) -> Result<String, String> {
    let root = resolve_initial(state.inner())?;
    Ok(root_string(&root))
}

#[tauri::command]
fn ws_current(state: State<'_, AppState>) -> Result<String, String> {
    let root = resolve_initial(state.inner())?;
    Ok(root_string(&root))
}

#[tauri::command]
async fn ws_choose(app: AppHandle, state: State<'_, AppState>) -> Result<Option<String>, String> {
    let cur = resolve_initial(state.inner())?;
    let cur_str = root_string(&cur);

    let pick_app = app.clone();
    let pick_dir = cur.clone();
    let picked = tauri::async_runtime::spawn_blocking(move || -> Option<PathBuf> {
        pick_app
            .dialog()
            .file()
            .set_title("选择数据目录")
            .set_directory(pick_dir)
            .blocking_pick_folder()
            .and_then(file_path_to_path)
    })
    .await
    .map_err(|e| format!("打开目录选择框失败：{e}"))?;

    let Some(dir) = picked else {
        return Ok(None);
    };
    let dir = normalize_dir_path(dir)?;
    if dir == cur {
        return Ok(Some(cur_str));
    }

    // 目标已经是有效工作区：直接切换
    if workspace::is_valid_workspace(&dir) {
        switch_root(state.inner(), &dir)?;
        return Ok(Some(root_string(&dir)));
    }

    // 非空且不是工作区：确认是否复制并切换
    if !workspace::is_empty_dir(&dir) {
        let ask_app = app.clone();
        let ask_dir = root_string(&dir);
        let ok = tauri::async_runtime::spawn_blocking(move || -> bool {
            ask_app
                .dialog()
                .message(format!(
                    "会直接在「{ask_dir}」里创建 works / assets / fonts 等文件夹（不会删除原有文件）。要把当前数据复制到这个目录吗？"
                ))
                .title("目录不是空的")
                .kind(MessageDialogKind::Warning)
                .buttons(MessageDialogButtons::OkCancelCustom(
                    "复制并切换".to_string(),
                    "取消".to_string(),
                ))
                .blocking_show()
        })
        .await
        .map_err(|e| format!("显示确认框失败：{e}"))?;
        if !ok {
            return Ok(None);
        }
    }

    fs::create_dir_all(&dir).map_err(|e| format!("创建目录失败：{e}"))?;
    workspace::init(&dir)?;
    workspace::copy_into(&cur, &dir)?;
    switch_root(state.inner(), &dir)?;
    Ok(Some(root_string(&dir)))
}

#[tauri::command]
fn ws_open(app: AppHandle, state: State<'_, AppState>) -> Result<String, String> {
    let root = resolve_initial(state.inner())?;
    let path_str = root_string(&root);
    app.opener()
        .open_path(path_str.clone(), None::<&str>)
        .map_err(|e| format!("打开工作区失败：{e}"))?;
    Ok(path_str)
}

#[tauri::command]
fn ws_list(state: State<'_, AppState>, kind: String) -> Result<Vec<String>, String> {
    let root = resolve_initial(state.inner())?;
    workspace::list(&root, &kind)
}

#[tauri::command]
fn ws_read_text(state: State<'_, AppState>, rel: String) -> Result<Option<String>, String> {
    let root = resolve_initial(state.inner())?;
    workspace::read_text(&root, &rel)
}

#[tauri::command]
fn ws_write_text(state: State<'_, AppState>, rel: String, text: String) -> Result<(), String> {
    let root = resolve_initial(state.inner())?;
    workspace::write_text(&root, &rel, &text)
}

#[tauri::command]
fn ws_read_binary(
    state: State<'_, AppState>,
    rel: String,
) -> Result<tauri::ipc::Response, String> {
    let root = resolve_initial(state.inner())?;
    match workspace::read_binary(&root, &rel)? {
        Some(bytes) => Ok(tauri::ipc::Response::new(bytes)),
        None => Err("__NOT_FOUND__".to_string()),
    }
}

#[tauri::command]
fn ws_write_binary(
    state: State<'_, AppState>,
    request: tauri::ipc::Request<'_>,
) -> Result<(), String> {
    let rel = header_percent_value(&request, "x-rel")?;
    let bytes = extract_raw_body(&request)?;
    let root = resolve_initial(state.inner())?;
    workspace::write_binary(&root, &rel, &bytes)
}

#[tauri::command]
fn ws_remove(state: State<'_, AppState>, rel: String) -> Result<(), String> {
    let root = resolve_initial(state.inner())?;
    workspace::remove(&root, &rel)
}

#[tauri::command]
fn ws_exists(state: State<'_, AppState>, rel: String) -> Result<bool, String> {
    let root = resolve_initial(state.inner())?;
    workspace::exists(&root, &rel)
}

#[tauri::command]
fn ai_config_get() -> Result<ai_image::AiConfigResponse, String> {
    ai_image::read_config()
}

#[tauri::command]
fn ai_config_save(config: ai_image::AiImageConfig) -> Result<String, String> {
    ai_image::save_config(&config)
}

#[tauri::command]
async fn ai_test_connection(
    profile: ai_image::AiImageProfile,
) -> Result<ai_image::AiTestResult, String> {
    ai_image::test_connection(profile).await
}

#[tauri::command]
async fn ai_image_generate(
    state: State<'_, AppState>,
    request: ai_image::AiImageGenerateRequest,
) -> Result<ai_image::AiImageGenerateResponse, String> {
    // 先同步解析工作区根目录并释放状态锁，避免跨 .await 持有 MutexGuard
    let root = resolve_initial(state.inner())?;
    ai_image::generate(&root, request).await
}

#[tauri::command]
fn app_read_builtin(app: AppHandle, rel: String) -> Result<tauri::ipc::Response, String> {
    let normalized = normalize_builtin_rel(&rel)?;
    let resolver = app.asset_resolver();

    // 尝试归一化路径；若前端传入的是百分号编码则再尝试解码后的路径
    let mut candidates: Vec<String> = vec![normalized.clone()];
    if let Ok(decoded) = percent_decode(&normalized) {
        if decoded != normalized {
            if let Ok(decoded_norm) = normalize_builtin_rel(&decoded) {
                if !candidates.contains(&decoded_norm) {
                    candidates.push(decoded_norm);
                }
            }
        }
    }

    for candidate in candidates {
        if let Some(asset) = resolver
            .get(candidate.clone())
            .or_else(|| resolver.get(format!("/{candidate}")))
        {
            return Ok(tauri::ipc::Response::new(asset.bytes().to_vec()));
        }
    }
    Err("__NOT_FOUND__".to_string())
}

#[tauri::command]
async fn app_save_file(
    app: AppHandle,
    request: tauri::ipc::Request<'_>,
) -> Result<Option<String>, String> {
    // 先把头部与请求体取出为拥有所有权的数据，避免跨 await 持有 Request
    let name = extract_save_filename(&request)?;
    let bytes = extract_raw_body(&request)?;
    drop(request);

    // 测试/自动化：H5_SAVE_DIR 跳过保存对话框
    if let Some(test_dir) = std::env::var("H5_SAVE_DIR")
        .ok()
        .filter(|s| !s.trim().is_empty())
    {
        let dir = normalize_dir_path(PathBuf::from(test_dir))?;
        fs::create_dir_all(&dir).map_err(|e| format!("创建保存目录失败：{e}"))?;
        let target = dir.join(&name);
        fs::write(&target, &bytes).map_err(|e| format!("写入文件失败：{e}"))?;
        return Ok(Some(root_string(&target)));
    }

    let dialog_app = app.clone();
    let file_name = name;
    let saved = tauri::async_runtime::spawn_blocking(move || -> Result<Option<PathBuf>, String> {
        let mut builder = dialog_app
            .dialog()
            .file()
            .set_title("保存文件")
            .set_file_name(file_name);
        if let Some(downloads) = dirs::download_dir() {
            builder = builder.set_directory(downloads);
        }
        let picked = builder.blocking_save_file();
        let Some(fp) = picked else {
            return Ok(None);
        };
        let target = match fp {
            FilePath::Path(p) => p,
            FilePath::Url(u) => u
                .to_file_path()
                .map_err(|_| "无效的保存路径".to_string())?,
        };
        if let Some(parent) = target.parent() {
            if !parent.as_os_str().is_empty() {
                fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
            }
        }
        fs::write(&target, &bytes).map_err(|e| format!("写入文件失败：{e}"))?;
        Ok(Some(target))
    })
    .await
    .map_err(|e| format!("保存对话框失败：{e}"))??;

    Ok(saved.map(|p| root_string(&p)))
}

// ---------------------------------------------------------------------------
// 应用入口
// ---------------------------------------------------------------------------

pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        .setup(|app| {
            let _ = app.manage(AppState {
                root: Mutex::new(None),
            });

            // 在 setup 中创建主窗口，以便挂载导航安全拦截；
            // 因此 tauri.conf.json 的 app.windows 保持为空数组，避免双窗口冲突。
            let opener_handle = app.handle().clone();
            let _window =
                WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into()))
                    .title("H5 动画工坊")
                    .inner_size(1360.0, 880.0)
                    .min_inner_size(1024.0, 640.0)
                    .background_color(Color(0xf5, 0xf6, 0xf8, 0xff))
                    .on_navigation(move |url| {
                        if is_allowed_navigation(url) {
                            return true;
                        }
                        // 其余 http/https 交给系统浏览器打开，并拦截当前窗口跳转
                        if matches!(url.scheme(), "http" | "https") {
                            let _ = opener_handle
                                .opener()
                                .open_url(url.as_str().to_string(), None::<&str>);
                        }
                        false
                    })
                    .build()
                    .map_err(|e| format!("创建主窗口失败：{e}"))?;
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            ws_ensure,
            ws_current,
            ws_choose,
            ws_open,
            ws_list,
            ws_read_text,
            ws_write_text,
            ws_read_binary,
            ws_write_binary,
            ws_remove,
            ws_exists,
            ai_config_get,
            ai_config_save,
            ai_test_connection,
            ai_image_generate,
            app_read_builtin,
            app_save_file
        ])
        .run(tauri::generate_context!())
        .expect("运行 Tauri 应用失败");
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn percent_decode_handles_utf8_and_plus() {
        assert_eq!(percent_decode("plain").unwrap(), "plain");
        assert_eq!(percent_decode("a+b.txt").unwrap(), "a+b.txt");
        assert_eq!(
            percent_decode("works%2F%E4%BD%9C%E5%93%81.json").unwrap(),
            "works/作品.json"
        );
        assert!(percent_decode("%").is_err());
        assert!(percent_decode("%2").is_err());
        assert!(percent_decode("%ZZ").is_err());
        // 不完整的 UTF-8 序列
        assert!(percent_decode("%E4%BD").is_err());
    }

    #[test]
    fn normalize_builtin_rel_strips_prefix_and_rejects_escape() {
        assert_eq!(
            normalize_builtin_rel("./studio-assets/img/a.png").unwrap(),
            "studio-assets/img/a.png"
        );
        assert_eq!(
            normalize_builtin_rel("\\studio-assets\\img\\a.png").unwrap(),
            "studio-assets/img/a.png"
        );
        assert_eq!(normalize_builtin_rel("a/./b.png").unwrap(), "a/b.png");

        assert!(normalize_builtin_rel("../secret.txt").is_err());
        assert!(normalize_builtin_rel("a/../../b.txt").is_err());
        assert!(normalize_builtin_rel("/../etc/passwd").is_err());
        assert!(normalize_builtin_rel("C:/secret.txt").is_err());
        assert!(normalize_builtin_rel("").is_err());
    }

    #[test]
    fn navigation_allowlist() {
        assert!(is_allowed_navigation(&Url::parse("tauri://localhost/index.html").unwrap()));
        assert!(is_allowed_navigation(&Url::parse("http://tauri.localhost/index.html").unwrap()));
        assert!(is_allowed_navigation(&Url::parse("https://tauri.localhost/").unwrap()));
        assert!(is_allowed_navigation(&Url::parse("http://127.0.0.1:5180/").unwrap()));
        assert!(is_allowed_navigation(&Url::parse("about:blank").unwrap()));
        assert!(is_allowed_navigation(&Url::parse("data:text/plain,hi").unwrap()));
        assert!(is_allowed_navigation(&Url::parse("blob:http://tauri.localhost/abc").unwrap()));

        assert!(!is_allowed_navigation(&Url::parse("http://127.0.0.1:5173/").unwrap()));
        assert!(!is_allowed_navigation(&Url::parse("https://example.com/").unwrap()));
        assert!(!is_allowed_navigation(&Url::parse("file:///C:/Windows/win.ini").unwrap()));
    }
}
