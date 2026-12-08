import React from "react";
import { App, Button, Empty, Input, Segmented, Spin, Upload } from "antd";
import {
  ArrowLeftOutlined,
  DeleteOutlined,
  PauseCircleFilled,
  PlayCircleFilled,
  SoundOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import type { GlobalAsset } from "../types";
import { getAsset } from "../db";
import { deleteGlobalAsset, ensureGlobalAssets, getGlobalAssets, uploadGlobalAsset } from "../assets-global";
import { navigate } from "../App";

const fmtSize = (n?: number) => {
  if (!n) return "";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

export default function AssetsManager() {
  const { message, modal } = App.useApp();
  const [list, setList] = React.useState<GlobalAsset[] | null>(null);
  const [tab, setTab] = React.useState<"image" | "audio">("image");
  const [q, setQ] = React.useState("");
  const [urls, setUrls] = React.useState<Record<string, string>>({});
  const [sizes, setSizes] = React.useState<Record<string, number>>({});
  const [playing, setPlaying] = React.useState<string | null>(null);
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
    const l = await getGlobalAssets();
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

  const keyword = q.trim().toLowerCase();
  const filtered = (list || []).filter(
    (g) => g.kind === tab && (!keyword || g.name.toLowerCase().includes(keyword))
  );
  const countOf = (k: "image" | "audio") => (list || []).filter((g) => g.kind === k).length;

  return (
    <div className="am-page">
      <div className="am-head">
        <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate("/")}>
          返回作品
        </Button>
        <div className="am-head-main">
          <div className="am-title">通用素材管理</div>
          <div className="am-sub">
            所有作品都可以从这里「复制一份」使用；作品自己的素材在各自作品的「素材」面板里管理。
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          <Upload
            showUploadList={false}
            accept="image/*,audio/*"
            beforeUpload={async (file) => {
              try {
                await uploadGlobalAsset(file as File);
                message.success("已加入通用素材");
                load();
              } catch (e: any) {
                message.error(e?.message || "上传失败");
              }
              return false;
            }}
          >
            <Button icon={<UploadOutlined />}>上传素材</Button>
          </Upload>
        </div>
      </div>

      <div className="am-toolbar" style={{ display: "flex", justifyContent: "space-between", gap: 12 }}>
        <Segmented
          value={tab}
          onChange={(v) => setTab(v as "image" | "audio")}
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

      {list === null ? (
        <div style={{ padding: 80, textAlign: "center" }}>
          <Spin />
        </div>
      ) : filtered.length === 0 ? (
        <Empty
          description={keyword ? "没有匹配的素材" : tab === "image" ? "还没有图片，点右上角上传素材" : "还没有音频素材"}
          style={{ marginTop: 60 }}
        />
      ) : tab === "image" ? (
        <div className="am-grid">
          {filtered.map((g) => (
            <div key={g.id} className="am-card">
              <div className="am-thumb">
                {urls[g.id] ? <img src={urls[g.id]} alt={g.name} /> : <div className="am-thumb-missing">文件缺失</div>}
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
            <div key={g.id} className="am-row">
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
    </div>
  );
}
