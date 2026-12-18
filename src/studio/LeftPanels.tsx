import { useEffect, useMemo, useState } from "react";
import { App, Button, Upload } from "antd";
import {
  CopyOutlined,
  DeleteOutlined,
  DownloadOutlined,
  PlusOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import type { Work } from "../types";
import { findLayerRef, useEditor, nextZIndex } from "../store";
import { runtimeAssetUrl } from "../assets";
import { pageHtml } from "../render/html";
import { allFonts, getFont } from "../data/fonts";
import { importFontFile, deleteImportedFont } from "../fonts-boot";
import { createPresetShape, createShapeLayer, createTextLayer, SHAPE_PRESETS } from "../factory";
import { addLayer, addPage, deletePage, duplicatePage, movePage, updateText } from "../actions";
import { useLocalAssetUrls } from "./useLocalAssets";

const THUMB_SCALE = 0.165;

function PageThumb({ work, index, urls }: { work: Work; index: number; urls: Record<string, string> }) {
  const html = useMemo(() => {
    const page = work.pages[index];
    // 缩略图用的是防抖快照，刚新增/复制页时快照可能还没跟上，index 会越界
    if (!page) return "";
    return pageHtml(work, page, (r) => runtimeAssetUrl(r, urls), false);
  }, [work, index, urls]);
  return (
    <div className="pg-thumb" style={{ height: Math.round(work.canvas.height * THUMB_SCALE) }}>
      <div
        style={{ width: work.canvas.width, height: work.canvas.height, transform: `scale(${THUMB_SCALE})`, position: "relative" }}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}


export function PagesPanel() {
  const work = useEditor((s) => s.work)!;
  const pageIndex = useEditor((s) => s.pageIndex);
  const setPage = useEditor((s) => s.setPage);
  const { modal } = App.useApp();
  const localUrls = useLocalAssetUrls(work);

  // 缩略图渲染成本高（每页都要拼 HTML），用防抖快照，避免每次输入都重算
  const [thumbWork, setThumbWork] = useState(work);
  // 页数变化（新增/复制/删除）时立刻换快照，避免缩略图引用到不存在的页
  useEffect(() => {
    setThumbWork(work);
  }, [work.pages.length, work.id]);
  useEffect(() => {
    const t = setTimeout(() => setThumbWork(work), 350);
    return () => clearTimeout(t);
  }, [work]);

  return (
    <div>
      {work.pages.map((p, i) => (
        <div key={p.id} className={`pg-item${i === pageIndex ? " active" : ""}`} onClick={() => setPage(i)}>
          <div className="pg-no">{i + 1}</div>
          <PageThumb work={i === pageIndex ? work : thumbWork} index={i} urls={localUrls} />
          <div className="pg-ops" onClick={(e) => e.stopPropagation()}>
            <Button size="small" type="text" onClick={() => movePage(i, -1)} title="上移">
              ↑
            </Button>
            <Button size="small" type="text" onClick={() => movePage(i, 1)} title="下移">
              ↓
            </Button>
            <Button size="small" type="text" onClick={() => duplicatePage(i)} title="复制页">
              <DownloadOutlined rotate={180} />
            </Button>
            <Button
              size="small"
              type="text"
              danger
              title="删除页"
              disabled={work.pages.length <= 1}
              onClick={() =>
                modal.confirm({
                  title: `删除第 ${i + 1} 页？`,
                  okButtonProps: { danger: true },
                  okText: "删除",
                  onOk: () => deletePage(i),
                })
              }
            >
              <DeleteOutlined />
            </Button>
          </div>
        </div>
      ))}
      <div style={{ marginTop: 10 }}>
        <Button block icon={<PlusOutlined />} onClick={() => addPage(pageIndex)}>
          新增页面
        </Button>
      </div>
      <Button
        block
        icon={<CopyOutlined />}
        style={{ marginTop: 6 }}
        onClick={() => duplicatePage(pageIndex)}
        title="复制当前页（元素和动画一起复制）"
      >
        复制本页
      </Button>
    </div>
  );
}

// ── 添加 ────────────────────────────────────────────────────
export function AddPanel() {
  const work = useEditor((s) => s.work)!;
  const pageIndex = useEditor((s) => s.pageIndex);
  const page = work.pages[pageIndex];

  const addText = (preset: "h1" | "h2" | "body") => {
    const layer = createTextLayer(preset, work.canvas.width, nextZIndex(page.layers));
    addLayer(layer);
    useEditor.getState().setEditing(layer.id);
  };

  return (
    <div>
      <div className="st-prop-title">文字</div>
      <div className="add-grid" style={{ marginBottom: 14 }}>
        <button className="add-btn" onClick={() => addText("h1")}>
          <b style={{ fontSize: 15 }}>H</b> 大标题
        </button>
        <button className="add-btn" onClick={() => addText("h2")}>
          <b>H</b> 小标题
        </button>
        <button className="add-btn" onClick={() => addText("body")}>
          <span style={{ fontSize: 13 }}>T</span> 正文
        </button>
      </div>

      <div className="st-prop-title">形状</div>
      <div className="add-grid">
        <button className="add-btn" onClick={() => addLayer(createShapeLayer("rect", nextZIndex(page.layers)))}>
          矩形
        </button>
        <button className="add-btn" onClick={() => addLayer(createShapeLayer("circle", nextZIndex(page.layers)))}>
          圆形
        </button>
        <button className="add-btn" onClick={() => addLayer(createShapeLayer("line", nextZIndex(page.layers)))}>
          线条
        </button>
      </div>

      <div className="st-prop-title" style={{ marginTop: 14 }}>
        图形预设
      </div>
      <div className="add-grid">
        {SHAPE_PRESETS.map((p) => (
          <button
            key={p.key}
            className="add-btn"
            onClick={() => addLayer(createPresetShape(p.key, work.canvas.width, nextZIndex(page.layers)))}
          >
            {p.label}
          </button>
        ))}
      </div>
    </div>
  );
}

// ── 素材（独立文件，见 ./AssetsPanel.tsx） ───────────────────
export { default as AssetsPanel } from "./AssetsPanel";

// ── 字体 ────────────────────────────────────────────────────
export function FontsPanel() {
  const { message, modal } = App.useApp();
  const selectedIds = useEditor((s) => s.selectedIds);
  const work = useEditor((s) => s.work)!;
  const pageIndex = useEditor((s) => s.pageIndex);
  const page = work.pages[pageIndex];
  // 支持组合内的子元素（顶层 find 找不到时用递归查找）
  const single = selectedIds[0] ? findLayerRef(page, selectedIds[0])?.layer || null : null;
  const activeKey = single?.text?.fontKey;
  const [, force] = useState(0);
  const fonts = allFonts();

  const applyFont = (key: string) => {
    if (single?.type === "text") updateText(single.id, { fontKey: key });
    else message.info("先选中一个文字元素");
  };

  return (
    <div>
      <Upload
        showUploadList={false}
        accept=".ttf,.otf,.woff,.woff2"
        beforeUpload={async (file) => {
          try {
            await importFontFile(file as File);
            force((n) => n + 1);
            message.success("字体已导入（全局可用）");
          } catch (e: any) {
            message.error(e?.message || "导入失败");
          }
          return false;
        }}
      >
        <Button block icon={<UploadOutlined />} style={{ marginBottom: 10 }}>
          导入字体（ttf / otf / woff）
        </Button>
      </Upload>

      <div className="empty-tip" style={{ padding: "0 0 10px", textAlign: "left" }}>
        字体全局统一；点击应用到选中的文字
        <br />
        内置黑体/宋体覆盖全部汉字；需要特殊字体可以自己导入
        <br />
        导出时只内联作品里用到的字（自动字体子集化），本地字体库仍是完整的
      </div>

      {fonts.map((f) => {
        const isImp = f.source === "imported";
        return (
          <div
            key={f.key}
            className={`font-item${activeKey === f.key ? " active" : ""}`}
            onClick={() => applyFont(f.key)}
          >
            <span style={{ fontFamily: getFont(f.key).source === "system" ? f.family : `'${f.family}'` }}>{f.name}</span>
            <span style={{ display: "flex", alignItems: "center", gap: 6 }}>
              <span className="font-sample" style={{ fontFamily: f.source === "system" ? f.family : `'${f.family}'` }}>
                招生指南
              </span>
              {isImp && (
                <Button
                  size="small"
                  type="text"
                  danger
                  onClick={(e) => {
                    e.stopPropagation();
                    modal.confirm({
                      title: `删除字体「${f.name}」？`,
                      content: "使用该字体的文字会回退到默认字体。",
                      okText: "删除",
                      okButtonProps: { danger: true },
                      onOk: async () => {
                        await deleteImportedFont(f.key, f.assetId);
                        force((n) => n + 1);
                        message.success("已删除字体");
                      },
                    });
                  }}
                >
                  <DeleteOutlined />
                </Button>
              )}
            </span>
          </div>
        );
      })}
    </div>
  );
}
