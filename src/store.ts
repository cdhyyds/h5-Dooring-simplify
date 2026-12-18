import { create } from "zustand";
import type { Layer, Page, Work } from "./types";
import { putWork } from "./db";

// ── 图层辅助函数 ────────────────────────────────────────────

export function walkLayers(layers: Layer[], fn: (l: Layer, parent?: Layer) => void, parent?: Layer) {
  for (const l of layers) {
    fn(l, parent);
    if (l.children) walkLayers(l.children, fn, l);
  }
}

export function flattenLayers(layers: Layer[]): Layer[] {
  const out: Layer[] = [];
  walkLayers(layers, (l) => out.push(l));
  return out;
}

export function findLayer(work: Work | null, id: string): { layer: Layer; page: Page; index: number } | null {
  if (!work) return null;
  for (const page of work.pages) {
    const ref = findLayerRef(page, id);
    if (ref) return { layer: ref.layer, page, index: ref.index };
  }
  return null;
}


/** 递归查找图层：返回图层本身、父组合、同级数组与下标 */
export interface LayerRef {
  layer: Layer;
  parent: Layer | null;
  siblings: Layer[];
  index: number;
}

export function findLayerRef(page: Page | null, id: string): LayerRef | null {
  if (!page) return null;
  const walk = (layers: Layer[], parent: Layer | null): LayerRef | null => {
    for (let i = 0; i < layers.length; i++) {
      const l = layers[i];
      if (l.id === id) return { layer: l, parent, siblings: layers, index: i };
      if (l.children?.length) {
        const r = walk(l.children, l);
        if (r) return r;
      }
    }
    return null;
  };
  return walk(page.layers, null);
}

/** 图层的绝对坐标（组合内子元素是相对坐标） */
export function layerAbs(page: Page | null, id: string): { x: number; y: number } | null {
  if (!page) return null;
  const walk = (layers: Layer[], ox: number, oy: number): { x: number; y: number } | null => {
    for (const l of layers) {
      if (l.id === id) return { x: ox + l.x, y: oy + l.y };
      if (l.children?.length) {
        const r = walk(l.children, ox + l.x, oy + l.y);
        if (r) return r;
      }
    }
    return null;
  };
  return walk(page.layers, 0, 0);
}

/** 从根到该图层的祖先链（含自身） */
export function layerChain(page: Page | null, id: string): Layer[] {
  if (!page) return [];
  const walk = (layers: Layer[], path: Layer[]): Layer[] | null => {
    for (const l of layers) {
      const next = [...path, l];
      if (l.id === id) return next;
      if (l.children?.length) {
        const r = walk(l.children, next);
        if (r) return r;
      }
    }
    return null;
  };
  return walk(page.layers, []) || [];
}

/** 该图层最外层的顶层祖先 */
export function topLevelAncestor(page: Page | null, id: string): Layer | null {
  const chain = layerChain(page, id);
  return chain.length ? chain[0] : null;
}

/** 该图层的父组合 id（顶层返回 null） */
export function parentIdOf(page: Page | null, id: string): string | null {
  const chain = layerChain(page, id);
  return chain.length >= 2 ? chain[chain.length - 2].id : null;
}

export function nextZIndex(layers: Layer[]): number {
  return layers.reduce((m, l) => Math.max(m, l.zIndex || 0), 0) + 1;
}

/**
 * 同一层级里 z 重复时，「图层树」按数组顺序展示、而画面按 DOM 顺序叠放，两边会打架。
 * 这里按显示顺序（z 高→低，相同 z 保持数组顺序）重排成唯一 z：数组靠前的在上。
 * 返回是否有改动。
 */
export function normalizeZ(layers: Layer[]): boolean {
  const order = [...layers].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
  if (new Set(order.map((l) => l.zIndex || 0)).size === order.length) return false;
  order.forEach((l, i) => (l.zIndex = order.length - i));
  return true;
}

/** 递归修复整份作品里所有层级的重复 z */
export function normalizeWorkZ(work: Work): boolean {
  let changed = false;
  const walk = (layers: Layer[]) => {
    if (normalizeZ(layers)) changed = true;
    layers.forEach((l) => {
      if (l.children) walk(l.children);
    });
  };
  work.pages.forEach((p) => walk(p.layers));
  return changed;
}

export function uid(prefix = "ly"): string {
  return `${prefix}_${Math.random().toString(36).slice(2, 9)}`;
}

export function cloneLayer(layer: Layer, dx = 12, dy = 12): Layer {
  const copy: Layer = structuredClone(layer);
  const reid = (l: Layer) => {
    l.id = uid(l.type);
    if (l.children) l.children.forEach(reid);
  };
  reid(copy);
  copy.x = Math.round(copy.x + dx);
  copy.y = Math.round(copy.y + dy);
  return copy;
}

// ── 编辑器状态 ──────────────────────────────────────────────

export type LeftTab = "pages" | "add" | "assets" | "fonts";

interface EditorState {
  work: Work | null;
  loading: boolean;
  pageIndex: number;
  selectedIds: string[];
  /** 正在行内编辑文字的图层 */
  editingId: string | null;
  leftTab: LeftTab;
  leftOpen: boolean;
  /** 1 = 自适应 */
  zoom: number;
  /** 画布自适应缩放比例（Canvas 计算后同步，底部显示真实百分比） */
  fitScale: number;
  showGuides: boolean;
  showLayers: boolean;
  saving: boolean;
  /** 由外部注入：保存到 IndexedDB */
  dirty: boolean;
  past: Work[];
  future: Work[];
  /** 拖拽/缩放等连续操作的快照 */
  txSnapshot: Work | null;

  loadWork: (work: Work) => void;
  closeWork: () => void;
  commit: (mutate: (draft: Work) => void) => void;
  /** 连续操作：开始时存快照，结束时入历史 */
  beginTx: () => void;
  applyTx: (mutate: (draft: Work) => void) => void;
  endTx: () => void;
  undo: () => void;
  redo: () => void;
  setPage: (i: number) => void;
  select: (ids: string[]) => void;
  toggleSelect: (id: string) => void;
  setEditing: (id: string | null) => void;
  setLeftTab: (t: LeftTab) => void;
  setLeftOpen: (v: boolean) => void;
  setZoom: (z: number) => void;
  setFitScale: (v: number) => void;
  toggleGuides: () => void;
  toggleLayers: () => void;
  rename: (name: string) => void;
}

let saveTimer: any = null;

function scheduleSave(get: () => EditorState) {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(async () => {
    const work = get().work;
    if (!work) return;
    try {
      await putWork(work);
      useEditor.setState({ saving: false, dirty: false });
    } catch (e) {
      console.error("保存失败", e);
    }
  }, 500);
}

export const useEditor = create<EditorState>((set, get) => ({
  work: null,
  loading: true,
  pageIndex: 0,
  selectedIds: [],
  editingId: null,
  leftTab: "pages",
  leftOpen: true,
  zoom: 1,
  fitScale: 1,
  showGuides: true,
  showLayers: false,
  saving: false,
  dirty: false,
  past: [],
  future: [],
  txSnapshot: null,

  loadWork: (work) =>
    set({
      work,
      loading: false,
      pageIndex: 0,
      selectedIds: [],
      editingId: null,
      past: [],
      future: [],
      dirty: false,
      saving: false,
    }),

  closeWork: () => set({ work: null, selectedIds: [], editingId: null, past: [], future: [] }),

  commit: (mutate) => {
    const cur = get().work;
    if (!cur) return;
    const next: Work = structuredClone(cur);
    mutate(next);
    next.updatedAt = Date.now();
    set((s) => ({
      work: next,
      past: [...s.past, cur].slice(-60),
      future: [],
      dirty: true,
      saving: true,
    }));
    scheduleSave(get);
  },

  // 已有未结束的事务时不覆盖快照，避免连续 pointerdown 丢原始状态
  beginTx: () => {
    if (get().txSnapshot) return;
    set({ txSnapshot: get().work ? structuredClone(get().work!) : null });
  },

  applyTx: (mutate) => {
    const cur = get().work;
    if (!cur) return;
    const next: Work = structuredClone(cur);
    mutate(next);
    next.updatedAt = Date.now();
    set({ work: next, dirty: true, saving: true });
    // 连续输入也要持久化（之前只有 endTx 才存，未失焦就刷新会丢）
    scheduleSave(get);
  },

  endTx: () => {
    const snap = get().txSnapshot;
    if (snap) {
      set((s) => ({ past: [...s.past, snap].slice(-60), future: [], txSnapshot: null }));
      scheduleSave(get);
    }
  },

  undo: () => {
    const { past, work } = get();
    if (!past.length || !work) return;
    const prev = past[past.length - 1];
    set((s) => ({
      work: prev,
      past: s.past.slice(0, -1),
      future: [work, ...s.future].slice(0, 60),
      dirty: true,
      saving: true,
    }));
    scheduleSave(get);
  },

  redo: () => {
    const { future, work } = get();
    if (!future.length || !work) return;
    const next = future[0];
    set((s) => ({
      work: next,
      future: s.future.slice(1),
      past: [...s.past, work].slice(-60),
      dirty: true,
      saving: true,
    }));
    scheduleSave(get);
  },

  setPage: (i) => set({ pageIndex: i, selectedIds: [], editingId: null }),
  select: (ids) => set({ selectedIds: ids, editingId: null }),
  toggleSelect: (id) =>
    set((s) => ({
      selectedIds: s.selectedIds.includes(id) ? s.selectedIds.filter((x) => x !== id) : [...s.selectedIds, id],
      editingId: null,
    })),
  setEditing: (id) => {
    const prev = get().editingId;
    if (id && !prev) get().beginTx();
    if (!id && prev) get().endTx();
    set({ editingId: id });
  },
  setLeftTab: (t) => set({ leftTab: t, leftOpen: true }),
  setLeftOpen: (v) => set({ leftOpen: v }),
  // 缩放范围有限制（相对自适应比例 0.25x ~ 8x），避免无限放大
  setZoom: (z) => set({ zoom: Math.max(0.25, Math.min(8, Number.isFinite(z) ? z : 1)) }),
  setFitScale: (v) => {
    if (Math.abs(get().fitScale - v) > 0.0005) set({ fitScale: v });
  },
  toggleGuides: () => set((s) => ({ showGuides: !s.showGuides })),
  toggleLayers: () => set((s) => ({ showLayers: !s.showLayers })),
  rename: (name) => {
    get().commit((w) => {
      w.name = name;
    });
  },
}));

export const currentPage = (s: EditorState): Page | null => (s.work ? s.work.pages[s.pageIndex] || null : null);

export const selectedLayers = (s: EditorState): Layer[] => {
  const page = currentPage(s);
  if (!page) return [];
  const out: Layer[] = [];
  for (const id of s.selectedIds) {
    const ref = findLayerRef(page, id);
    if (ref) out.push(ref.layer);
  }
  return out;
};
