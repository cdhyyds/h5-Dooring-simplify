import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Input, Tag, Upload } from "antd";
import { CopyOutlined, UploadOutlined } from "@ant-design/icons";
import type { AssetFolder, GlobalAsset } from "../types";
import { nextZIndex, useEditor } from "../store";
import { builtinUrl } from "../assets";
import { getAsset, listAssets, type StoredAsset } from "../db";
import { createImageLayer } from "../factory";
import { addLayer, updateWorkSettings } from "../actions";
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
  const urlsRef = useRef<string[]>([]);

  const reloadMine = async () => setMine(await listAssets());
  // 只有在素材清单变化（上传/删除/切换作品）时才重读文件，拖拽编辑不会触发
  const assetSig = `${work.id}|${(work.assets || []).map((a) => a.id).join(",")}`;
  useEffect(() => {
    reloadMine();
  }, [assetSig]);

  // 通用素材：清单 + 分类夹 + 缩略图 URL（离开时回收）
  const reloadGlobal = async () => {
    await ensureGlobalAssets();
    const [list, fs] = await Promise.all([getGlobalAssets(), getGlobalFolders()]);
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
    const size = await new Promise<{ w: number; h: number }>((resolve) => {
      const img = new Image();
      img.onload = () => resolve({ w: img.naturalWidth, h: img.naturalHeight });
      img.onerror = () => resolve({ w: 200, h: 200 });
      img.src = url;
    });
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
  const currentGFolder = gFolder !== "all" && gFolder !== "none" ? gFolders.find((f) => f.id === gFolder) : null;

  const newGlobalFolder = () => {
    let name = "";
    modal.confirm({
      title: "新建通用素材夹",
      icon: null,
      content: <Input placeholder="例如：插画 / 图标 / 背景" onChange={(e) => (name = e.target.value)} />,
      okText: "创建",
      cancelText: "取消",
      onOk: async () => {
        const id = await createGlobalFolder(name);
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
    await moveGlobalAssetToFolder(assetId, folderId);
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
            <Button block icon={<UploadOutlined />} style={{ marginBottom: 10 }}>
              上传到本作品
            </Button>
          </Upload>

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
            <Button block icon={<UploadOutlined />} style={{ marginBottom: 10 }}>
              {currentGFolder ? `上传到「${currentGFolder.name}」` : "上传到通用素材"}
            </Button>
          </Upload>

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
    </div>
  );
}
