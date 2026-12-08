// 预加载：只暴露工作区存储 API，渲染进程仍然没有 Node 权限
const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  isDesktop: true,
  storage: {
    ensureWorkspace: () => ipcRenderer.invoke("ws:ensure"),
    currentWorkspace: () => ipcRenderer.invoke("ws:current"),
    chooseWorkspace: () => ipcRenderer.invoke("ws:choose"),
    openWorkspace: () => ipcRenderer.invoke("ws:open"),
    list: (kind) => ipcRenderer.invoke("ws:list", kind),
    readText: (rel) => ipcRenderer.invoke("ws:readText", rel),
    writeText: (rel, text) => ipcRenderer.invoke("ws:writeText", rel, text),
    readBinary: (rel) => ipcRenderer.invoke("ws:readBinary", rel),
    writeBinary: (rel, bytes) => ipcRenderer.invoke("ws:writeBinary", rel, bytes),
    remove: (rel) => ipcRenderer.invoke("ws:remove", rel),
    exists: (rel) => ipcRenderer.invoke("ws:exists", rel),
    // 读取随应用打包的静态资源（dist/vendor/...），file:// 下 fetch 不可用
    readBuiltinFile: (rel) => ipcRenderer.invoke("app:readBuiltin", rel),
    // 导出文件：弹「另存为」，返回保存路径（取消为 null）
    saveFile: (defaultName, bytes) => ipcRenderer.invoke("app:saveFile", defaultName, bytes),
  },
});
