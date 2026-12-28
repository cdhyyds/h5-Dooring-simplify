import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { App, Button, Dropdown, Spin, Tooltip } from "antd";
import {
  ArrowLeftOutlined,
  DownloadOutlined,
  EyeOutlined,
  FileImageOutlined,
  FontSizeOutlined,
  FolderOpenOutlined,
  LayoutOutlined,
  CloudUploadOutlined,
  PictureOutlined,
  PlusSquareOutlined,
  RedoOutlined,
  SaveOutlined,
  UndoOutlined,
} from "@ant-design/icons";
import { findLayerRef, normalizeWorkZ, useEditor, type LeftTab } from "../store";
import { normalizeWorkFonts } from "../data/fonts";
import { getWork, putWork } from "../db";
import { ensureWorkMigrated } from "../assets-global";
import { navigate } from "../App";
import { useLocalAssetUrls } from "../studio/useLocalAssets";
import Canvas from "../studio/Canvas";
import Inspector from "../studio/Inspector";
import LongImageModal from "../studio/LongImageModal";
import { AddPanel, AssetsPanel, FontsPanel, PagesPanel } from "../studio/LeftPanels";
import { animCssFor } from "../data/animations";
import type { Layer, Work } from "../types";
import { exportSingleHtml, exportWorkJson, exportWorkZip } from "../render/exportZip";
import { getDesktop } from "../desktop";
import { deleteSelected, duplicateSelected, groupSelected, ungroupSelected } from "../actions";
import { resetView, zoomView } from "../studio/viewEvents";

const RAIL: { key: LeftTab; label: string; icon: React.ReactNode }[] = [
  { key: "pages", label: "页面", icon: <LayoutOutlined /> },
  { key: "add", label: "添加", icon: <PlusSquareOutlined /> },
  { key: "assets", label: "素材", icon: <PictureOutlined /> },
  { key: "fonts", label: "字体", icon: <FontSizeOutlined /> },
];

const PANEL_TITLE: Record<LeftTab, string> = {
  pages: "页面",
  add: "添加元素",
  assets: "素材",
  fonts: "字体",
};

export default function Studio({ id, page }: { id: string; page?: number }) {
  const { message } = App.useApp();
  const work = useEditor((s) => s.work);
  const loading = useEditor((s) => s.loading);
  const loadWork = useEditor((s) => s.loadWork);
  const leftTab = useEditor((s) => s.leftTab);
  const setLeftTab = useEditor((s) => s.setLeftTab);
  const leftOpen = useEditor((s) => s.leftOpen);
  const setLeftOpen = useEditor((s) => s.setLeftOpen);
  const saving = useEditor((s) => s.saving);
  const zoom = useEditor((s) => s.zoom);
  const fitScale = useEditor((s) => s.fitScale);
  const showGuides = useEditor((s) => s.showGuides);
  const toggleGuides = useEditor((s) => s.toggleGuides);
  const rename = useEditor((s) => s.rename);
  const past = useEditor((s) => s.past.length);
  const pageIndex = useEditor((s) => s.pageIndex);
  const future = useEditor((s) => s.future.length);
  const [nameDraft, setNameDraft] = useState("");
  const [longOpen, setLongOpen] = useState(false);
  const nameRef = useRef<HTMLInputElement>(null);

  const localUrls = useLocalAssetUrls(work);

  useEffect(() => {
    let alive = true;
    (async () => {
      const stored = await getWork<Work>(id);
      if (!alive) return;
      if (!stored) {
        message.error("作品不存在");
        navigate("/");
        return;
      }
      // 旧数据的 builtin 素材引用：先复制成本作品素材（只做一次）
      const w = await ensureWorkMigrated(stored);
      // 历史数据如果有重复层级（解组老 bug），按树的显示顺序修正一次
      let dirty = normalizeWorkZ(w);
      // 旧作品用的复刻字体（mk1~mk3）已移除，统一改成默认的完整字体
      if (normalizeWorkFonts(w)) dirty = true;
      if (dirty) await putWork(w);
      if (!alive) return;
      loadWork(w);
      setNameDraft(w.name);
      // 从「素材管理 → 去处理」跳过来时，直接定位到用到该素材的那一页
      if (page !== undefined) {
        useEditor.getState().setPage(Math.max(0, Math.min(page, w.pages.length - 1)));
      }
      // 窄屏（平板/小笔记本）默认收起左面板，给画布让出空间
      if (window.innerWidth < 1100) setLeftOpen(false);
    })();
    return () => {
      alive = false;
      // 离开编辑器：清空当前作品与历史，避免下一次打开时闪一下旧内容
      useEditor.getState().closeWork();
    };
  }, [id, page]);

  // 键盘快捷键
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const typing =
        t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if (typing) return;
      const s = useEditor.getState();
      const cmd = e.ctrlKey || e.metaKey;

      if (cmd && e.key.toLowerCase() === "z") {
        e.preventDefault();
        e.shiftKey ? s.redo() : s.undo();
        return;
      }
      if (cmd && e.key.toLowerCase() === "y") {
        e.preventDefault();
        s.redo();
        return;
      }
      if (cmd && e.key.toLowerCase() === "d") {
        e.preventDefault();
        duplicateSelected();
        return;
      }
      if (cmd && e.key.toLowerCase() === "g") {
        e.preventDefault();
        e.shiftKey ? ungroupSelected() : groupSelected();
        return;
      }
      if (e.key === "Delete" || e.key === "Backspace") {
        if (s.selectedIds.length) {
          e.preventDefault();
          deleteSelected();
        }
        return;
      }
      if (e.key === "Escape") {
        // 正在打开弹窗/颜色选择器/下拉菜单时，优先让弹层处理 Esc，不穿透取消选中图层
        if (document.querySelector(".ant-popover:not(.ant-popover-hidden), .ant-modal-wrap:not([style*='display: none']), .ant-select-dropdown:not(.ant-select-dropdown-hidden)")) {
          return;
        }
        if (s.editingId) {
          s.setEditing(null);
          return;
        }
        // 组合内元素 → 先退回父级组合
        const page = s.work?.pages[s.pageIndex];
        const id = s.selectedIds[0];
        if (page && id) {
          const ref = findLayerRef(page, id);
          if (ref?.parent) {
            s.select([ref.parent.id]);
            return;
          }
        }
        s.select([]);
        return;
      }
      if (e.key.startsWith("Arrow")) {
        if (!s.selectedIds.length) return;
        e.preventDefault();
        const step = e.shiftKey ? 10 : 1;
        const dx = e.key === "ArrowLeft" ? -step : e.key === "ArrowRight" ? step : 0;
        const dy = e.key === "ArrowUp" ? -step : e.key === "ArrowDown" ? step : 0;
        s.commit((w) => {
          const page = w.pages[s.pageIndex];
          page.layers.forEach((l) => {
            if (s.selectedIds.includes(l.id) && !l.locked) {
              l.x += dx;
              l.y += dy;
            }
          });
        });
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const playPageAnimation = useCallback(() => {
    const s = useEditor.getState();
    const w = s.work;
    if (!w) return;
    const page = w.pages[s.pageIndex];
    const rules: string[] = [];
    const walk = (layers: Layer[]) =>
      layers.forEach((l) => {
        if (l.animation && l.animation.type !== "none") rules.push(animCssFor(l.id, l.animation));
        if (l.children) walk(l.children);
      });
    walk(page.layers);

    let styleEl = document.getElementById("mk-anim-style") as HTMLStyleElement | null;
    if (!styleEl) {
      styleEl = document.createElement("style");
      styleEl.id = "mk-anim-style";
      document.head.appendChild(styleEl);
    }
    styleEl.textContent = rules.join("\n");

    const stage = document.querySelector(".st-stage");
    if (!stage) return;
    stage.querySelectorAll("[data-a]").forEach((el) => {
      const cls = "animation_enter_" + el.getAttribute("data-a");
      el.classList.remove(cls);
      void (el as HTMLElement).offsetWidth;
      el.classList.add(cls);
    });
  }, []);

  const handleExport = async (kind: "zip" | "html" | "json") => {
    if (!work) return;
    const hide = message.loading("正在生成…", 0);
    try {
      const saved =
        kind === "zip"
          ? await exportWorkZip(work)
          : kind === "html"
          ? await exportSingleHtml(work)
          : await exportWorkJson(work);
      hide();
      if (getDesktop()?.storage.saveFile) {
        if (saved) message.success(`已保存到 ${saved}`);
      } else {
        message.success(kind === "zip" ? "ZIP 已下载" : "已下载");
      }
    } catch (e: any) {
      hide();
      message.error(e?.message || "导出失败");
    }
  };

  if (loading || !work) {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Spin />
      </div>
    );
  }

  return (
    <div className="st-root">
      <div className="st-header">
        <Tooltip title="返回作品列表">
          <Button type="text" icon={<ArrowLeftOutlined />} onClick={() => navigate("/")} />
        </Tooltip>
        <div style={{ width: 1, height: 20, background: "#e6e8eb" }} />
        <input
          ref={nameRef}
          className="st-name"
          value={nameDraft}
          onChange={(e) => setNameDraft(e.target.value)}
          onBlur={(e) => {
            const v = e.target.value.trim() || work.name;
            setNameDraft(v);
            if (v !== work.name) rename(v);
          }}
          onKeyDown={(e) => {
            if (e.key !== "Enter") return;
            const v = (e.target as HTMLInputElement).value.trim() || work.name;
            setNameDraft(v);
            if (v !== work.name) rename(v);
            (e.target as HTMLInputElement).blur();
          }}
        />
        <div className="st-saved">
          {saving ? (
            <>
              <CloudUploadOutlined /> 保存中…
            </>
          ) : (
            <>
              <SaveOutlined /> 已保存
            </>
          )}
        </div>

        <div style={{ display: "flex", gap: 2, marginLeft: 6 }}>
          <Tooltip title="撤销 (Ctrl+Z)">
            <Button type="text" icon={<UndoOutlined />} disabled={!past} onClick={() => useEditor.getState().undo()} />
          </Tooltip>
          <Tooltip title="重做 (Ctrl+Shift+Z)">
            <Button type="text" icon={<RedoOutlined />} disabled={!future} onClick={() => useEditor.getState().redo()} />
          </Tooltip>
        </div>

        <div style={{ flex: 1 }} />

        <Tooltip title="播放本页入场动画">
          <Button icon={<EyeOutlined />} onClick={playPageAnimation}>
            播放本页
          </Button>
        </Tooltip>
        <Button onClick={() => navigate(`/preview/${work.id}`)}>预览</Button>
        <Dropdown
          trigger={["click"]}
          menu={{
            items: [
              { key: "zip", label: "导出 ZIP（html + assets）", icon: <DownloadOutlined /> },
              { key: "html", label: "导出单文件 HTML", icon: <DownloadOutlined /> },
              { key: "long", label: "导出长图（全部页面）…", icon: <FileImageOutlined /> },
              { key: "json", label: "导出源数据 JSON", icon: <FolderOpenOutlined /> },
            ],
            onClick: (e) => {
              if (e.key === "long") setLongOpen(true);
              else handleExport(e.key as any);
            },
          }}
        >
          <Button type="primary" icon={<DownloadOutlined />}>
            导出
          </Button>
        </Dropdown>
      </div>

      <div className="st-body">
        <div className="st-rail">
          {RAIL.map((r) => (
            <button
              key={r.key}
              className={`st-rail-btn${leftOpen && leftTab === r.key ? " active" : ""}`}
              onClick={() => {
                if (leftOpen && leftTab === r.key) setLeftOpen(false);
                else setLeftTab(r.key);
              }}
            >
              {r.icon}
              <span>{r.label}</span>
            </button>
          ))}
        </div>

        {leftOpen && (
          <div className="st-left">
            <div className="st-left-head">
              <span>{PANEL_TITLE[leftTab]}</span>
              <Button type="text" size="small" onClick={() => setLeftOpen(false)}>
                ‹
              </Button>
            </div>
            <div className="st-left-body">
              {leftTab === "pages" && <PagesPanel />}
              {leftTab === "add" && <AddPanel />}
              {leftTab === "assets" && <AssetsPanel localUrls={localUrls} />}
              {leftTab === "fonts" && <FontsPanel />}
            </div>
          </div>
        )}

        <Canvas />

        <Inspector localUrls={localUrls} />
      </div>

      <div className="st-footer">
        <span>
          第 <b>{pageIndex + 1}</b> / {work.pages.length} 页
        </span>
        <div style={{ flex: 1 }} />
        <Button size="small" type="text" title="缩小（Ctrl + -）" onClick={() => zoomView(1 / 1.25)}>
          −
        </Button>
        <Button
          size="small"
          type="text"
          title="点击复位到自适应大小（Ctrl + 0）"
          style={{ minWidth: 48, padding: "0 4px" }}
          onClick={() => resetView()}
        >
          {Math.round(zoom * fitScale * 100)}%
        </Button>
        <Button size="small" type="text" title="放大（Ctrl + +）" onClick={() => zoomView(1.25)}>
          +
        </Button>
        <Button size="small" type="text" title="恢复自适应缩放与位置" onClick={() => resetView()}>
          复位
        </Button>
        <Button size="small" type={showGuides ? "primary" : "text"} ghost={showGuides} onClick={toggleGuides}>
          参考线
        </Button>
      </div>

      <LongImageModal open={longOpen} onClose={() => setLongOpen(false)} work={work} localUrls={localUrls} />
    </div>
  );
}

