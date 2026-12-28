import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Input, Tag, Upload } from "antd";
import { CopyOutlined, SettingOutlined, ThunderboltOutlined, UploadOutlined } from "@ant-design/icons";
import type { AssetFolder, GlobalAsset } from "../types";
import { nextZIndex, useEditor } from "../store";
import { getAsset, listAssets, type StoredAsset } from "../db";
import { createImageLayer } from "../factory";
import { addLayer, updateWorkSettings } from "../actions";
import { isAiImageSupported } from "../ai-image";
import AiGenerateModal from "./AiGenerateModal";
import AiSettingsModal from "./AiSettingsModal";
import {
  copyGlobalToCurrentWork,
  createGlobalFolder,
  deleteGlobalFolder,
  ensureGlobalAssets,
  getGlobalAssets,
  getGlobalFolders,
  moveGlobalAssetToFolder,
  renameGlobalFolder,
  uploadGlobalAsset,
} from "../assets-global";
import {
  assetUsage,
  createFolder,
  deleteFolder,
  deleteWorkAsset,
  moveAssetToFolder,
  renameFolder,
  uploadImageToWork,
  workAudioAssets,
  workFolders,
  workImageAssets,
} from "../assets-library";

export default function AssetsPanel({ localUrls }: { localUrls: Record<string, string> }) {
  const work = useEditor((s) => s.work)!;
  const pageIndex = useEditor((s) => s.pageIndex);
  const page = work.pages[pageIndex];
  const { message, modal } = App.useApp();
  const [mine, setMine] = useState<StoredAsset[]>([]);
  const [tab, setTab] = useState<"work" | "global">("work");
  const [folder, setFolder] = useState<string>("all"); // all | none | folderId
  const [globalList, setGlobalList] = useState<GlobalAsset[]>([]);
  const [gFolders, setGFolders] = useState<AssetFolder[]>([]);
  const [gFolder, setGFolder] = useState<string>("all"); // all | none | folderId
  const [gurls, setGurls] = useState<Record<string, string>>({});
  const [dragging, setDragging] = useState<string | null>(null);
  const [gDragging, setGDragging] = useState<string | null>(null);
  const [aiGenOpen, setAiGenOpen] = useState(false);
  const [aiSettingsOpen, setAiSettingsOpen] = useState(false);
  const [aiRefAssetId, setAiRefAssetId] = useState<string | undefined>(undefined);
  const urlsRef = useRef<string[]>([]);
  const aiSupported = isAiImageSupported();

  const reloadMine = async () => setMine(await listAssets());
  // 只有在素材清单变化（上传/删除/切换作品）时才重读文件，拖拽编辑不会触发
  const assetSig = `${work.id}|${(work.assets || []).map((a) => a.id).join(",")}`;
  useEffect(() => {
    reloadMine();
  }, [assetSig]);

  // 通用素材：清单 + 分类夹 + 缩略图 URL（离开时回收）
  const reloadGlobal = async () => {
    await ensureGlobalAssets();
    // 编辑器内通用素材面板以图片为主，顶部只展示图片分类夹
    const [list, fs] = await Promise.all([getGlobalAssets(), getGlobalFolders("image")]);
    setGlobalList(list);
    setGFolders(fs);
    urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    urlsRef.current = [];
    const map: Record<string, string> = {};
    for (const g of list) {
      const s = await getAsset(g.id);
      if (!s) continue;
      const u = URL.createObjectURL(s.blob);
      urlsRef.current.push(u);
      map[g.id] = u;
    }
    setGurls(map);
  };

  useEffect(() => {
    reloadGlobal();
    return () => {
      urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
      urlsRef.current = [];
    };
  }, []);

  const folders = workFolders(work);
  const assets = workImageAssets(work);
  const audioAssets = workAudioAssets(work);
  const currentMusicId = work.music?.kind === "local" ? work.music.id : "";

  const myAssets = useMemo(
    () =>
      assets
        .map((a) => ({ meta: a, stored: mine.find((m) => m.id === a.id) }))
        .filter((x) => x.stored)
        .filter((x) =>
          folder === "all" ? true : folder === "none" ? !x.meta.folderId : x.meta.folderId === folder
        ),
    [assets, mine, folder]
  );

  const addFromUrl = async (url: string, ref: Parameters<typeof createImageLayer>[0]) => {
    // 刚上传时 localUrls 可能尚未异步回填，避免 img.src = "" 导致 onload/onerror 都不触发
    let targetUrl = url;
    let tempUrl = "";
    if (!targetUrl && ref.kind === "local") {
      const stored = mine.find((m) => m.id === ref.id) || (await getAsset(ref.id));
      if (stored?.blob) {
        tempUrl = URL.createObjectURL(stored.blob);
        targetUrl = tempUrl;
      }
    }
    const size = targetUrl
      ? await new Promise<{ w: number; h: number }>((resolve) => {
          let settled = false;
          const finish = (w: number, h: number) => {
            if (settled) return;
            settled = true;
            resolve({ w, h });
          };
          const timer = window.setTimeout(() => finish(200, 200), 3000);
          const img = new Image();
          img.onload = () => {
            window.clearTimeout(timer);
            finish(img.naturalWidth || 200, img.naturalHeight || 200);
          };
          img.onerror = () => {
            window.clearTimeout(timer);
            finish(200, 200);
          };
          img.src = targetUrl;
        })
      : { w: 200, h: 200 };
    if (tempUrl) URL.revokeObjectURL(tempUrl);
    addLayer(createImageLayer(ref, size.w, size.h, nextZIndex(page.layers)));
  };

  const newFolder = () => {
    let name = "";
    modal.confirm({
      title: "新建素材夹",
      icon: null,
      content: <Input placeholder="例如：背景图 / 截图 / 二维码" onChange={(e) => (name = e.target.value)} />,
      okText: "创建",
      onOk: () => {
        const id = createFolder(name);
        setFolder(id);
      },
    });
  };

  const copyToWork = async (g: GlobalAsset) => {
    const meta = await copyGlobalToCurrentWork(g.id);
    if (!meta) {
      message.warning("这个素材的文件缺失，无法复制");
      return;
    }
    await reloadMine();
    message.success(`已复制「${g.name}」到本作品素材`);
  };

  const globalFolderOf = (g: GlobalAsset) =>
    g.folderId && gFolders.some((f) => f.id === g.folderId) ? (g.folderId as string) : "";
  const globalInFolder = (g: GlobalAsset) =>
    gFolder === "all" ? true : gFolder === "none" ? !globalFolderOf(g) : globalFolderOf(g) === gFolder;
  const visibleGlobals = globalList.filter(globalInFolder);
  const globalImages = useMemo(() => globalList.filter((g) => g.kind === "image"), [globalList]);
  const currentGFolder = gFolder !== "all" && gFolder !== "none" ? gFolders.find((f) => f.id === gFolder) : null;

  const openAiGenerate = (refAssetId?: string) => {
    if (!aiSupported) {
      message.info("AI 生图功能仅在桌面版可用");
      return;
    }
    setAiRefAssetId(refAssetId);
    setAiGenOpen(true);
  };

  const handleInsertAiImage = async (saved: GlobalAsset, file: File) => {
    const meta = await copyGlobalToCurrentWork(saved.id);
    if (!meta) {
      message.warning("已保存到通用素材，但复制到当前作品失败");
      return;
    }
    await reloadMine();
    const tempUrl = URL.createObjectURL(file);
    try {
      await addFromUrl(tempUrl, { kind: "local", id: meta.id, name: meta.name });
    } finally {
      URL.revokeObjectURL(tempUrl);
    }
    setAiGenOpen(false);
    message.success(`已保存「${saved.name}」并插入当前页`);
  };

  const newGlobalFolder = () => {
    let name = "";
    modal.confirm({
      title: "新建通用素材夹",
      icon: null,
      content: <Input placeholder="例如：插画 / 图标 / 背景" onChange={(e) => (name = e.target.value)} />,
      okText: "创建",
      cancelText: "取消",
      onOk: async () => {
        const id = await createGlobalFolder(name, "image");
        await reloadGlobal();
        setGFolder(id);
        message.success("已创建通用素材夹");
      },
    });
  };

  const editGlobalFolder = (f: AssetFolder) => {
    let name = f.name;
    let inst: ReturnType<typeof modal.confirm> | null = null;
    inst = modal.confirm({
      title: "通用素材夹设置",
      icon: null,
      content: (
        <>
          <Input defaultValue={f.name} onChange={(e) => (name = e.target.value)} />
          <div style={{ marginTop: 8, fontSize: 12, color: "#8f959e" }}>
            删除夹子后，里面的素材会回到「未分类」，素材本身不会被删除
          </div>
          <Button
            danger
            size="small"
            style={{ marginTop: 8 }}
            onClick={async () => {
              await deleteGlobalFolder(f.id);
              if (gFolder === f.id) setGFolder("all");
              inst?.destroy();
              await reloadGlobal();
              message.success("已删除素材夹，素材已回到未分类");
            }}
          >
            删除这个夹子
          </Button>
        </>
      ),
      okText: "保存",
      cancelText: "取消",
      onOk: async () => {
        await renameGlobalFolder(f.id, name);
        await reloadGlobal();
      },
    });
  };

  const moveGlobalFolder = async (assetId: string, folderId?: string) => {
    const r = await moveGlobalAssetToFolder(assetId, folderId);
    if (!r.ok && r.reason === "mismatch") {
      message.warning("图片和音频的分类夹不能混用");
      return;
    }
    const fname = folderId ? gFolders.find((f) => f.id === folderId)?.name : "未分类";
    message.success(`已移到「${fname}」`);
    await reloadGlobal();
  };

  return (
    <div>
      <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
        <Button size="small" type={tab === "work" ? "primary" : "default"} onClick={() => setTab("work")}>
          作品素材（{assets.length}）
        </Button>
        <Button size="small" type={tab === "global" ? "primary" : "default"} onClick={() => setTab("global")}>
          通用素材（{globalList.length}）
        </Button>
      </div>

      {tab === "work" ? (
        <>
          <div className="asset-folders">
            <span className={`asset-folder${folder === "all" ? " active" : ""}`} onClick={() => setFolder("all")}>
              全部
            </span>
            <span
              className={`asset-folder${folder === "none" ? " active" : ""}`}
              onClick={() => setFolder("none")}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                const id = e.dataTransfer.getData("text/asset-id");
                if (id) moveAssetToFolder(id, undefined);
                setDragging(null);
              }}
            >
              未分类
            </span>
            {folders.map((f) => (
              <span
                key={f.id}
                className={`asset-folder${folder === f.id ? " active" : ""}${dragging ? " droppable" : ""}`}
                onClick={() => setFolder(f.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  const id = e.dataTransfer.getData("text/asset-id");
                  if (id) {
                    moveAssetToFolder(id, f.id);
                    message.success(`已移入「${f.name}」`);
                  }
                  setDragging(null);
                }}
                onDoubleClick={() => {
                  let name = f.name;
                  modal.confirm({
                    title: "素材夹设置",
                    icon: null,
                    content: (
                      <>
                        <Input defaultValue={f.name} onChange={(e) => (name = e.target.value)} />
                        <div style={{ marginTop: 8, fontSize: 12, color: "#8f959e" }}>
                          删除夹子后，里面的素材会回到「未分类」
                        </div>
                      </>
                    ),
                    okText: "保存",
                    cancelText: "删除夹子",
                    onOk: () => renameFolder(f.id, name),
                    onCancel: () => deleteFolder(f.id),
                  });
                }}
                title="把图片拖到这里归类；双击可重命名/删除"
              >
                {f.name}
              </span>
            ))}
            <span className="asset-folder add" onClick={newFolder} title="新建素材夹">
              ＋新建
            </span>
          </div>

          <div style={{ display: "flex", gap: 6, marginBottom: 10 }}>
            <Upload
              showUploadList={false}
              accept="image/*"
              beforeUpload={async (file) => {
                await uploadImageToWork(file as File);
                await reloadMine();
                message.success("已加入本作品素材");
                return false;
              }}
            >
              <Button icon={<UploadOutlined />}>上传到本作品</Button>
            </Upload>
            {aiSupported ? (
              <Button icon={<ThunderboltOutlined />} onClick={() => openAiGenerate()}>
                AI 生图
              </Button>
            ) : null}
          </div>

          {myAssets.length === 0 ? (
            <div className="empty-tip">
              {folder === "all" ? "这个作品还没有自己的素材" : "这个素材夹还是空的"}
              <br />
              可以上传，或到「通用素材」复制一份进来
            </div>
          ) : (
            <div className="asset-grid">
              {myAssets.map(({ meta }) => (
                <div
                  key={meta.id}
                  className="asset-cell"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/asset-id", meta.id);
                    setDragging(meta.id);
                  }}
                  onDragEnd={() => setDragging(null)}
                  title={`${meta.name}（被使用 ${assetUsage(work, meta.id)} 次）｜拖到上方素材夹可归类`}
                >
                  <img
                    src={localUrls[meta.id] || ""}
                    alt={meta.name}
                    onClick={() =>
                      addFromUrl(localUrls[meta.id] || "", { kind: "local", id: meta.id, name: meta.name })
                    }
                  />
                  <button
                    className="del"
                    onClick={(e) => {
                      e.stopPropagation();
                      modal.confirm({
                        title: `删除素材「${meta.name}」？`,
                        content: "只会从本作品的素材库移除，不影响其它作品。",
                        okText: "删除",
                        okButtonProps: { danger: true },
                        onOk: async () => {
                          const r = await deleteWorkAsset(meta.id);
                          if (!r.ok && r.reason === "in-use") {
                            message.warning("这个素材还在画布里使用，先删掉用它的元素再删素材");
                            return;
                          }
                          await reloadMine();
                          message.success("已删除");
                        },
                      });
                    }}
                  >
                    ×
                  </button>
                </div>
              ))}
            </div>
          )}

          {audioAssets.length > 0 && (
            <div style={{ marginTop: 14 }}>
              <div className="st-prop-title" style={{ marginBottom: 6 }}>
                <span>本作品音频（{audioAssets.length}）</span>
              </div>
              {audioAssets.map((a) => (
                <div key={a.id} className="asset-audio-row">
                  <span className="asset-audio-name" title={a.name}>
                    ♪ {a.name}
                  </span>
                  {currentMusicId === a.id ? (
                    <Tag style={{ marginRight: 0 }}>当前音乐</Tag>
                  ) : (
                    <Button
                      size="small"
                      type="link"
                      onClick={() => {
                        updateWorkSettings({ music: { kind: "local", id: a.id, name: a.name } });
                        message.success("已设为背景音乐");
                      }}
                    >
                      设为音乐
                    </Button>
                  )}
                  <Button
                    size="small"
                    type="link"
                    danger
                    onClick={() =>
                      modal.confirm({
                        title: `删除音频「${a.name}」？`,
                        content: "只会从本作品素材库移除，不影响其它作品。",
                        okText: "删除",
                        okButtonProps: { danger: true },
                        onOk: async () => {
                          const r = await deleteWorkAsset(a.id);
                          if (!r.ok && r.reason === "in-use") {
                            message.warning("它是当前背景音乐，先在页面设置里换掉再删");
                            return;
                          }
                          await reloadMine();
                          message.success("已删除");
                        },
                      })
                    }
                  >
                    删除
                  </Button>
                </div>
              ))}
            </div>
          )}
        </>
      ) : (
        <>
          <div className="asset-folders">
            <span className={`asset-folder${gFolder === "all" ? " active" : ""}`} onClick={() => setGFolder("all")}>
              全部
            </span>
            <span
              className={`asset-folder${gFolder === "none" ? " active" : ""}${gDragging ? " droppable" : ""}`}
              onClick={() => setGFolder("none")}
              onDragOver={(e) => e.preventDefault()}
              onDrop={(e) => {
                e.preventDefault();
                const id = e.dataTransfer.getData("text/global-asset-id");
                if (id) moveGlobalFolder(id, undefined);
                setGDragging(null);
              }}
            >
              未分类
            </span>
            {gFolders.map((f) => (
              <span
                key={f.id}
                className={`asset-folder${gFolder === f.id ? " active" : ""}${gDragging ? " droppable" : ""}`}
                onClick={() => setGFolder(f.id)}
                onDragOver={(e) => e.preventDefault()}
                onDrop={(e) => {
                  e.preventDefault();
                  const id = e.dataTransfer.getData("text/global-asset-id");
                  if (id) moveGlobalFolder(id, f.id);
                  setGDragging(null);
                }}
                onDoubleClick={() => editGlobalFolder(f)}
                title="把素材拖到这里归类；双击可重命名/删除"
              >
                {f.name}
              </span>
            ))}
            <span className="asset-folder add" onClick={newGlobalFolder} title="新建通用素材夹">
              ＋新建
            </span>
          </div>

          <div className="empty-tip" style={{ padding: "0 0 8px", textAlign: "left" }}>
            点击素材「复制一份」到本作品（复制，不是引用）；拖到上方素材夹可分类
          </div>

          <div style={{ display: "flex", gap: 6, marginBottom: 10, flexWrap: "wrap" }}>
            <Upload
              showUploadList={false}
              accept="image/*,audio/*"
              beforeUpload={async (file) => {
                await uploadGlobalAsset(file as File, currentGFolder?.id);
                await reloadGlobal();
                message.success(currentGFolder ? `已上传到「${currentGFolder.name}」` : "已加入通用素材");
                return false;
              }}
            >
              <Button icon={<UploadOutlined />}>
                {currentGFolder ? `上传到「${currentGFolder.name}」` : "上传"}
              </Button>
            </Upload>
            {aiSupported ? (
              <>
                <Button icon={<ThunderboltOutlined />} type="primary" onClick={() => openAiGenerate()}>
                  AI 生图
                </Button>
                <Button
                  icon={<SettingOutlined />}
                  title="AI 生图设置"
                  onClick={() => setAiSettingsOpen(true)}
                />
              </>
            ) : null}
          </div>

          {globalList.length === 0 ? (
            <div className="empty-tip">
              通用素材还是空的
              <br />
              去首页「通用素材」上传
            </div>
          ) : visibleGlobals.length === 0 ? (
            <div className="empty-tip">
              {gFolder !== "all" && gFolder !== "none" ? "这个素材夹还是空的" : "没有素材"}
            </div>
          ) : (
            <div className="asset-grid">
              {visibleGlobals.map((g) => (
                <div
                  key={g.id}
                  className="asset-cell"
                  draggable
                  onDragStart={(e) => {
                    e.dataTransfer.setData("text/global-asset-id", g.id);
                    setGDragging(g.id);
                  }}
                  onDragEnd={() => setGDragging(null)}
                  title={`${g.name} · 点击复制到本作品（拖到上方素材夹可归类）`}
                  onClick={() => copyToWork(g)}
                >
                  {g.kind === "audio" ? (
                    <div className="asset-audio-icon">♪</div>
                  ) : (
                    <img src={gurls[g.id] || ""} alt={g.name} draggable={false} />
                  )}
                  <span className="asset-copy-badge">
                    <CopyOutlined />
                  </span>
                </div>
              ))}
            </div>
          )}
        </>
      )}

      {aiSupported ? (
        <>
          <AiGenerateModal
            open={aiGenOpen}
            onClose={() => setAiGenOpen(false)}
            imageAssets={globalImages}
            imageUrls={gurls}
            imageFolders={gFolders}
            defaultFolderId={currentGFolder?.id}
            initialRefAssetId={aiRefAssetId}
            onSaved={() => {
              void reloadGlobal();
            }}
            onInsert={handleInsertAiImage}
            insertLabel="保存并插入当前页"
            onOpenSettings={() => {
              setAiGenOpen(false);
              setAiSettingsOpen(true);
            }}
          />
          <AiSettingsModal
            open={aiSettingsOpen}
            onClose={() => setAiSettingsOpen(false)}
          />
        </>
      ) : null}
    </div>
  );
}
