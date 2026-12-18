import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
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
import { findLayerRef, layerChain, layerAbs, useEditor } from "../store";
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
import {
  LOCATE_LAYER_EVENT,
  RESET_VIEW_EVENT,
  ZOOM_VIEW_EVENT,
} from "./viewEvents";

const HANDLES = ["nw", "n", "ne", "e", "se", "s", "sw", "w"] as const;
type Handle = (typeof HANDLES)[number];

interface DragState {
  mode: "move" | "resize" | "rotate";
  handle?: Handle;
  startX: number;
  startY: number;
  ratio: number;
  items: { id: string; x: number; y: number; width: number; height: number }[];
  rotateId?: string;
  rotateCx?: number;
  rotateCy?: number;
  startAngle?: number;
  startRotation?: number;
}

const round = (n: number) => Math.round(n * 10) / 10;

export default function Canvas() {
  const work = useEditor((s) => s.work);
  const pageIndex = useEditor((s) => s.pageIndex);
  const selectedIds = useEditor((s) => s.selectedIds);
  const zoom = useEditor((s) => s.zoom);
  const setZoom = useEditor((s) => s.setZoom);
  const setFitScale = useEditor((s) => s.setFitScale);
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
  const anchorRef = useRef<{ rx: number; ry: number; cx: number; cy: number } | null>(null);
  const spaceRef = useRef(false);

  const W = work?.canvas.width || 375;
  const H = work?.canvas.height || 738;
  const page = work?.pages[pageIndex] || null;
  const scale = Math.max(0.05, fit * zoom);
  const scaleRef = useRef(scale);
  scaleRef.current = scale;

  // 自适应缩放
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const compute = () => {
      const w = el.clientWidth - 56;
      const h = el.clientHeight - 56;
      const next = Math.min(w / W, h / H, 1.4);
      setFit(next);
      setFitScale(Math.max(0.05, next));
    };
    compute();
    const ro = new ResizeObserver(compute);
    ro.observe(el);
    return () => ro.disconnect();
  }, [W, H, setFitScale]);

  // 以鼠标位置为锚点缩放（像 PS 一样缩放后光标下的位置保持不动）
  const zoomAt = useCallback(
    (clientX: number, clientY: number, nextZoom: number) => {
      const holder = holderRef.current;
      if (!holder) return;
      const r = holder.getBoundingClientRect();
      anchorRef.current = {
        rx: r.width ? (clientX - r.left) / r.width : 0.5,
        ry: r.height ? (clientY - r.top) / r.height : 0.5,
        cx: clientX,
        cy: clientY,
      };
      setZoom(nextZoom);
    },
    [setZoom]
  );

  useLayoutEffect(() => {
    const a = anchorRef.current;
    if (!a) return;
    anchorRef.current = null;
    const wrap = wrapRef.current;
    const holder = holderRef.current;
    if (!wrap || !holder) return;
    const r = holder.getBoundingClientRect();
    const px = r.left + a.rx * r.width;
    const py = r.top + a.ry * r.height;
    wrap.scrollLeft += a.cx - px;
    wrap.scrollTop += a.cy - py;
  }, [scale]);

  const resetViewToFit = useCallback(() => {
    setZoom(1);
    // 等缩放后的布局生效，再滚回起点（自适应时容器内自动居中）
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        const wrap = wrapRef.current;
        wrap?.scrollTo({ left: 0, top: 0 });
      });
    });
  }, [setZoom]);

  // Ctrl/⌘/Alt + 滚轮缩放；Ctrl + / - / 0 键盘缩放与复位
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const onWheel = (e: WheelEvent) => {
      if (!(e.ctrlKey || e.metaKey || e.altKey)) return;
      e.preventDefault();
      if (!e.deltaY) return;
      const factor = e.deltaY < 0 ? 1.12 : 1 / 1.12;
      zoomAt(e.clientX, e.clientY, useEditor.getState().zoom * factor);
    };
    wrap.addEventListener("wheel", onWheel, { passive: false });
    return () => wrap.removeEventListener("wheel", onWheel);
  }, [zoomAt]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable)) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const wrap = wrapRef.current;
      if (!wrap) return;
      const r = wrap.getBoundingClientRect();
      const cx = r.left + r.width / 2;
      const cy = r.top + r.height / 2;
      if (e.key === "=" || e.key === "+") {
        e.preventDefault();
        zoomAt(cx, cy, useEditor.getState().zoom * 1.25);
      } else if (e.key === "-" || e.key === "_") {
        e.preventDefault();
        zoomAt(cx, cy, useEditor.getState().zoom * 0.8);
      } else if (e.key === "0") {
        e.preventDefault();
        resetViewToFit();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [zoomAt, resetViewToFit]);

  // 面板触发的缩放 / 复位 / 定位到图层
  useEffect(() => {
    const onZoom = (e: Event) => {
      const wrap = wrapRef.current;
      if (!wrap) return;
      const factor = Number((e as CustomEvent).detail) || 1;
      const r = wrap.getBoundingClientRect();
      zoomAt(r.left + r.width / 2, r.top + r.height / 2, useEditor.getState().zoom * factor);
    };
    const onReset = () => resetViewToFit();
    const onLocate = (e: Event) => {
      const id = String((e as CustomEvent).detail || "");
      const s = useEditor.getState();
      const curPage = s.work?.pages[s.pageIndex] || null;
      const ref = findLayerRef(curPage, id);
      const abs = layerAbs(curPage, id);
      const wrap = wrapRef.current;
      const holder = holderRef.current;
      if (!ref || !abs || !wrap || !holder) return;
      const hr = holder.getBoundingClientRect();
      const vr = wrap.getBoundingClientRect();
      const sc = scaleRef.current;
      const cx = hr.left + (abs.x + ref.layer.width / 2) * sc;
      const cy = hr.top + (abs.y + ref.layer.height / 2) * sc;
      wrap.scrollBy({
        left: cx - (vr.left + vr.width / 2),
        top: cy - (vr.top + vr.height / 2),
      });
    };
    window.addEventListener(ZOOM_VIEW_EVENT, onZoom);
    window.addEventListener(RESET_VIEW_EVENT, onReset);
    window.addEventListener(LOCATE_LAYER_EVENT, onLocate);
    return () => {
      window.removeEventListener(ZOOM_VIEW_EVENT, onZoom);
      window.removeEventListener(RESET_VIEW_EVENT, onReset);
      window.removeEventListener(LOCATE_LAYER_EVENT, onLocate);
    };
  }, [zoomAt, resetViewToFit]);

  // 按住空格拖动平移画布（PS 手感）
  useEffect(() => {
    const wrap = wrapRef.current;
    if (!wrap) return;
    const typing = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
    };
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === "Space" && !typing(e)) {
        spaceRef.current = true;
        wrap.classList.add("st-pan-ready");
        e.preventDefault();
      }
    };
    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === "Space") {
        spaceRef.current = false;
        wrap.classList.remove("st-pan-ready", "st-panning");
      }
    };
    const onBlur = () => {
      spaceRef.current = false;
      wrap.classList.remove("st-pan-ready", "st-panning");
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!spaceRef.current || e.button !== 0) return;
      e.preventDefault();
      e.stopPropagation();
      const start = { sx: e.clientX, sy: e.clientY, sl: wrap.scrollLeft, st: wrap.scrollTop };
      wrap.classList.add("st-panning");
      const move = (ev: PointerEvent) => {
        wrap.scrollLeft = start.sl - (ev.clientX - start.sx);
        wrap.scrollTop = start.st - (ev.clientY - start.sy);
      };
      const up = () => {
        wrap.classList.remove("st-panning");
        window.removeEventListener("pointermove", move);
        window.removeEventListener("pointerup", up);
      };
      window.addEventListener("pointermove", move);
      window.addEventListener("pointerup", up);
    };
    window.addEventListener("keydown", onKeyDown);
    window.addEventListener("keyup", onKeyUp);
    window.addEventListener("blur", onBlur);
    wrap.addEventListener("pointerdown", onPointerDown, true);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      wrap.removeEventListener("pointerdown", onPointerDown, true);
    };
  }, []);

  const html = useMemo(
    () => (work && page ? pageHtml(work, page, (r) => runtimeAssetUrl(r, localUrls), true) : ""),
    [work, page, localUrls]
  );

  // 选中的图层（支持组合内的子元素），带绝对坐标与累计旋转（父组合旋转 + 自身）
  const selected = useMemo(() => {
    if (!page)
      return [] as { id: string; layer: Layer; abs: { x: number; y: number }; nested: boolean; rotation: number }[];
    const out: { id: string; layer: Layer; abs: { x: number; y: number }; nested: boolean; rotation: number }[] = [];
    for (const id of selectedIds) {
      const ref = findLayerRef(page, id);
      const abs = layerAbs(page, id);
      const rotation = layerChain(page, id).reduce((sum, l) => sum + (Number(l.rotation) || 0), 0);
      if (ref && abs) out.push({ id, layer: ref.layer, abs, nested: !!ref.parent, rotation });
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

      if (drag.mode === "rotate") {
        const cx = drag.rotateCx || 0;
        const cy = drag.rotateCy || 0;
        const ang = (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI;
        let deg = (drag.startRotation || 0) + (ang - (drag.startAngle || 0));
        if (ev.shiftKey) deg = Math.round(deg / 15) * 15;
        while (deg > 180) deg -= 360;
        while (deg <= -180) deg += 360;
        deg = Math.round(deg * 10) / 10;
        if (Math.abs(deg) < 0.05) deg = 0;
        useEditor.getState().applyTx((w) => {
          const ref = findLayerRef(w.pages[pageIndex], drag.rotateId || "");
          if (ref) ref.layer.rotation = deg;
        });
        return;
      }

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
      const hd = drag.handle!;
      const srcRef = findLayerRef(page, it.id);
      const theta = ((Number(srcRef?.layer.rotation) || 0) * Math.PI) / 180;
      const cos = Math.cos(theta);
      const sin = Math.sin(theta);
      // 把画布位移换算到元素自身坐标系，旋转后的缩放也按视觉方向走
      const ldx = dx * cos + dy * sin;
      const ldy = -dx * sin + dy * cos;
      const signX = hd.includes("e") ? 1 : hd.includes("w") ? -1 : 0;
      const signY = hd.includes("s") ? 1 : hd.includes("n") ? -1 : 0;
      const minSize = srcRef?.layer.type === "shape" ? 1 : 4;
      let nw = it.width;
      let nh = it.height;
      if (signX) nw = Math.max(minSize, it.width + signX * ldx);
      if (signY) nh = Math.max(minSize, it.height + signY * ldy);
      if (ev.shiftKey && hd.length === 2) {
        nh = Math.max(minSize, Math.round(nw / drag.ratio));
      }
      // 保持对边/对角锚点不动，换算旋转后的新左上角
      const oldCx = it.x + it.width / 2;
      const oldCy = it.y + it.height / 2;
      const ax = signX ? (-signX * it.width) / 2 : 0;
      const ay = signY ? (-signY * it.height) / 2 : 0;
      const awx = oldCx + ax * cos - ay * sin;
      const awy = oldCy + ax * sin + ay * cos;
      const nax = signX ? (-signX * nw) / 2 : 0;
      const nay = signY ? (-signY * nh) / 2 : 0;
      const ncx = awx - (nax * cos - nay * sin);
      const ncy = awy - (nax * sin + nay * cos);
      const nx = ncx - nw / 2;
      const ny = ncy - nh / 2;
      useEditor.getState().applyTx((draft) => {
        const ref = findLayerRef(draft.pages[pageIndex], it.id);
        if (!ref) return;
        const l = ref.layer;
        l.x = round(nx);
        l.y = round(ny);
        // 图片/组合要把内容一起缩放，否则只有框在变
        scaleLayerToBox(l, nw, nh);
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
    if (spaceRef.current) return;
    if (e.button !== 0) return;
    // 先提交文字编辑，避免点击导致编辑器卸载、blur 来不及
    if (useEditor.getState().editingId) commitEditing();
    // 清掉浏览器的文字选区（shift 多选时容易带上）
    window.getSelection()?.removeAllRanges();
    const target = e.target as HTMLElement;
    const rotateEl = target.closest("[data-rotate]") as HTMLElement | null;
    const handleEl = target.closest("[data-handle]") as HTMLElement | null;
    const pt = toCanvas(e.clientX, e.clientY);

    if (rotateEl && single) {
      if (single.layer.locked) return;
      useEditor.getState().beginTx();
      const cx = single.abs.x + single.layer.width / 2;
      const cy = single.abs.y + single.layer.height / 2;
      dragRef.current = {
        mode: "rotate",
        startX: pt.x,
        startY: pt.y,
        ratio: 1,
        items: [
          { id: single.id, x: single.layer.x, y: single.layer.y, width: single.layer.width, height: single.layer.height },
        ],
        rotateId: single.id,
        rotateCx: cx,
        rotateCy: cy,
        startAngle: (Math.atan2(pt.y - cy, pt.x - cx) * 180) / Math.PI,
        startRotation: Number(single.layer.rotation) || 0,
      };
      attachDragListeners();
      return;
    }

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
      <div
        className="st-canvas-scroll"
        ref={wrapRef}
        onPointerDown={(e) => {
          // 点到画布外的灰色区域：取消选中
          if (spaceRef.current) return;
          if (e.target !== wrapRef.current) return;
          if (useEditor.getState().editingId) commitEditing();
          select([]);
        }}
      >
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
                  ...(editingLayer.rotation
                    ? { transform: `rotate(${editingLayer.rotation}deg)`, transformOrigin: "center center" }
                    : {}),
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
                ...(s.rotation
                  ? { transform: `rotate(${s.rotation}deg)`, transformOrigin: "center center" }
                  : {}),
              }}
            />
          ))}

          {/* 缩放手柄 + 旋转手柄（整体随元素旋转） */}
          {single && !single.layer.locked && (
            <div
              style={{
                position: "absolute",
                left: single.abs.x * scale,
                top: single.abs.y * scale,
                width: single.layer.width * scale,
                height: single.layer.height * scale,
                transform: single.rotation ? `rotate(${single.rotation}deg)` : undefined,
                transformOrigin: "center center",
                pointerEvents: "none",
                zIndex: 26,
              }}
            >
              {HANDLES.map((hd) => {
                const cw = single.layer.width * scale;
                const ch = single.layer.height * scale;
                const pos: React.CSSProperties = {};
                if (hd.includes("n")) pos.top = -5;
                if (hd.includes("s")) pos.top = ch - 5;
                if (hd.includes("w")) pos.left = -5;
                if (hd.includes("e")) pos.left = cw - 5;
                if (hd === "n" || hd === "s") pos.left = cw / 2 - 5;
                if (hd === "w" || hd === "e") pos.top = ch / 2 - 5;
                return <div key={hd} className="st-handle" data-handle={hd} style={{ ...pos, cursor: `${hd}-resize` }} />;
              })}
              <div
                style={{
                  position: "absolute",
                  left: (single.layer.width * scale) / 2 - 0.5,
                  top: -24,
                  width: 1,
                  height: 24,
                  background: "#2563eb",
                  pointerEvents: "none",
                }}
              />
              <div
                className="st-rotate-handle"
                data-rotate="1"
                title="拖动旋转（按住 Shift 以 15° 吸附）"
                style={{
                  position: "absolute",
                  left: (single.layer.width * scale) / 2 - 8,
                  top: -36,
                  pointerEvents: "auto",
                }}
              >
                ↻
              </div>
            </div>
          )}

          {/* 浮动工具条：单选 */}
          {single && (
            <div
              className="st-floatbar"
              style={{
                left: single.abs.x * scale + (single.layer.width * scale) / 2,
                // 给上方旋转手柄留出位置，避免挡住旋转拖拽
                top: single.abs.y * scale - (single.layer.locked ? 8 : 48),
              }}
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
