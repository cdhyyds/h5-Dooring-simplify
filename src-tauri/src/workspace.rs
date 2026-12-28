// 工作区文件操作（纯 Rust，不依赖 Tauri，方便单独测试）
use std::fs;
use std::path::{Component, Path, PathBuf};
use std::time::{SystemTime, UNIX_EPOCH};

/// 工作区标记文件：有它就认为这是一份本应用的数据目录
pub const MARKER: &str = "index/studio.json";

/// 把相对路径安全地拼接到工作区根目录下
///
/// 拒绝绝对路径、Windows 盘符前缀、根目录与 `..` 组件；
/// 只允许 `Component::Normal` / `Component::CurDir`。
pub fn safe_path(root: &Path, rel: &str) -> Result<PathBuf, String> {
    let err = || format!("非法路径：{rel}");
    if rel.is_empty() {
        return Err(err());
    }

    let bytes = rel.as_bytes();
    // 拒绝以 / 或 \ 开头的绝对路径（跨平台统一拦截）
    if bytes[0] == b'/' || bytes[0] == b'\\' {
        return Err(err());
    }
    // 拒绝 Windows 盘符前缀：C:\foo、C:foo、d:/bar
    if bytes.len() >= 2 && bytes[0].is_ascii_alphabetic() && bytes[1] == b':' {
        return Err(err());
    }

    let mut target = root.to_path_buf();
    for comp in Path::new(rel).components() {
        match comp {
            Component::Normal(part) => target.push(part),
            Component::CurDir => {}
            Component::ParentDir | Component::RootDir | Component::Prefix(_) => return Err(err()),
        }
    }

    // 拼接到 root 后再校验归属；不要求目标文件已经存在
    if target == root || !target.starts_with(root) {
        return Err(err());
    }
    Ok(target)
}

/// 目录是否为空（忽略 `.DS_Store` 与 `desktop.ini`）；读取失败视为空
pub fn is_empty_dir(dir: &Path) -> bool {
    let Ok(entries) = fs::read_dir(dir) else {
        return true;
    };
    for entry in entries.flatten() {
        let name = entry.file_name();
        let name = name.to_string_lossy();
        if name != ".DS_Store" && name != "desktop.ini" {
            return false;
        }
    }
    true
}

/// 初始化目录结构（幂等）
pub fn init(root: &Path) -> Result<(), String> {
    for d in ["works", "assets", "fonts", "index"] {
        fs::create_dir_all(root.join(d)).map_err(|e| format!("创建目录 {d} 失败：{e}"))?;
    }
    let marker = root.join(MARKER);
    if !marker.exists() {
        let doc = serde_json::json!({
            "app": "h5-anim-studio",
            "version": 1,
            "createdAt": iso_now(),
        });
        let text =
            serde_json::to_string_pretty(&doc).map_err(|e| format!("序列化工作区标记失败：{e}"))?;
        write_text(root, MARKER, &text)?;
    }
    Ok(())
}

/// 目录中是否存在工作区标记文件
pub fn is_valid_workspace(dir: &Path) -> bool {
    dir.join(MARKER).exists()
}

/// 读取文本文件：路径非法返回 Err，文件不存在返回 Ok(None)
pub fn read_text(root: &Path, rel: &str) -> Result<Option<String>, String> {
    let p = safe_path(root, rel)?;
    match fs::read_to_string(&p) {
        Ok(text) => Ok(Some(text)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取文件失败：{e}")),
    }
}

/// 原子写入文本：先写 `.tmp` 再重命名覆盖
pub fn write_text(root: &Path, rel: &str, text: &str) -> Result<(), String> {
    let p = safe_path(root, rel)?;
    ensure_parent(&p)?;
    let tmp = tmp_path(&p);
    fs::write(&tmp, text.as_bytes()).map_err(|e| format!("写入临时文件失败：{e}"))?;
    replace_file(&tmp, &p)
}

/// 读取二进制文件：路径非法返回 Err，文件不存在返回 Ok(None)
pub fn read_binary(root: &Path, rel: &str) -> Result<Option<Vec<u8>>, String> {
    let p = safe_path(root, rel)?;
    match fs::read(&p) {
        Ok(bytes) => Ok(Some(bytes)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("读取文件失败：{e}")),
    }
}

/// 原子写入二进制：先写 `.tmp` 再重命名覆盖
pub fn write_binary(root: &Path, rel: &str, bytes: &[u8]) -> Result<(), String> {
    let p = safe_path(root, rel)?;
    ensure_parent(&p)?;
    let tmp = tmp_path(&p);
    fs::write(&tmp, bytes).map_err(|e| format!("写入临时文件失败：{e}"))?;
    replace_file(&tmp, &p)
}

/// 删除文件：路径非法返回 Err，文件不存在忽略
pub fn remove(root: &Path, rel: &str) -> Result<(), String> {
    let p = safe_path(root, rel)?;
    match fs::remove_file(&p) {
        Ok(()) => Ok(()),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(e) => Err(format!("删除文件失败：{e}")),
    }
}

/// 路径（相对工作区）是否存在
pub fn exists(root: &Path, rel: &str) -> Result<bool, String> {
    Ok(safe_path(root, rel)?.exists())
}

/// 列出 works / assets / fonts 下的文件名（过滤 `.tmp`）
pub fn list(root: &Path, kind: &str) -> Result<Vec<String>, String> {
    if !matches!(kind, "works" | "assets" | "fonts") {
        return Err(format!("不支持的列表类型：{kind}"));
    }
    let dir = safe_path(root, kind)?;
    let entries = match fs::read_dir(&dir) {
        Ok(entries) => entries,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(Vec::new()),
        Err(e) => return Err(format!("读取目录失败：{e}")),
    };

    let mut names: Vec<String> = Vec::new();
    for entry in entries.flatten() {
        let name = entry.file_name().to_string_lossy().into_owned();
        if !name.ends_with(".tmp") {
            names.push(name);
        }
    }
    names.sort();
    Ok(names)
}

/// 递归复制目录内容（目标已存在同名文件会被覆盖，忽略 `.tmp` 文件）
pub fn copy_into(from: &Path, to: &Path) -> Result<(), String> {
    fs::create_dir_all(to).map_err(|e| format!("创建目标目录失败：{e}"))?;
    let entries = fs::read_dir(from).map_err(|e| format!("读取源目录失败：{e}"))?;
    for entry in entries {
        let entry = entry.map_err(|e| format!("读取源目录项失败：{e}"))?;
        let name = entry.file_name();
        if name.to_string_lossy().ends_with(".tmp") {
            continue;
        }
        let src = entry.path();
        let dst = to.join(&name);
        let meta = fs::metadata(&src).map_err(|e| format!("读取文件信息失败：{e}"))?;
        if meta.is_dir() {
            copy_into(&src, &dst)?;
        } else {
            fs::copy(&src, &dst).map_err(|e| format!("复制文件失败：{e}"))?;
        }
    }
    Ok(())
}

fn ensure_parent(path: &Path) -> Result<(), String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("创建目录失败：{e}"))?;
    }
    Ok(())
}

fn tmp_path(path: &Path) -> PathBuf {
    let mut tmp = path.as_os_str().to_os_string();
    tmp.push(".tmp");
    PathBuf::from(tmp)
}

/// 用临时文件替换目标文件；Windows 下 rename 覆盖失败时先删除目标再重试
fn replace_file(tmp: &Path, target: &Path) -> Result<(), String> {
    match fs::rename(tmp, target) {
        Ok(()) => Ok(()),
        Err(first_err) => {
            if target.exists() {
                fs::remove_file(target).map_err(|e| {
                    let _ = fs::remove_file(tmp);
                    format!("覆盖目标文件失败：{e}")
                })?;
            }
            fs::rename(tmp, target).map_err(|e| {
                let _ = fs::remove_file(tmp);
                format!("写入文件失败：{e}（首次重命名错误：{first_err}）")
            })
        }
    }
}

/// 生成与 JS `new Date().toISOString()` 一致的 UTC 时间字符串
fn iso_now() -> String {
    let dur = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default();
    let secs = dur.as_secs();
    let millis = dur.subsec_millis();
    let days = (secs / 86_400) as i64;
    let rem = secs % 86_400;
    let (year, month, day) = civil_from_days(days);
    format!(
        "{:04}-{:02}-{:02}T{:02}:{:02}:{:02}.{:03}Z",
        year,
        month,
        day,
        rem / 3600,
        (rem % 3600) / 60,
        rem % 60,
        millis
    )
}

/// Unix 纪元天数转公历年月日（Howard Hinnant 算法）
fn civil_from_days(days_since_epoch: i64) -> (i64, u32, u32) {
    let z = days_since_epoch + 719_468;
    let era = if z >= 0 { z } else { z - 146_096 } / 146_097;
    let doe = (z - era * 146_097) as i64; // [0, 146096]
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365; // [0, 399]
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100); // [0, 365]
    let mp = (5 * doy + 2) / 153; // [0, 11]
    let d = (doy - (153 * mp + 2) / 5 + 1) as u32;
    let m = (if mp < 10 { mp + 3 } else { mp - 9 }) as u32;
    (if m <= 2 { y + 1 } else { y }, m, d)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::sync::atomic::{AtomicUsize, Ordering};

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
                "h5-anim-workspace-test-{}-{}-{}",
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
    fn safe_path_accepts_normal_relative_paths() {
        let tmp = TempDir::new();
        let root = tmp.path();

        let p = safe_path(root, "works/demo.json").unwrap();
        assert_eq!(p, root.join("works").join("demo.json"));

        // 允许 ./ 组件并归一到同一路径
        let p2 = safe_path(root, "./works/./demo.json").unwrap();
        assert_eq!(p, p2);

        // 不要求目标文件已存在
        assert!(!p.exists());
    }

    #[test]
    fn safe_path_rejects_traversal_and_root() {
        let tmp = TempDir::new();
        let root = tmp.path();

        for bad in [
            "..",
            "../evil.txt",
            "works/../../evil.txt",
            "works/../secret.txt",
            ".",
            "./",
            "",
        ] {
            assert!(safe_path(root, bad).is_err(), "应拒绝：{bad}");
        }
    }

    #[test]
    fn safe_path_rejects_absolute_and_drive_paths() {
        let tmp = TempDir::new();
        let root = tmp.path();

        for bad in [
            "/etc/passwd",
            "\\Windows\\win.ini",
            "/",
            "C:\\Windows\\win.ini",
            "C:/Windows/win.ini",
            "c:relative.txt",
            "D:foo",
        ] {
            assert!(safe_path(root, bad).is_err(), "应拒绝：{bad}");
        }
    }

    #[test]
    fn init_creates_structure_and_marker_idempotently() {
        let tmp = TempDir::new();
        let root = tmp.path();

        assert!(!is_valid_workspace(root));
        init(root).unwrap();
        for d in ["works", "assets", "fonts", "index"] {
            assert!(root.join(d).is_dir(), "应创建目录：{d}");
        }
        assert!(is_valid_workspace(root));

        let marker_text = read_text(root, MARKER).unwrap().unwrap();
        let value: serde_json::Value = serde_json::from_str(&marker_text).unwrap();
        assert_eq!(value["app"], "h5-anim-studio");
        assert_eq!(value["version"], 1);
        let created = value["createdAt"].as_str().unwrap();
        assert!(created.contains('T') && created.ends_with('Z'));

        // 再次 init 不应覆盖已有标记文件
        let custom = "{\"custom\":true}";
        write_text(root, MARKER, custom).unwrap();
        init(root).unwrap();
        assert_eq!(read_text(root, MARKER).unwrap().unwrap(), custom);
    }

    #[test]
    fn is_empty_dir_ignores_junk_files() {
        let tmp = TempDir::new();
        let root = tmp.path();

        // 不存在的目录视为空
        assert!(is_empty_dir(&root.join("not-exists")));

        // 空目录
        let empty = root.join("empty");
        fs::create_dir_all(&empty).unwrap();
        assert!(is_empty_dir(&empty));

        // 只含 .DS_Store 与 desktop.ini 仍视为空
        fs::write(empty.join(".DS_Store"), b"x").unwrap();
        fs::write(empty.join("desktop.ini"), b"x").unwrap();
        assert!(is_empty_dir(&empty));

        // 含其它文件则非空
        fs::write(empty.join("a.txt"), b"x").unwrap();
        assert!(!is_empty_dir(&empty));

        // 含子目录也非空
        let with_dir = root.join("with-dir");
        fs::create_dir_all(with_dir.join("sub")).unwrap();
        assert!(!is_empty_dir(&with_dir));
    }

    #[test]
    fn write_text_is_atomic_and_overwrites() {
        let tmp = TempDir::new();
        let root = tmp.path();
        init(root).unwrap();

        write_text(root, "works/a.json", "hello").unwrap();
        assert_eq!(read_text(root, "works/a.json").unwrap().unwrap(), "hello");

        // 覆盖已有文件
        write_text(root, "works/a.json", "世界").unwrap();
        assert_eq!(read_text(root, "works/a.json").unwrap().unwrap(), "世界");

        // 不应留下 .tmp 文件
        assert!(!root.join("works").join("a.json.tmp").exists());
        let names = list(root, "works").unwrap();
        assert_eq!(names, vec!["a.json".to_string()]);

        // 自动创建嵌套目录
        write_text(root, "assets/nested/b.txt", "nested").unwrap();
        assert_eq!(
            read_text(root, "assets/nested/b.txt").unwrap().unwrap(),
            "nested"
        );

        // 不存在返回 None，非法路径返回 Err
        assert!(read_text(root, "works/missing.json").unwrap().is_none());
        assert!(read_text(root, "../outside.txt").is_err());
    }

    #[test]
    fn binary_read_write_and_overwrite() {
        let tmp = TempDir::new();
        let root = tmp.path();
        init(root).unwrap();

        assert!(read_binary(root, "assets/img.bin").unwrap().is_none());

        let bytes = vec![0u8, 1, 2, 128, 255];
        write_binary(root, "assets/img.bin", &bytes).unwrap();
        assert_eq!(read_binary(root, "assets/img.bin").unwrap().unwrap(), bytes);

        let bytes2 = vec![9u8, 8, 7];
        write_binary(root, "assets/img.bin", &bytes2).unwrap();
        assert_eq!(
            read_binary(root, "assets/img.bin").unwrap().unwrap(),
            bytes2
        );
        assert!(!root.join("assets").join("img.bin.tmp").exists());

        assert!(read_binary(root, "../evil.bin").is_err());
        assert!(write_binary(root, "/abs.bin", &[1]).is_err());
    }

    #[test]
    fn remove_and_exists_work() {
        let tmp = TempDir::new();
        let root = tmp.path();
        init(root).unwrap();

        assert!(!exists(root, "works/b.json").unwrap());
        write_text(root, "works/b.json", "b").unwrap();
        assert!(exists(root, "works/b.json").unwrap());

        remove(root, "works/b.json").unwrap();
        assert!(!exists(root, "works/b.json").unwrap());

        // 文件不存在时 remove 也应成功
        remove(root, "works/b.json").unwrap();

        // 非法路径返回 Err
        assert!(remove(root, "../x").is_err());
        assert!(exists(root, "../x").is_err());
    }

    #[test]
    fn list_enforces_whitelist_and_filters_tmp() {
        let tmp = TempDir::new();
        let root = tmp.path();
        init(root).unwrap();

        // 空目录返回空列表
        assert!(list(root, "works").unwrap().is_empty());

        write_text(root, "works/a.json", "a").unwrap();
        write_text(root, "works/b.json", "b").unwrap();
        fs::write(root.join("works").join("c.json.tmp"), b"tmp").unwrap();

        let mut names = list(root, "works").unwrap();
        names.sort();
        assert_eq!(names, vec!["a.json".to_string(), "b.json".to_string()]);

        // 非法 kind 一律拒绝
        assert!(list(root, "index").is_err());
        assert!(list(root, "other").is_err());
        assert!(list(root, "../works").is_err());

        // 目录不存在返回空 Vec
        let tmp2 = TempDir::new();
        assert!(list(tmp2.path(), "fonts").unwrap().is_empty());
    }

    #[test]
    fn copy_into_is_recursive_and_skips_tmp() {
        let tmp = TempDir::new();
        let root = tmp.path();
        let from = root.join("from");
        let to = root.join("to");

        fs::create_dir_all(from.join("sub")).unwrap();
        fs::write(from.join("a.txt"), b"hello").unwrap();
        fs::write(from.join("b.tmp"), b"skip").unwrap();
        fs::write(from.join("sub").join("c.bin"), [1u8, 2, 3]).unwrap();
        fs::write(from.join("sub").join("d.tmp"), b"skip").unwrap();

        // 目标已有同名文件时覆盖
        fs::create_dir_all(&to).unwrap();
        fs::write(to.join("a.txt"), b"old").unwrap();

        copy_into(&from, &to).unwrap();

        assert_eq!(fs::read(to.join("a.txt")).unwrap(), b"hello".to_vec());
        assert_eq!(
            fs::read(to.join("sub").join("c.bin")).unwrap(),
            vec![1u8, 2, 3]
        );
        assert!(!to.join("b.tmp").exists());
        assert!(!to.join("sub").join("d.tmp").exists());

        // 源目录不存在返回 Err
        assert!(copy_into(&root.join("missing"), &root.join("x")).is_err());
    }
}
