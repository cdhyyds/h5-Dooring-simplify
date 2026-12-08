// 桌面端（Electron）桥接：工作区文件存储
// 浏览器里没有 window.desktop，所有调用会退回 IndexedDB（见 db.ts）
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
  /** 读取随应用打包的静态资源（如 public/vendor），桌面端 file:// 下 fetch 不可用 */
  readBuiltinFile(rel: string): Promise<Uint8Array | ArrayBuffer | null>;
  /** 另存为（导出 ZIP / HTML / JSON），返回保存路径；取消返回 null */
  saveFile(defaultName: string, bytes: Uint8Array): Promise<string | null>;
}

export interface DesktopBridge {
  isDesktop: boolean;
  storage: DesktopStorageApi;
}

export function getDesktop(): DesktopBridge | undefined {
  if (typeof window === "undefined") return undefined;
  const d = (window as any).desktop as DesktopBridge | undefined;
  return d && d.isDesktop && d.storage ? d : undefined;
}
