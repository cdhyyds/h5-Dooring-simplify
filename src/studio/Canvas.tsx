import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Tooltip } from "antd";
import {
  ArrowDownOutlined,
  ArrowUpOutlined,
  CopyOutlined,
  DeleteOutlined,
  GroupOutlined,
  LockOutlined,
  UngroupOutlined,
  UnlockOutlined,
} from "@ant-design/icons";
import type { Layer } from "../types";
import { findLayerRef, layerAbs, useEditor } from "../store";
import { runtimeAssetUrl } from "../assets";
import { pageHtml, textStyleDecl } from "../render/html";
import {
  deleteSelected,
  duplicateSelected,
  groupSelected,
  reorder,
  toggleLayerFlag,
  ungroupSelected,
  updateText,
} from "../actions";
import { useLocalAssetUrls } from "./useLocalAssets";
import { normalizeHtml } from "../text-content";
import { sanitizeTextHtml } from "../sanitize";
import { applyTextHtml, fitTextHeight, scaleLayerToBox } from "../actions";

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
type Handle = (typeof HANDLES)[number];

interface DragState {
  mode: "move" | "resize";
  handle?: Handle;
  startX: number;
  startY: number;
  ratio: number;
  items: { id: string; x: number; y: number; width: number; height: number }[];
}

const round = (n: number) => Math.round(n * 10) / 10;

export default function Canvas() {
  const work = useEditor((s) => s.work);
  const pageIndex = useEditor((s) => s.pageIndex);
  const selectedIds = useEditor((s) => s.selectedIds);
  const zoom = useEditor((s) => s.zoom);
  const showGuides = useEditor((s) => s.showGuides);
  const editingId = useEditor((s) => s.editingId);
  const setEditing = useEditor((s) => s.setEditing);
  const select = useEditor((s) => s.select);

  const localUrls = useLocalAssetUrls(work);
  const wrapRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<HTMLDivElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const [fit, setFit] = useState(0.6);
  const [editingHtml, setEditingHtml] = useState("");
  /** 拖拽时的吸附参考线（画布坐标） */
  const [snap, setSnap] = useState<{ v: number[]; h: number[] }>({ v: [], h: [] });

  const W = work?.canvas.width || 375;
  const H = work?.canvas.height || 738;
  const page = work?.pages[pageIndex] || null;
  const scale = Math.max(0.05, fit * zoom);

  // 自适应缩放
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const compute = () => {
      const w = el.clientWidth - 56;
      const h = el.clientHeight - 56;
      setFit(Math.min(w / W, h / H, 1.4));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H]);

  const html = useMemo(
    () => (work && page ? pageHtml(work, page, (r) => runtimeAssetUrl(r, localUrls), true) : ""),
    [work, page, localUrls]
  );

  // 选中的图层（支持组合内的子元素），带绝对坐标
  const selected = useMemo(() => {
    if (!page) return [] as { id: string; layer: Layer; abs: { x: number; y: number }; nested: boolean }[];
    const out: { id: string; layer: Layer; abs: { x: number; y: number }; nested: boolean }[] = [];
    for (const id of selectedIds) {
      const ref = findLayerRef(page, id);
      const abs = layerAbs(page, id);
      if (ref && abs) out.push({ id, layer: ref.layer, abs, nested: !!ref.parent });
    }
    return out;
  }, [page, selectedIds]);

  const single = selected.length === 1 ? selected[0] : null;
  const editingRef = page && editingId ? findLayerRef(page, editingId) : null;
  const editingLayer = editingRef?.layer || null;
  const editingAbs = page && editingId ? layerAbs(page, editingId) : null;

  useEffect(() => {
    // 旧数据里可能残留带事件的 HTML，进 contenteditable 前再清洗一次
    if (editingLayer?.text) setEditingHtml(sanitizeTextHtml(editingLayer.text.html || ""));
  }, [editingId]);

  // 输入即写回工作数据（走 applyTx，不产生历史；一次编辑只记一条）
  const onInlineInput = (e: React.FormEvent<HTMLDivElement>) => {
    const id = editingId;
    if (!id) return;
    const htmlText = normalizeHtml((e.currentTarget as HTMLElement).innerHTML);
    applyTextHtml(id, htmlText);
  };

  // 进入文字编辑：隐藏底下那层，避免重影；并把光标放到末尾
  useEffect(() => {
    const stage = stageRef.current;
    if (!stage) return;
    stage.querySelectorAll<HTMLElement>("[data-id]").forEach((el) => (el.style.visibility = ""));
    if (!editingId) return;
    const underlying = stage.querySelector<HTMLElement>(`[data-id="${editingId}"]`);
    if (underlying) underlying.style.visibility = "hidden";
    const ed = document.getElementById("mk-inline-editor");
    if (ed) {
      ed.focus();
      const range = document.createRange();
      range.selectNodeContents(ed);
      range.collapse(false);
      const sel = window.getSelection();
      sel?.removeAllRanges();
      sel?.addRange(range);
    }
    // 只在切换编辑对象时聚焦，避免每次输入重置光标
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editingId]);

  const toCanvas = useCallback(
    (clientX: number, clientY: number) => {
      const rect = holderRef.current?.getBoundingClientRect();
      if (!rect) return { x: 0, y: 0 };
      return { x: (clientX - rect.left) / scale, y: (clientY - rect.top) / scale };
    },
    [scale]
  );

  /**
   * 拖拽用 window 监听，而不是 setPointerCapture：
   * 指针捕获会把后续事件（包括 dblclick）的 target 改成画布容器，
   * 导致"双击文字进入编辑"失效。
   */
  const attachDragListeners = () => {
    const move = (ev: PointerEvent) => {
      const drag = dragRef.current;
      if (!drag || !page) return;
      const rect = holderRef.current?.getBoundingClientRect();
      if (!rect) return;
      const pt = { x: (ev.clientX - rect.left) / scale, y: (ev.clientY - rect.top) / scale };
      const dx = pt.x - drag.startX;
      const dy = pt.y - drag.startY;

      if (drag.mode === "move") {
        // 单选时做吸附：其他元素的左/中/右、上/中/下 + 画布中轴
        const single = drag.items.length === 1 ? drag.items[0] : null;
        let adjX = 0;
        let adjY = 0;
        const vLines: number[] = [];
        const hLines: number[] = [];

        if (single && !ev.shiftKey) {
          const l = page.layers.find((x) => x.id === single.id);
          const isTopLevel = !!l;
          if (l) {
            let nx = single.x + dx;
            let ny = single.y + dy;
            const ownX = [nx, nx + l.width / 2, nx + l.width];
            const ownY = [ny, ny + l.height / 2, ny + l.height];
            const targets: { x: number[]; y: number[] } = { x: [], y: [] };
            for (const other of page.layers) {
              if (other.id === single.id || other.visible === false) continue;
              targets.x.push(other.x, other.x + other.width / 2, other.x + other.width);
              targets.y.push(other.y, other.y + other.height / 2, other.y + other.height);
            }
            // 只有顶层元素吸附到画布
            if (isTopLevel) {
              targets.x.push(0, W / 2, W);
              targets.y.push(0, H / 2, H);
            }
            const TH = 4;
            let best = TH + 1;
            for (const t of targets.x) {
              for (const o of ownX) {
                const d = Math.abs(t - o);
                if (d < best) {
                  best = d;
                  adjX = t - o;
                  vLines.length = 0;
                  vLines.push(t);
                }
              }
            }
            best = TH + 1;
            for (const t of targets.y) {
              for (const o of ownY) {
                const d = Math.abs(t - o);
                if (d < best) {
                  best = d;
                  adjY = t - o;
                  hLines.length = 0;
                  hLines.push(t);
                }
              }
            }
          }
        }
        setSnap({ v: vLines, h: hLines });

        useEditor.getState().applyTx((w) => {
          const p = w.pages[pageIndex];
          for (const it of drag.items) {
            const ref = findLayerRef(p, it.id);
            if (!ref) continue;
            let nx = round(it.x + dx + adjX);
            let ny = round(it.y + dy + adjY);
            if (ev.shiftKey) {
              if (Math.abs(dx) > Math.abs(dy)) ny = round(it.y);
              else nx = round(it.x);
            }
            ref.layer.x = nx;
            ref.layer.y = ny;
          }
        });
        return;
      }

      const it = drag.items[0];
      let x = it.x;
      let y = it.y;
      let w = it.width;
      let h = it.height;
      const hd = drag.handle!;
      if (hd.includes("e")) w = Math.max(4, it.width + dx);
      if (hd.includes("s")) h = Math.max(4, it.height + dy);
      if (hd.includes("w")) {
        w = Math.max(4, it.width - dx);
        x = it.x + (it.width - w);
      }
      if (hd.includes("n")) {
        h = Math.max(4, it.height - dy);
        y = it.y + (it.height - h);
      }
      if (ev.shiftKey && hd.length === 2) {
        h = Math.round(w / drag.ratio);
        if (hd.includes("n")) y = it.y + (it.height - h);
      }
      useEditor.getState().applyTx((draft) => {
        const ref = findLayerRef(draft.pages[pageIndex], it.id);
        if (!ref) return;
        const l = ref.layer;
        l.x = round(x);
        l.y = round(y);
        // 图片/组合要把内容一起缩放，否则只有框在变
        scaleLayerToBox(l, w, h);
      });
    };

    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      setSnap({ v: [], h: [] });
      if (dragRef.current) {
        dragRef.current = null;
        useEditor.getState().endTx();
      }
    };

    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!page) return;
    if (e.button !== 0) return;
    // 先提交文字编辑，避免点击导致编辑器卸载、blur 来不及
    if (useEditor.getState().editingId) commitEditing();
    // 清掉浏览器的文字选区（shift 多选时容易带上）
    window.getSelection()?.removeAllRanges();
    const target = e.target as HTMLElement;
    const handleEl = target.closest("[data-handle]") as HTMLElement | null;
    const pt = toCanvas(e.clientX, e.clientY);

    if (handleEl && single) {
      useEditor.getState().beginTx();
      dragRef.current = {
        mode: "resize",
        handle: handleEl.dataset.handle as Handle,
        startX: pt.x,
        startY: pt.y,
        ratio: single.layer.width / Math.max(1, single.layer.height),
        items: [
          { id: single.id, x: single.layer.x, y: single.layer.y, width: single.layer.width, height: single.layer.height },
        ],
      };
      attachDragListeners();
      return;
    }

    const hitEl = target.closest("[data-id]") as HTMLElement | null;
    if (!hitEl) {
      select([]);
      return;
    }

    // 最外层（组合）与最深层（组合里的元素）
    let outerEl: HTMLElement | null = hitEl;
    let up = hitEl.parentElement?.closest("[data-id]") as HTMLElement | null;
    while (up) {
      outerEl = up;
      up = up.parentElement?.closest("[data-id]") as HTMLElement | null;
    }
    const outerId = outerEl!.dataset.id!;
    const deepId = hitEl.dataset.id!;

    let ids: string[];
    if (e.shiftKey) {
      useEditor.getState().toggleSelect(outerId);
      ids = useEditor.getState().selectedIds;
    } else if (selectedIds.includes(deepId) || selectedIds.includes(outerId)) {
      // 已经选过（包括已进入组合）：保持当前选择，直接拖
      ids = selectedIds;
    } else {
      select([outerId]);
      ids = [outerId];
    }
    if (editingId && editingId !== deepId) setEditing(null);

    const items: DragState["items"] = [];
    for (const id of ids) {
      const ref = findLayerRef(page, id);
      if (!ref || ref.layer.locked) continue;
      items.push({ id, x: ref.layer.x, y: ref.layer.y, width: ref.layer.width, height: ref.layer.height });
    }
    if (!items.length) return;

    useEditor.getState().beginTx();
    dragRef.current = { mode: "move", startX: pt.x, startY: pt.y, ratio: 1, items };
    attachDragListeners();
  };

  const onDoubleClick = (e: React.MouseEvent) => {
    if (!page) return;
    const hitEl = (e.target as HTMLElement).closest("[data-id]") as HTMLElement | null;
    if (!hitEl) return;
    const deepId = hitEl.dataset.id!;
    const ref = findLayerRef(page, deepId);
    if (!ref) return;

    // 读最新选中状态（双击里的 pointerdown 刚改过 state，闭包里的可能还没刷新）
    const ids = useEditor.getState().selectedIds;
    const inGroup = !!ref.parent;

    if (ref.layer.type === "text") {
      // 顶层文字双击直接改内容；组合内文字先进入组合，再双击才编辑
      if (ids.includes(deepId) || !inGroup) {
        select([deepId]);
        setEditing(deepId);
        return;
      }
    }
    select([deepId]);
  };

  const commitEditing = () => {
    const id = useEditor.getState().editingId;
    const ed = document.getElementById("mk-inline-editor");
    if (!id) return;
    if (ed) {
      const next = normalizeHtml(ed.innerHTML);
      const ref = page ? findLayerRef(page, id) : null;
      if (ref?.layer.text && next !== ref.layer.text.html) {
        applyTextHtml(id, next);
      }
    }
    setEditing(null);
  };

  const nested = !!single?.nested;

  return (
    <div className="st-canvas-wrap">
      <div className="st-canvas-scroll" ref={wrapRef}>
        <div
          className="st-stage-holder"
          ref={holderRef}
          style={{ width: W * scale, height: H * scale }}
          onPointerDown={onPointerDown}
          onDoubleClick={onDoubleClick}
        >
          <div
            className="st-stage"
            ref={stageRef}
            style={{ width: W, height: H, transform: `scale(${scale})`, transformOrigin: "top left" }}
          >
            <div dangerouslySetInnerHTML={{ __html: html }} />

            {editingLayer?.type === "text" && editingLayer.text && editingAbs && (
              <div
                id="mk-inline-editor"
                className="mk-text"
                contentEditable
                suppressContentEditableWarning
                autoFocus
                onBlur={commitEditing}
                onInput={onInlineInput}
                onKeyDown={(e) => {
                  if (e.key === "Escape") {
                    e.preventDefault();
                    (e.target as HTMLElement).blur();
                  }
                }}
                style={{
                  position: "absolute",
                  left: editingAbs.x,
                  top: editingAbs.y,
                  width: editingLayer.width,
                  height: editingLayer.height,
                  zIndex: 99999,
                  outline: "1px solid #2563eb",
                  background: "rgba(255,255,255,0.6)",
                  ...cssToObj(textStyleDecl(editingLayer.text)),
                }}
                dangerouslySetInnerHTML={{ __html: editingHtml }}
              />
            )}
          </div>

          {/* 选中框 */}
          {selected.map((s) => (
            <div
              key={s.id}
              className={`st-sel${selected.length > 1 ? " multi" : ""}${s.nested ? " nested" : ""}`}
              style={{
                left: s.abs.x * scale,
                top: s.abs.y * scale,
                width: s.layer.width * scale,
                height: s.layer.height * scale,
              }}
            />
          ))}

          {/* 缩放手柄 */}
          {single && !single.layer.locked && (
            <>
              {HANDLES.map((hd) => {
                const pos: React.CSSProperties = {};
                const cx = single.abs.x * scale;
                const cy = single.abs.y * scale;
                const cw = single.layer.width * scale;
                const ch = single.layer.height * scale;
                if (hd.includes("n")) pos.top = cy - 5;
                if (hd.includes("s")) pos.top = cy + ch - 5;
                if (hd.includes("w")) pos.left = cx - 5;
                if (hd.includes("e")) pos.left = cx + cw - 5;
                if (hd === "n" || hd === "s") pos.left = cx + cw / 2 - 5;
                if (hd === "w" || hd === "e") pos.top = cy + ch / 2 - 5;
                return <div key={hd} className="st-handle" data-handle={hd} style={{ ...pos, cursor: `${hd}-resize` }} />;
              })}
            </>
          )}

          {/* 浮动工具条：单选 */}
          {single && (
            <div
              className="st-floatbar"
              style={{ left: single.abs.x * scale + (single.layer.width * scale) / 2, top: single.abs.y * scale - 8 }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Tooltip title="上移一层">
                <button onClick={() => reorder(single.id, "up")}>
                  <ArrowUpOutlined />
                </button>
              </Tooltip>
              <Tooltip title="下移一层">
                <button onClick={() => reorder(single.id, "down")}>
                  <ArrowDownOutlined />
                </button>
              </Tooltip>
              <Tooltip title={single.layer.locked ? "解锁" : "锁定"}>
                <button onClick={() => toggleLayerFlag(single.id, "locked")}>
                  {single.layer.locked ? <LockOutlined /> : <UnlockOutlined />}
                </button>
              </Tooltip>
              {single.layer.type === "group" && (
                <Tooltip title="解组">
                  <button onClick={() => ungroupSelected()}>
                    <UngroupOutlined />
                  </button>
                </Tooltip>
              )}
              <Tooltip title="复制">
                <button onClick={() => duplicateSelected()}>
                  <CopyOutlined />
                </button>
              </Tooltip>
              <Tooltip title="删除">
                <button className="danger" onClick={() => deleteSelected()}>
                  <DeleteOutlined />
                </button>
              </Tooltip>
            </div>
          )}

          {/* 浮动工具条：多选 */}
          {selected.length > 1 && (
            <div
              className="st-floatbar"
              style={{
                left:
                  ((Math.min(...selected.map((s) => s.abs.x)) +
                    Math.max(...selected.map((s) => s.abs.x + s.layer.width))) /
                    2) *
                  scale,
                top: Math.min(...selected.map((s) => s.abs.y)) * scale - 8,
              }}
              onPointerDown={(e) => e.stopPropagation()}
            >
              <Tooltip title="组合（Ctrl+G）">
                <button onClick={() => groupSelected()}>
                  <GroupOutlined />
                </button>
              </Tooltip>
              <Tooltip title="复制">
                <button onClick={() => duplicateSelected()}>
                  <CopyOutlined />
                </button>
              </Tooltip>
              <Tooltip title="删除">
                <button className="danger" onClick={() => deleteSelected()}>
                  <DeleteOutlined />
                </button>
              </Tooltip>
            </div>
          )}

          {/* 空白页引导 */}
          {page && page.layers.length === 0 && (
            <div className="st-empty-hint">
              <div>这一页还是空的</div>
              <div style={{ fontSize: 12 }}>从左侧「添加」插入文字 / 图片 / 形状</div>
            </div>
          )}

          {/* 吸附参考线 */}
          {snap.v.map((x, i) => (
            <div
              key={"v" + i}
              style={{
                position: "absolute",
                left: x * scale,
                top: 0,
                bottom: 0,
                width: 1,
                background: "#f5222d",
                pointerEvents: "none",
                zIndex: 15,
              }}
            />
          ))}
          {snap.h.map((y, i) => (
            <div
              key={"h" + i}
              style={{
                position: "absolute",
                top: y * scale,
                left: 0,
                right: 0,
                height: 1,
                background: "#f5222d",
                pointerEvents: "none",
                zIndex: 15,
              }}
            />
          ))}

          {/* 内容安全区 + 居中参考线 */}
          {showGuides && (
            <>
              <div className="st-guide" style={{ top: 40 * scale }}>
                <span>安全区</span>
              </div>
              <div className="st-guide" style={{ top: (H - 40) * scale }}>
                <span>安全区</span>
              </div>
              {/* 垂直/水平居中线 */}
              <div className="st-guide-center" style={{ left: (W / 2) * scale, top: 0, bottom: 0, width: 1 }} />
              <div className="st-guide-center" style={{ top: (H / 2) * scale, left: 0, right: 0, height: 1 }} />
            </>
          )}
        </div>
      </div>

      <div
        style={{
          position: "absolute",
          right: 12,
          bottom: 12,
          fontSize: 12,
          color: "#8f959e",
          background: "rgba(255,255,255,.85)",
          padding: "2px 8px",
          borderRadius: 6,
        }}
      >
        {W} × {H} · {Math.round(scale * 100)}%{nested ? " · 组合内元素" : ""}
      </div>
    </div>
  );
}

/** "a:b;c:d" → React style 对象 */
function cssToObj(decl: string): React.CSSProperties {
  const out: Record<string, string> = {};
  decl.split(";").forEach((pair) => {
    const i = pair.indexOf(":");
    if (i < 0) return;
    const k = pair.slice(0, i).trim();
    const v = pair.slice(i + 1).trim();
    if (!k) return;
    const camel = k.replace(/-([a-z])/g, (_, c) => c.toUpperCase());
    out[camel] = v;
  });
  return out as React.CSSProperties;
}
