// 桌面端桥接：工作区文件存储
// - Tauri 2 环境：通过 @tauri-apps/api/core 的 invoke 调用 Rust 侧 IPC 命令
// - Electron 环境：使用 preload 注入的 window.desktop
// - 浏览器环境：返回 undefined，所有调用退回到 IndexedDB（见 db.ts）
import { invoke } from "@tauri-apps/api/core";

export interface DesktopStorageApi {
  /** 确保已选定工作区（首次启动会弹目录选择），返回目录路径 */
  ensureWorkspace(): Promise<string>;
  currentWorkspace(): Promise<string>;
  /** 更换目录（主进程负责复制当前数据）；取消返回 null */
  chooseWorkspace(): Promise<string | null>;
  openWorkspace(): Promise<string>;
  list(kind: "works" | "assets" | "fonts"): Promise<string[]>;
  readText(rel: string): Promise<string | null>;
  writeText(rel: string, text: string): Promise<void>;
  readBinary(rel: string): Promise<Uint8Array | ArrayBuffer | null>;
  writeBinary(rel: string, bytes: Uint8Array): Promise<void>;
  remove(rel: string): Promise<void>;
  exists(rel: string): Promise<boolean>;
  /** 读取随应用打包的素材（studio-assets/...），桌面端 file:// 下 fetch 不可用 */
  readBuiltinFile(rel: string): Promise<Uint8Array | ArrayBuffer | null>;
  /** 另存为（导出 ZIP / HTML / JSON），返回保存路径；取消返回 null */
  saveFile(defaultName: string, bytes: Uint8Array): Promise<string | null>;
}

export interface DesktopBridge {
  isDesktop: boolean;
  storage: DesktopStorageApi;
}

/** 判断错误消息（转字符串）里是否包含指定的错误标记 */
function hasErrorMarker(err: unknown, marker: string): boolean {
  return String(err).includes(marker);
}

/**
 * 把入参规范化为标准 Uint8Array（视图只覆盖自身区间，不共享多余的 buffer 数据）。
 * 已满足“整块 buffer”条件时直接复用，避免多余拷贝。
 */
function toUint8Array(bytes: Uint8Array | ArrayBuffer): Uint8Array {
  const view = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (view.byteOffset === 0 && view.byteLength === view.buffer.byteLength) {
    return view;
  }
  // 视图只是 buffer 的一部分时，切出独立副本，避免传给 Tauri raw body 时带出多余数据
  return new Uint8Array(view.buffer.slice(view.byteOffset, view.byteOffset + view.byteLength));
}

/** 基于 Tauri 2 IPC 命令构造桌面桥接实现 */
function createTauriStorage(): DesktopStorageApi {
  return {
    ensureWorkspace: () => invoke<string>("ws_ensure"),
    currentWorkspace: () => invoke<string>("ws_current"),
    chooseWorkspace: () => invoke<string | null>("ws_choose"),
    openWorkspace: () => invoke<string>("ws_open"),
    list: (kind) => invoke<string[]>("ws_list", { kind }),
    readText: (rel) => invoke<string | null>("ws_read_text", { rel }),
    writeText: (rel, text) => invoke<void>("ws_write_text", { rel, text }),
    async readBinary(rel) {
      try {
        return await invoke<ArrayBuffer>("ws_read_binary", { rel });
      } catch (err) {
        // 文件不存在时 Rust 侧返回带 __NOT_FOUND__ 标记的错误，这里转成 null
        if (hasErrorMarker(err, "__NOT_FOUND__")) return null;
        throw err;
      }
    },
    async writeBinary(rel, bytes) {
      const payload = toUint8Array(bytes);
      // 相对路径通过 header 传递，避免作为 raw body 的附加参数
      await invoke<void>("ws_write_binary", payload, {
        headers: { "x-rel": encodeURIComponent(rel) },
      });
    },
    remove: (rel) => invoke<void>("ws_remove", { rel }),
    exists: (rel) => invoke<boolean>("ws_exists", { rel }),
    async readBuiltinFile(rel) {
      try {
        return await invoke<ArrayBuffer>("app_read_builtin", { rel });
      } catch (err) {
        // 内置文件不存在时返回 null，其他错误继续抛出
        if (hasErrorMarker(err, "__NOT_FOUND__")) return null;
        throw err;
      }
    },
    async saveFile(defaultName, bytes) {
      const payload = toUint8Array(bytes);
      // 默认文件名通过 header 传递，避免作为 raw body 的附加参数
      return await invoke<string | null>("app_save_file", payload, {
        headers: { "x-filename": encodeURIComponent(defaultName) },
      });
    },
  };
}

// 缓存 Tauri 环境下的桥接单例，避免重复构造
let tauriBridge: DesktopBridge | undefined;

export function getDesktop(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  // Tauri 2 环境优先：检测内部注入的全局对象
  if ((window as any).__TAURI_INTERNALS__) {
    if (!tauriBridge) {
      tauriBridge = { isDesktop: true, storage: createTauriStorage() };
    }
    return tauriBridge;
  }
  // 非 Tauri 环境保持 Electron 的 window.desktop 检测逻辑
  const d = (window as any).desktop as DesktopBridge | undefined;
  return d && d.isDesktop && d.storage ? d : undefined;
}
