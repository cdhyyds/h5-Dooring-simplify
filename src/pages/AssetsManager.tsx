import React from "react";
import { App, Button, Empty, Input, Segmented, Spin, Upload } from "antd";
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  PauseCircleFilled,
  PlayCircleFilled,
  SettingOutlined,
  SoundOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import type { AssetFolder, GlobalAsset } from "../types";
import { getAsset } from "../db";
import {
  createGlobalFolder,
  deleteGlobalAsset,
  deleteGlobalFolder,
  ensureGlobalAssets,
  folderKindOf,
  getGlobalAssets,
  getGlobalFolders,
  moveGlobalAssetToFolder,
  renameGlobalFolder,
  uploadGlobalAsset,
} from "../assets-global";
import { navigate } from "../App";
import AiSettingsModal from "../studio/AiSettingsModal";
import AiGenerateModal from "../studio/AiGenerateModal";

const fmtSize = (n?: number) => {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

export default function AssetsManager() {
  const { message, modal } = App.useApp();
  const [list, setList] = React.useState<GlobalAsset[] | null>(null);
  const [folders, setFolders] = React.useState<AssetFolder[]>([]);
  const [tab, setTab] = React.useState<"image" | "audio">("image");
  const [folder, setFolder] = React.useState<string>("all"); // all | none | folderId
  const [dragging, setDragging] = React.useState<string | null>(null);
  const [q, setQ] = React.useState("");
  const [urls, setUrls] = React.useState<Record<string, string>>({});
  const [sizes, setSizes] = React.useState<Record<string, number>>({});
  const [playing, setPlaying] = React.useState<string | null>(null);
  const [aiSettingsOpen, setAiSettingsOpen] = React.useState(false);
  const [aiGenOpen, setAiGenOpen] = React.useState(false);
  const [aiRefAssetId, setAiRefAssetId] = React.useState<string | undefined>(undefined);
  const [aiDefaultFolderId, setAiDefaultFolderId] = React.useState<string | undefined>(undefined);
  const audioRef = React.useRef<HTMLAudioElement | null>(null);
  const urlsRef = React.useRef<string[]>([]);

  const revokeUrls = () => {
    urlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    urlsRef.current = [];
  };

  const load = React.useCallback(async () => {
    setList(null);
    revokeUrls();
    await ensureGlobalAssets();
    const [l, fs] = await Promise.all([getGlobalAssets(), getGlobalFolders()]);
    const map: Record<string, string> = {};
    const sz: Record<string, number> = {};
    for (const g of l) {
      const s = await getAsset(g.id);
      if (!s) continue;
      sz[g.id] = s.blob.size;
      if (g.kind === "image") {
        const u = URL.createObjectURL(s.blob);
        urlsRef.current.push(u);
        map[g.id] = u;
      }
    }
    setFolders(fs);
    setUrls(map);
    setSizes(sz);
    setList(l);
  }, []);

  React.useEffect(() => {
    load();
    return () => {
      revokeUrls();
      audioRef.current?.pause();
    };
  }, [load]);

  const playAudio = async (g: GlobalAsset) => {
    if (playing === g.id) {
      audioRef.current?.pause();
      setPlaying(null);
      return;
    }
    const stored = await getAsset(g.id);
    if (!stored) {
      message.warning("文件缺失，无法试听");
      return;
    }
    const a = audioRef.current || (audioRef.current = new Audio());
    const url = URL.createObjectURL(stored.blob);
    urlsRef.current.push(url);
    a.src = url;
    a.onended = () => setPlaying(null);
    a.play()
      .then(() => setPlaying(g.id))
      .catch(() => message.warning("无法播放（格式不支持？）"));
  };

  const doDelete = async (g: GlobalAsset) => {
    await deleteGlobalAsset(g.id);
    if (playing === g.id) {
      audioRef.current?.pause();
      setPlaying(null);
    }
    message.success(`已删除「${g.name}」`);
    load();
  };

  const askDelete = (g: GlobalAsset) => {
    modal.confirm({
      title: `删除通用素材「${g.name}」？`,
      content: "只会从通用素材库删除；已经复制到作品里的素材不受影响。",
      okText: "删除",
      okButtonProps: { danger: true },
      onOk: () => doDelete(g),
    });
  };

  const newFolder = () => {
    let name = "";
    modal.confirm({
      title: tab === "image" ? "新建图片分类夹" : "新建音频分类夹",
      icon: null,
      content: (
        <Input
          placeholder={
            tab === "image"
              ? "例如：背景 / 插画 / 图标 / 二维码"
              : "例如：背景音乐 / 音效 / 人声配音"
          }
          onChange={(e) => (name = e.target.value)}
          onPressEnter={() => {
            // 回车由弹窗确定按钮处理
          }}
        />
      ),
      okText: "创建",
      cancelText: "取消",
      onOk: async () => {
        const id = await createGlobalFolder(name, tab);
        await load();
        setFolder(id);
        message.success("已创建素材夹");
      },
    });
  };

  const editFolder = (f: AssetFolder) => {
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
              if (folder === f.id) setFolder("all");
              inst?.destroy();
              await load();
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
        await load();
      },
    });
  };

  const moveToFolder = async (assetId: string, folderId?: string) => {
    const res = await moveGlobalAssetToFolder(assetId, folderId);
    if (!res.ok) {
      if (res.reason === "mismatch") {
        message.warning("图片和音频的分类夹不能混用");
      } else {
        message.warning("移动素材夹失败");
      }
      await load();
      return;
    }
    const fname = folderId ? folders.find((f) => f.id === folderId)?.name : "未分类";
    message.success(`已移到「${fname}」`);
    await load();
  };

  const keyword = q.trim().toLowerCase();
  const visibleFolders = folders.filter((f) => folderKindOf(f) === tab);
  const imageFolders = folders.filter((f) => folderKindOf(f) === "image");
  const imageAssets = (list || []).filter((g) => g.kind === "image");
  // 指向不存在或种类不匹配的夹子时视为未分类，防止历史误归类导致素材消失
  const folderOf = (g: GlobalAsset) => {
    if (!g.folderId) return "";
    const f = folders.find((x) => x.id === g.folderId);
    return f && folderKindOf(f) === g.kind ? f.id : "";
  };
  const inFolder = (g: GlobalAsset) =>
    folder === "all" ? true : folder === "none" ? !folderOf(g) : folderOf(g) === folder;
  const filtered = (list || []).filter(
    (g) =>
      g.kind === tab &&
      inFolder(g) &&
      (!keyword || g.name.toLowerCase().includes(keyword))
  );
  const countOf = (k: "image" | "audio") => (list || []).filter((g) => g.kind === k).length;
  const currentFolder =
    folder !== "all" && folder !== "none"
      ? visibleFolders.find((f) => f.id === folder) || null
      : null;

  const openAiGenerate = (refAssetId?: string) => {
    setAiRefAssetId(refAssetId);
    const folderId =
      tab === "image" &&
      currentFolder &&
      folderKindOf(currentFolder) === "image"
        ? currentFolder.id
        : undefined;
    setAiDefaultFolderId(folderId);
    setAiGenOpen(true);
  };

  return (
    <div className="am-page">
      <div className="am-head">
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate("/")}>
          返回作品
        </Button>
        <div className="am-head-main">
          <div className="am-title">通用素材管理</div>
          <div className="am-sub">
            所有作品都可以从这里「复制一份」使用；可以把素材拖到上方素材夹里分类。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8, flexWrap: "wrap", justifyContent: "flex-end" }}>
          <Upload
            showUploadList={false}
            accept={tab === "image" ? "image/*" : "audio/*"}
            beforeUpload={async (file) => {
              try {
                await uploadGlobalAsset(file as File, currentFolder?.id);
                message.success(currentFolder ? `已上传到「${currentFolder.name}」` : "已加入通用素材");
                load();
              } catch (e: any) {
                message.error(e?.message || "上传失败");
              }
              return false;
            }}
          >
            <Button icon={<UploadOutlined />}>
              {currentFolder ? `上传到「${currentFolder.name}」` : "上传素材"}
            </Button>
          </Upload>
          <Button type="primary" icon={<ThunderboltOutlined />} onClick={() => openAiGenerate()}>
            AI 生图
          </Button>
          <Button icon={<SettingOutlined />} onClick={() => setAiSettingsOpen(true)}>
            AI 设置
          </Button>
        </div>
      </div>

      <div className="am-toolbar" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <Segmented
          value={tab}
          onChange={(v) => {
            setTab(v as "image" | "audio");
            // 图片 / 音频分类夹彻底分离：切换 tab 时自动回到「全部」
            setFolder("all");
          }}
          options={[
            { label: `图片素材（${countOf("image")}）`, value: "image" },
            { label: `音频素材（${countOf("audio")}）`, value: "audio" },
          ]}
        />
        <Input.Search
          allowClear
          placeholder="按名称筛选"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          style={{ width: 220 }}
        />
      </div>

      <div className="asset-folders" style={{ marginTop: 10 }}>
        <span className={`asset-folder${folder === "all" ? " active" : ""}`} onClick={() => setFolder("all")}>
          全部
        </span>
        <span
          className={`asset-folder${folder === "none" ? " active" : ""}${dragging ? " droppable" : ""}`}
          onClick={() => setFolder("none")}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault();
            const id = e.dataTransfer.getData("text/global-asset-id");
            if (id) moveToFolder(id, undefined);
            setDragging(null);
          }}
        >
          未分类
        </span>
        {visibleFolders.map((f) => (
          <span
            key={f.id}
            className={`asset-folder${folder === f.id ? " active" : ""}${dragging ? " droppable" : ""}`}
            onClick={() => setFolder(f.id)}
            onDragOver={(e) => e.preventDefault()}
            onDrop={(e) => {
              e.preventDefault();
              const id = e.dataTransfer.getData("text/global-asset-id");
              if (id) moveToFolder(id, f.id);
              setDragging(null);
            }}
            onDoubleClick={() => editFolder(f)}
            title="把素材拖到这里归类；双击可重命名/删除"
          >
            {f.name}
          </span>
        ))}
        <span className="asset-folder add" onClick={newFolder} title="新建素材夹">
          ＋新建
        </span>
      </div>

      {list === null ? (
        <div style={{ padding: 80, textAlign: "center" }}>
          <Spin />
        </div>
      ) : filtered.length === 0 ? (
        <Empty
          description={
            keyword
              ? "没有匹配的素材"
              : folder !== "all" && folder !== "none"
              ? "这个素材夹还是空的，把素材拖进来即可"
              : tab === "image"
              ? "还没有图片，点右上角上传素材"
              : "还没有音频素材"
          }
          style={{ marginTop: 60 }}
        />
      ) : tab === "image" ? (
        <div className="am-grid">
          {filtered.map((g) => (
            <div
              key={g.id}
              className="am-card"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData("text/global-asset-id", g.id);
                setDragging(g.id);
              }}
              onDragEnd={() => setDragging(null)}
              title="拖到上方素材夹可归类"
            >
              <div className="am-thumb">
                {urls[g.id] ? <img src={urls[g.id]} alt={g.name} draggable={false} /> : <div className="am-thumb-missing">文件缺失</div>}
                <button
                  className="am-ai-ref"
                  title="以此图作为参考图 AI 生图"
                  onClick={(e) => {
                    e.stopPropagation();
                    openAiGenerate(g.id);
                  }}
                >
                  <ThunderboltOutlined />
                </button>
                <button className="am-del" title="删除素材" onClick={() => askDelete(g)}>
                  <DeleteOutlined />
                </button>
              </div>
              <div className="am-meta">
                <div className="am-name" title={g.name}>
                  {g.name}
                </div>
                <div className="am-row-sub">
                  {fmtSize(sizes[g.id])}
                  {g.mime ? ` · ${g.mime}` : ""}
                </div>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="am-list">
          {filtered.map((g) => (
            <div
              key={g.id}
              className="am-row"
              draggable
              onDragStart={(e) => {
                e.dataTransfer.setData("text/global-asset-id", g.id);
                setDragging(g.id);
              }}
              onDragEnd={() => setDragging(null)}
              title="拖到上方素材夹可归类"
            >
              <div className="am-audio-icon">
                <SoundOutlined />
              </div>
              <div className="am-row-main">
                <div className="am-row-name" title={g.name}>
                  {g.name}
                </div>
                <div className="am-row-sub">
                  {fmtSize(sizes[g.id])}
                  {g.mime ? ` · ${g.mime}` : ""}
                </div>
              </div>
              <Button size="small" onClick={() => playAudio(g)}>
                {playing === g.id ? <PauseCircleFilled /> : <PlayCircleFilled />}
                {playing === g.id ? "暂停" : "试听"}
              </Button>
              <Button size="small" danger icon={<DeleteOutlined />} onClick={() => askDelete(g)}>
                删除
              </Button>
            </div>
          ))}
        </div>
      )}

      <div className="am-foot-tip">
        通用素材只存一份；复制到作品后就是作品自己的副本，删这里的原图不会影响作品。
      </div>

      <AiSettingsModal
        open={aiSettingsOpen}
        onClose={() => setAiSettingsOpen(false)}
      />
      <AiGenerateModal
        open={aiGenOpen}
        onClose={() => setAiGenOpen(false)}
        imageAssets={imageAssets}
        imageUrls={urls}
        imageFolders={imageFolders}
        defaultFolderId={aiDefaultFolderId}
        initialRefAssetId={aiRefAssetId}
        onSaved={() => load()}
        onOpenSettings={() => {
          setAiGenOpen(false);
          setAiSettingsOpen(true);
        }}
      />
    </div>
  );
}
