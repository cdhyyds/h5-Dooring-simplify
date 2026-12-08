import React from "react";
import { App, Button, Dropdown, Empty, Input, Modal, Spin, Tooltip } from "antd";
import {
  AppstoreOutlined,
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  EditOutlined,
  FolderOpenOutlined,
  ImportOutlined,
  MoreOutlined,
  PlusOutlined,
  ThunderboltFilled,
} from "@ant-design/icons";
import type { Work } from "../types";
import { getDesktop } from "../desktop";
import { normalizeWorkZ } from "../store";
import { normalizeWorkFonts } from "../data/fonts";
import { getAsset, getWork, listWorkIds, putWork, removeAsset, removeWork } from "../db";
import { createEmptyWork } from "../factory";
import { pageHtml } from "../render/html";
import { runtimeAssetUrl } from "../assets";
import { exportWorkJson, exportWorkZip, materializeWorkAssets, pickJsonFile, restoreWorkBundle } from "../render/exportZip";
import { ensureGlobalAssets, ensureWorkMigrated, workHasBuiltinRefs } from "../assets-global";
import { navigate } from "../App";

function fmtTime(ts: number) {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function Thumb({ work, urls }: { work: Work; urls: Record<string, string> }) {
  const scale = 0.24;
  const html = React.useMemo(
    () => pageHtml(work, work.pages[0], (r) => runtimeAssetUrl(r, urls), false),
    [work, urls]
  );
  return (
    <div
      className="wl-thumb-inner"
      style={{ width: work.canvas.width * scale, height: work.canvas.height * scale, position: "relative", overflow: "hidden" }}
    >
      <div
        style={{
          width: work.canvas.width,
          height: work.canvas.height,
          transform: `scale(${scale})`,
          transformOrigin: "top left",
          position: "relative",
        }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}

export default function WorksList() {
  const { message, modal } = App.useApp();
  const [works, setWorks] = React.useState<Work[]>([]);
  const [loading, setLoading] = React.useState(true);
  const [urls, setUrls] = React.useState<Record<string, string>>({});
  const thumbUrls = React.useRef<string[]>([]);
  const desk = React.useMemo(() => getDesktop(), []);
  const [dataOpen, setDataOpen] = React.useState(false);
  const [wsPath, setWsPath] = React.useState("");
  const [wsBusy, setWsBusy] = React.useState(false);

  const openDataDir = async () => {
    setDataOpen(true);
    if (!desk) return;
    try {
      setWsPath(await desk.storage.currentWorkspace());
    } catch (e: any) {
      message.error(e?.message || "读取数据目录失败");
    }
  };

  const changeDataDir = async () => {
    if (!desk) return;
    setWsBusy(true);
    try {
      const next = await desk.storage.chooseWorkspace();
      if (!next) return;
      message.success("已切换数据目录，正在重新加载…");
      await new Promise((r) => setTimeout(r, 600));
      window.location.reload();
    } catch (e: any) {
      message.error(e?.message || "切换失败");
    } finally {
      setWsBusy(false);
    }
  };

  const reload = React.useCallback(async () => {
    setLoading(true);
    // 通用素材库首次初始化（新仓库不带任何随包素材，这里只是把空清单落库一次）
    await ensureGlobalAssets();

    const ids = await listWorkIds();
    const list: Work[] = [];
    for (const id of ids) {
      let w = await getWork<Work>(id);
      if (!w) continue;
      // 兼容旧数据：去掉「内置作品」标记，所有作品一视同仁
      if ((w as any).builtin) {
        delete (w as any).builtin;
        await putWork(w);
      }
      // 旧数据的 builtin 素材引用：复制成本作品自己的素材（只做一次）
      if (workHasBuiltinRefs(w)) w = await ensureWorkMigrated(w);
      // 历史数据如果有重复层级（解组老 bug），按树的显示顺序修正一次
      let dirty = normalizeWorkZ(w);
      // 旧版本用的子集字体（mk1~mk3）已移除，统一改成默认的完整字体
      if (normalizeWorkFonts(w)) dirty = true;
      if (dirty) await putWork(w);
      list.push(w);
    }
    list.sort((a, b) => b.updatedAt - a.updatedAt);

    // 缩略图里的图片是本地 Blob，需要转成 objectURL
    thumbUrls.current.forEach((u) => URL.revokeObjectURL(u));
    thumbUrls.current = [];
    const nextUrls: Record<string, string> = {};
    const assetIds = new Set<string>();
    list.forEach((w) => (w.assets || []).forEach((a) => assetIds.add(a.id)));
    for (const id of assetIds) {
      const s = await getAsset(id);
      if (!s) continue;
      const u = URL.createObjectURL(s.blob);
      thumbUrls.current.push(u);
      nextUrls[id] = u;
    }
    setUrls(nextUrls);

    setWorks(list);
    setLoading(false);
  }, []);

  React.useEffect(() => {
    return () => {
      thumbUrls.current.forEach((u) => URL.revokeObjectURL(u));
      thumbUrls.current = [];
    };
  }, []);

  React.useEffect(() => {
    reload();
  }, [reload]);

  const handleNew = async () => {
    const w = createEmptyWork("未命名作品");
    await putWork(w);
    navigate(`/studio/${w.id}`);
  };

  const handleDuplicate = async (work: Work) => {
    const copy: Work = JSON.parse(JSON.stringify(work));
    copy.id = "w_" + Date.now().toString(36);
    copy.name = work.name + " 副本";
    copy.createdAt = copy.updatedAt = Date.now();
    await putWork(copy);
    message.success("已复制");
    reload();
  };

  const handleRename = (work: Work) => {
    let name = work.name;
    modal.confirm({
      title: "重命名作品",
      icon: null,
      content: (
        <Input defaultValue={work.name} onChange={(e) => (name = e.target.value)} onPressEnter={() => {}} />
      ),
      onOk: async () => {
        const next = { ...work, name: name || work.name, updatedAt: Date.now() };
        await putWork(next);
        reload();
      },
    });
  };

  /** 删除只属于某个作品的素材 Blob（被其它作品引用的保留） */
  const removeAssetsExclusive = async (assetIds: string[], exceptWorkId: string) => {
    if (!assetIds.length) return;
    const keep = new Set<string>();
    for (const id of await listWorkIds()) {
      if (id === exceptWorkId) continue;
      const o = await getWork<Work>(id);
      o?.assets?.forEach((a) => keep.add(a.id));
    }
    for (const id of assetIds) if (!keep.has(id)) await removeAsset(id);
  };

  const handleDelete = (work: Work) => {
    modal.confirm({
      title: `删除「${work.name}」？`,
      content: "删除后无法恢复，导出的 ZIP 不受影响；只属于这个作品的素材文件会一起清理。",
      okButtonProps: { danger: true },
      okText: "删除",
      onOk: async () => {
        await removeWork(work.id);
        await removeAssetsExclusive((work.assets || []).map((a) => a.id), work.id);
        message.success("已删除");
        reload();
      },
    });
  };

  const handleExport = async (work: Work) => {
    const hide = message.loading("正在打包素材…", 0);
    try {
      const saved = await exportWorkZip(work);
      hide();
      if (desk) {
        if (saved) message.success(`已保存到 ${saved}`);
      } else {
        message.success("ZIP 已生成");
      }
    } catch (e: any) {
      hide();
      message.error(e?.message || "导出失败");
    }
  };

  const handleImport = async () => {
    try {
      const raw = await pickJsonFile();
      const restored = await restoreWorkBundle(raw);
      // 把用到的内置素材复制成本作品自己的素材，接收方才能在「素材」里管理/复用
      const data = await materializeWorkAssets(restored);
      const w: Work = {
        ...data,
        id: "w_" + Date.now().toString(36),
        name: (data.name || "导入作品") + "（导入）",
        createdAt: Date.now(),
        updatedAt: Date.now(),
      };
      await putWork(w);
      message.success("导入成功，作品用到的素材已放进它的素材库");
      reload();
    } catch (e: any) {
      if (e?.message !== "未选择文件") message.error(e?.message || "导入失败");
    }
  };

  return (
    <div className="wl-page">
      <div className="wl-head">
        <div>
          <div className="wl-title">
            <ThunderboltFilled style={{ color: "#2563eb", marginRight: 8 }} />
            H5 动画工坊
          </div>
          <div className="wl-sub">
            {desk ? (
              <>作品、素材、字体保存在<strong>本地数据目录</strong>，整个目录可以直接拷到别的电脑</>
            ) : (
              <>翻页 H5 编辑器 · 作品保存在<strong>当前浏览器本地</strong>，换浏览器/设备请用「导出 JSON」再导入</>
            )}
          </div>
        </div>
        <div style={{ display: "flex", gap: 8 }}>
          {desk && (
            <Button icon={<FolderOpenOutlined />} onClick={openDataDir}>
              数据目录
            </Button>
          )}
          <Button icon={<AppstoreOutlined />} onClick={() => navigate("/assets")}>
            通用素材
          </Button>
          <Button icon={<ImportOutlined />} onClick={handleImport}>
            导入 JSON
          </Button>
          <Button type="primary" icon={<PlusOutlined />} onClick={handleNew}>
            新建作品
          </Button>
        </div>
      </div>

      {desk && (
        <Modal
          open={dataOpen}
          onCancel={() => setDataOpen(false)}
          footer={null}
          title="数据目录"
          width={640}
        >
          <div style={{ fontSize: 12, color: "#646a73", lineHeight: 1.8 }}>
            作品 JSON、图片/音频素材、导入的字体都保存在这个目录（works / assets / fonts）。
            换电脑时把整个目录拷过去，在「更换目录…」里选它即可。
          </div>
          <Input readOnly value={wsPath} style={{ marginTop: 12 }} />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 16 }}>
            <Button onClick={() => desk.storage.openWorkspace()}>打开目录</Button>
            <Button type="primary" loading={wsBusy} onClick={changeDataDir}>
              更换目录…
            </Button>
          </div>
        </Modal>
      )}

      {loading ? (
        <div style={{ padding: 80, textAlign: "center" }}>
          <Spin />
        </div>
      ) : (
        <div className="wl-grid">
          <div className="wl-card wl-new" onClick={handleNew}>
            <PlusOutlined style={{ fontSize: 26 }} />
            <div style={{ fontSize: 13 }}>新建作品</div>
          </div>

          {works.map((work) => (
            <div key={work.id} className="wl-card" onClick={() => navigate(`/studio/${work.id}`)}>
              <div className="wl-thumb">
                <Thumb work={work} urls={urls} />
              </div>
              <div className="wl-meta">
                <div className="wl-name" title={work.name}>
                  {work.name}
                </div>
                <div className="wl-info">
                  <span>
                    {work.pages.length} 页 · {fmtTime(work.updatedAt)}
                  </span>
                  <Dropdown
                    trigger={["click"]}
                    menu={{
                      items: [
                        { key: "open", label: "打开", icon: <EditOutlined /> },
                        { key: "rename", label: "重命名", icon: <EditOutlined /> },
                        { key: "dup", label: "复制", icon: <CopyOutlined /> },
                        { key: "export", label: "导出 ZIP", icon: <DownloadOutlined /> },
                        { key: "exportJson", label: "导出作品 JSON", icon: <DownloadOutlined /> },
                        { key: "delete", label: "删除", icon: <DeleteOutlined />, danger: true },
                      ],
                      onClick: (e) => {
                        e.domEvent.stopPropagation();
                        if (e.key === "open") navigate(`/studio/${work.id}`);
                        if (e.key === "rename") handleRename(work);
                        if (e.key === "dup") handleDuplicate(work);
                        if (e.key === "export") handleExport(work);
                        if (e.key === "exportJson") {
                          (async () => {
                            const saved = await exportWorkJson(work);
                            if (desk) {
                              if (saved) message.success(`已保存到 ${saved}`);
                            } else {
                              message.success("已导出 JSON（本地素材已内嵌），可在其它浏览器用「导入 JSON」打开");
                            }
                          })();
                        }
                        if (e.key === "delete") handleDelete(work);
                      },
                    }}
                  >
                    <Button
                      size="small"
                      type="text"
                      icon={<MoreOutlined />}
                      onClick={(e) => e.stopPropagation()}
                    />
                  </Dropdown>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {!loading && works.length === 0 && (
        <Empty description="还没有作品，点击「新建作品」开始" style={{ marginTop: 60 }} />
      )}
    </div>
  );
}
