// 所有会改动作品的语义化操作，统一走 store.commit（可撤销）
// 重要：图层可能是组合里的子元素，所有操作都按「递归查找 + 同父级操作」处理。
import type { Animation, Layer, Page, PageBackground, TextProps, Work } from "./types";
import {
  cloneLayer,
  findLayerRef,
  layerAbs,
  nextZIndex,
  normalizeZ,
  uid,
  useEditor,
  type LayerRef,
} from "./store";
import { DEFAULT_ANIMATION } from "./data/animations";
import { htmlToText, measureTextHeight, measureTextNaturalWidth } from "./text-content";
import { textStyleDecl } from "./render/html";

const S = () => useEditor.getState();

function pageOf(draft: Work): Page {
  return draft.pages[S().pageIndex];
}

function refOf(draft: Work): { page: Page; ref: LayerRef | null } {
  const page = pageOf(draft);
  const id = S().selectedIds[0];
  return { page, ref: id ? findLayerRef(page, id) : null };
}

// ── 基础属性 ────────────────────────────────────────────────
export function updateLayer(id: string, patch: Partial<Layer>) {
  S().commit((w) => {
    const ref = findLayerRef(pageOf(w), id);
    if (ref) Object.assign(ref.layer, patch);
  });
}

export function updateText(id: string, patch: Partial<TextProps>) {
  S().commit((w) => {
    const ref = findLayerRef(pageOf(w), id);
    if (!ref?.layer.text) return;
    Object.assign(ref.layer.text, patch);
    // 字号/行高/字距变化后，框高自动跟上（只增不减，避免误缩）
    const affectsHeight = ["fontSize", "lineHeight", "letterSpacing", "html"].some((k) => k in patch);
    if (affectsHeight) {
      const l = ref.layer;
      const h = measureTextHeight(l.text!.html, textStyleDecl(l.text!), l.width);
      if (h > l.height + 1) l.height = h;
    }
  });
}

export function updateImage(id: string, patch: Partial<NonNullable<Layer["image"]>>) {
  S().commit((w) => {
    const ref = findLayerRef(pageOf(w), id);
    if (ref?.layer.image) Object.assign(ref.layer.image, patch);
  });
}

export function updateShape(id: string, patch: Partial<NonNullable<Layer["shape"]>>) {
  S().commit((w) => {
    const ref = findLayerRef(pageOf(w), id);
    if (ref?.layer.shape) Object.assign(ref.layer.shape, patch);
  });
}


/**
 * 把图层缩放到新的框尺寸。
 * - 图片：同步缩放背景图尺寸与裁切窗口（否则只会改变可视窗口，"图片不变"）
 * - 组合：子元素按比例缩放
 * - 文字：只改框，不缩放字号
 */
const r2 = (n: number) => Math.round(n * 100) / 100;

export function scaleLayerToBox(l: Layer, w: number, h: number) {
  // 保留两位小数：元素可能有小数尺寸（如 377.65），取整会累计偏移
  w = Math.max(0.01, r2(w));
  h = Math.max(0.01, r2(h));
  const sx = l.width ? w / l.width : 1;
  const sy = l.height ? h / l.height : 1;
  if (l.type === "image" && l.image) {
    const img = l.image;
    img.baseW = img.baseW * sx;
    img.baseH = img.baseH * sy;
    img.crop = {
      left: img.crop.left * sx,
      top: img.crop.top * sy,
      width: img.crop.width * sx,
      height: img.crop.height * sy,
    };
  }
  if (l.type === "group" && l.children?.length) {
    for (const c of l.children) {
      c.x = c.x * sx;
      c.y = c.y * sy;
      scaleLayerToBox(c, c.width * sx, c.height * sy);
    }
  }
  l.width = w;
  l.height = h;
}

/** 属性面板改宽高：图片/组合需要同步缩放内容 */
export function resizeLayer(id: string, w: number, h: number) {
  S().commit((draft) => {
    const ref = findLayerRef(pageOf(draft), id);
    if (!ref) return;
    scaleLayerToBox(ref.layer, w, h);
  });
}

/** 把选中的图片设为整页背景（等比铺满，从图层里移除） */
export function setLayerAsPageBackground(id: string) {
  S().commit((draft) => {
    const page = pageOf(draft);
    const ref = findLayerRef(page, id);
    const l = ref?.layer;
    if (!ref || !l || l.type !== "image" || !l.image) return;
    page.background = { ...page.background, image: l.image.src };
    ref.siblings.splice(ref.index, 1);
  });
}

/** 对齐：单选相对画布（组合内相对父级），多选相对选区包围盒 */
export function alignSelected(kind: "left" | "hcenter" | "right" | "top" | "vcenter" | "bottom") {
  const ids = S().selectedIds;
  if (!ids.length) return;
  S().commit((draft) => {
    const page = pageOf(draft);
    const refs = ids.map((id) => findLayerRef(page, id)).filter(Boolean) as LayerRef[];
    if (!refs.length) return;

    let box: { x: number; y: number; w: number; h: number };
    if (refs.length === 1) {
      const parent = refs[0].parent;
      box = parent
        ? { x: 0, y: 0, w: parent.width, h: parent.height }
        : { x: 0, y: 0, w: draft.canvas.width, h: draft.canvas.height };
    } else {
      const xs = refs.map((r) => r.layer.x);
      const ys = refs.map((r) => r.layer.y);
      box = {
        x: Math.min(...xs),
        y: Math.min(...ys),
        w: Math.max(...refs.map((r) => r.layer.x + r.layer.width)) - Math.min(...xs),
        h: Math.max(...refs.map((r) => r.layer.y + r.layer.height)) - Math.min(...ys),
      };
    }
    for (const r of refs) {
      const l = r.layer;
      if (kind === "left") l.x = Math.round(box.x);
      if (kind === "hcenter") l.x = Math.round(box.x + (box.w - l.width) / 2);
      if (kind === "right") l.x = Math.round(box.x + box.w - l.width);
      if (kind === "top") l.y = Math.round(box.y);
      if (kind === "vcenter") l.y = Math.round(box.y + (box.h - l.height) / 2);
      if (kind === "bottom") l.y = Math.round(box.y + box.h - l.height);
    }
  });
}

/** 批量设置动画延迟：按层级顺序，从 start 开始每次加 step */
export function batchDelays(start: number, step: number) {
  S().commit((draft) => {
    const page = pageOf(draft);
    const sorted = [...page.layers].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    sorted.forEach((l, i) => {
      l.animation = { ...DEFAULT_ANIMATION, ...(l.animation || {}), delay: start + i * step } as Animation;
    });
  });
}

/** 重命名图层 */
export function renameLayer(id: string, name: string) {
  S().commit((draft) => {
    const ref = findLayerRef(pageOf(draft), id);
    if (ref && name.trim()) ref.layer.name = name.trim();
  });
}

/** 文字改宽度后按内容重算高度（面板改宽度用） */
export function resizeTextWidth(id: string, w: number) {
  S().commit((draft) => {
    const ref = findLayerRef(pageOf(draft), id);
    const l = ref?.layer;
    if (!l?.text) return;
    l.width = Math.max(4, r2(w));
    const h = measureTextHeight(l.text.html, textStyleDecl(l.text), l.width);
    if (h > 0) l.height = h;
  });
}

/** 文字框宽高都贴合内容（按钮用） */
export function fitTextBox(id: string) {
  const work = S().work;
  if (!work) return;
  const page = work.pages[S().pageIndex];
  const ref = findLayerRef(page, id);
  const l = ref?.layer;
  if (!l?.text) return;
  const decl = textStyleDecl(l.text);
  const w = Math.max(4, measureTextNaturalWidth(l.text.html, decl));
  const h = Math.max(1, measureTextHeight(l.text.html, decl, w));
  updateLayer(id, { width: w, height: h });
}

/** 文字框高度自适应内容（onlyGrow=true 时只在溢出时增高） */
export function fitTextHeight(id: string, onlyGrow = false) {
  const work = S().work;
  if (!work) return;
  const page = work.pages[S().pageIndex];
  const ref = findLayerRef(page, id);
  const l = ref?.layer;
  if (!l?.text) return;
  const h = measureTextHeight(l.text.html, textStyleDecl(l.text), l.width);
  if (onlyGrow && h <= l.height + 1) return;
  if (Math.abs(h - l.height) < 1) return;
  updateLayer(id, { height: h });
}

const PRESET_NAMES = ["大标题", "小标题", "正文", "正文内容，双击可编辑", "文本", ""];

/**
 * 文字编辑（在事务内调用）：写回内容 + 溢出时自动增高 + 默认名自动跟随首行
 */
export function applyTextHtml(id: string, html: string) {
  S().applyTx((w) => {
    const ref = findLayerRef(pageOf(w), id);
    const l = ref?.layer;
    if (!l?.text) return;
    l.text.html = html;
    const h = measureTextHeight(l.text.html, textStyleDecl(l.text), l.width);
    if (h > l.height + 1) l.height = h;
    if (PRESET_NAMES.includes(l.name)) {
      const first = htmlToText(html).replace(/\s+/g, " ").trim().slice(0, 8);
      if (first) l.name = first;
    }
  });
}

/** 面板里打字时用：只改数据，不新增历史（配合 focus/blur 开合事务） */
export function setTextHtmlTx(id: string, html: string) {
  // 与行内编辑保持一致：溢出自动增高、默认名跟随首行
  applyTextHtml(id, html);
}

export function updateAnimation(id: string, patch: Partial<Animation>) {
  S().commit((w) => {
    const ref = findLayerRef(pageOf(w), id);
    if (!ref) return;
    ref.layer.animation = { ...DEFAULT_ANIMATION, ...(ref.layer.animation || {}), ...patch } as Animation;
  });
}

// ── 增删复制 ────────────────────────────────────────────────
export function addLayer(layer: Layer) {
  S().commit((w) => {
    const page = pageOf(w);
    const W = w.canvas.width;
    const H = w.canvas.height;
    // 与已有元素重叠时，自动挪到最下方并水平居中，避免全部堆在一处
    const coversCanvas = (l: Layer) => l.width >= W * 0.95 && l.height >= H * 0.95;
    const overlaps = page.layers.some(
      (l) =>
        !coversCanvas(l) &&
        !(
          layer.x + layer.width <= l.x ||
          l.x + l.width <= layer.x ||
          layer.y + layer.height <= l.y ||
          l.y + l.height <= layer.y
        )
    );
    if (page.layers.length && overlaps) {
      const bottom = Math.max(...page.layers.map((l) => l.y + l.height));
      layer.y = Math.min(Math.round(bottom + 24), Math.max(40, H - layer.height - 40));
      layer.x = Math.max(0, Math.round((W - layer.width) / 2));
    }
    layer.zIndex = nextZIndex(page.layers);
    page.layers.push(layer);
  });
  S().select([layer.id]);
}

export function deleteSelected() {
  const ids = S().selectedIds;
  if (!ids.length) return;
  S().commit((w) => {
    const page = pageOf(w);
    for (const id of ids) {
      const ref = findLayerRef(page, id);
      if (!ref) continue;
      ref.siblings.splice(ref.index, 1);
    }
  });
  S().select([]);
}

export function duplicateSelected() {
  const ids = S().selectedIds;
  if (!ids.length) return;
  const newIds: string[] = [];
  S().commit((w) => {
    const page = pageOf(w);
    for (const id of ids) {
      const ref = findLayerRef(page, id);
      if (!ref) continue;
      const copy = cloneLayer(ref.layer, 16, 16);
      copy.zIndex = nextZIndex(ref.siblings);
      ref.siblings.splice(ref.index + 1, 0, copy);
      newIds.push(copy.id);
    }
  });
  S().select(newIds);
}

/** 层级调整：在自己所在的同级数组里按 z 排序交换 */
export function reorder(id: string, dir: "up" | "down" | "top" | "bottom") {
  S().commit((w) => {
    const ref = findLayerRef(pageOf(w), id);
    if (!ref) return;
    const sorted = [...ref.siblings].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    const i = sorted.findIndex((l) => l.id === id);
    if (i < 0) return;
    if (dir === "top") {
      sorted.forEach((l, k) => (l.zIndex = k + 1));
      sorted[i].zIndex = sorted.length + 1;
    } else if (dir === "bottom") {
      sorted.forEach((l, k) => (l.zIndex = k + 2));
      sorted[i].zIndex = 1;
    } else {
      const j = dir === "up" ? i + 1 : i - 1;
      if (j < 0 || j >= sorted.length) return;
      const zi = sorted[i].zIndex;
      sorted[i].zIndex = sorted[j].zIndex;
      sorted[j].zIndex = zi;
    }
  });
}

/** ancestor 是否包含 layer（含自身） */
function containsLayer(ancestor: Layer, layer: Layer): boolean {
  if (ancestor === layer) return true;
  return !!ancestor.children?.some((c) => containsLayer(c, layer));
}

/**
 * 图层面板拖拽排序（像 PS 的图层列表）：
 * - above / below：放到目标元素的同级，前后换位
 * - inside：放进目标组合里（成为最上层子元素）
 * 跨层级时会自动换算坐标（组合内是相对坐标）。
 */
export function dropLayer(dragId: string, targetId: string, pos: "above" | "below" | "inside") {
  if (!dragId || !targetId || dragId === targetId) return;
  S().commit((w) => {
    const page = pageOf(w);
    const dragRef = findLayerRef(page, dragId);
    const targetRef = findLayerRef(page, targetId);
    if (!dragRef || !targetRef) return;
    if (dragRef.layer.locked) return;
    // 不能把元素拖到自己的子孙里/旁边
    if (containsLayer(dragRef.layer, targetRef.layer)) return;
    if (pos === "inside" && targetRef.layer.type !== "group") return;

    const dragAbs = layerAbs(page, dragId);
    if (!dragAbs) return;

    dragRef.siblings.splice(dragRef.index, 1);

    const fresh = findLayerRef(page, targetId);
    if (!fresh) return;

    let siblings: Layer[];
    let origin: { x: number; y: number };
    if (pos === "inside") {
      if (!fresh.layer.children) fresh.layer.children = [];
      siblings = fresh.layer.children;
      origin = layerAbs(page, fresh.layer.id) || { x: 0, y: 0 };
    } else {
      siblings = fresh.siblings;
      origin = fresh.parent ? layerAbs(page, fresh.parent.id) || { x: 0, y: 0 } : { x: 0, y: 0 };
    }

    // 换算成新父级下的相对坐标（保留两位小数）
    dragRef.layer.x = Math.round((dragAbs.x - origin.x) * 100) / 100;
    dragRef.layer.y = Math.round((dragAbs.y - origin.y) * 100) / 100;

    // 按显示顺序（z 从高到低）算出插入位置
    const order = [...siblings].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
    let insertAt: number;
    if (pos === "inside") {
      insertAt = 0;
    } else {
      const ti = order.findIndex((l) => l.id === targetId);
      insertAt = ti < 0 ? order.length : pos === "above" ? ti : ti + 1;
    }
    order.splice(insertAt, 0, dragRef.layer);

    // 回写同级数组（数组顺序 = 显示顺序，渲染仍按 z）
    siblings.length = 0;
    siblings.push(...order);

    // 只重排 z 的取值集合（保持原有数值分布，避免 0/负数等异常）
    const zs = order.map((l) => l.zIndex || 0).sort((a, b) => b - a);
    order.forEach((l, i) => (l.zIndex = zs[i]));
  });
  S().select([dragId]);
}

// ── 成组 / 解组 ─────────────────────────────────────────────
/** 成组：要求选中的图层在同一个父级（通常都是顶层） */
export function groupSelected() {
  const ids = S().selectedIds;
  if (ids.length < 2) return;
  let newId = "";
  let error = "";
  S().commit((w) => {
    const page = pageOf(w);
    const refs = ids.map((id) => findLayerRef(page, id)).filter(Boolean) as LayerRef[];
    if (refs.length < 2) return;
    const sameSiblings = refs.every((r) => r.siblings === refs[0].siblings);
    if (!sameSiblings) {
      error = "只能把同一层级的元素组合在一起（先解组再选）";
      return;
    }
    const picked = refs.map((r) => r.layer);
    const minX = Math.min(...picked.map((l) => l.x));
    const minY = Math.min(...picked.map((l) => l.y));
    const maxX = Math.max(...picked.map((l) => l.x + l.width));
    const maxY = Math.max(...picked.map((l) => l.y + l.height));

    const group: Layer = {
      id: uid("group"),
      type: "group",
      name: "组合",
      x: minX,
      y: minY,
      width: maxX - minX,
      height: maxY - minY,
      zIndex: Math.max(...picked.map((l) => l.zIndex || 0)),
      opacity: 1,
      children: picked.map((l) => ({ ...l, x: l.x - minX, y: l.y - minY })),
    };
    // 找到插入位置：第一个被选元素的位置
    const insertAt = Math.min(...refs.map((r) => r.index));
    const siblings = refs[0].siblings;
    for (const r of [...refs].sort((a, b) => b.index - a.index)) {
      r.siblings.splice(r.index, 1);
    }
    siblings.splice(Math.min(insertAt, siblings.length), 0, group);
    // 组的 z 取的是子元素最大 z，可能和同级其它元素撞车 → 重排一次，避免树和画面不一致
    normalizeZ(siblings);
    newId = group.id;
  });
  if (error) {
    // 用 alert 之外的提示由调用方处理；这里退回不选中
    console.warn(error);
  }
  if (newId) S().select([newId]);
}

/** 解组：把子元素按绝对坐标放回父级，并保持组内上下顺序 */
export function ungroupSelected() {
  const ids = S().selectedIds;
  if (!ids.length) return;
  const newIds: string[] = [];
  S().commit((w) => {
    const page = pageOf(w);
    for (const id of ids) {
      const ref = findLayerRef(page, id);
      if (!ref || ref.layer.type !== "group" || !ref.layer.children?.length) continue;
      const g = ref.layer;
      const siblings = ref.siblings;
      // 组内按 z 从高到低展开（高的在上面）
      const kids = [...g.children]
        .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0))
        .map((c) => ({
          ...c,
          id: c.id || uid(c.type),
          x: g.x + c.x,
          y: g.y + c.y,
        }));

      // 按显示顺序把「组」替换成这些子元素，然后整层重排唯一 z。
      // 旧实现给所有子元素套用组的 z，导致层级重复：
      // 图层树按数组顺序显示、画布按 DOM 顺序叠放，两边就对不上了。
      const order = [...siblings].sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0));
      const gi = order.findIndex((l) => l.id === g.id);
      if (gi < 0) continue;
      order.splice(gi, 1, ...kids);
      order.forEach((l, i) => (l.zIndex = order.length - i));
      siblings.length = 0;
      siblings.push(...order);
      newIds.push(...kids.map((k) => k.id));
    }
  });
  if (newIds.length) S().select(newIds);
}

/** 进入组合：选中组合里的第一个子元素 */
export function enterGroup(groupId: string) {
  const page = pageOf(S().work!);
  const ref = findLayerRef(page, groupId);
  const child = ref?.layer.children?.[0];
  if (child) S().select([child.id]);
}

// ── 页面 / 作品设置 ─────────────────────────────────────────
export function updatePageSettings(patch: Partial<{ background: PageBackground }>) {
  S().commit((w) => {
    const page = pageOf(w);
    if (patch.background) page.background = { ...page.background, ...patch.background };
  });
}

export function applyToAllPages(patch: { background?: PageBackground; color?: string }) {
  S().commit((w) => {
    if (patch.color) w.pages.forEach((p) => (p.background = { ...p.background, color: patch.color! }));
  });
}

export function updateWorkSettings(patch: Partial<Pick<Work, "turning" | "music">>) {
  S().commit((w) => {
    Object.assign(w, patch);
  });
}

export function addPage(afterIndex: number) {
  let newIndex = 0;
  S().commit((w) => {
    const src = w.pages[afterIndex];
    const page: Page = {
      id: uid("page"),
      background: { ...(src?.background || { color: "#ffffff" }) },
      layers: [],
    };
    w.pages.splice(afterIndex + 1, 0, page);
    newIndex = afterIndex + 1;
  });
  S().setPage(newIndex);
}

export function duplicatePage(index: number) {
  let newIndex = 0;
  S().commit((w) => {
    const src = w.pages[index];
    const copy: Page = JSON.parse(JSON.stringify(src));
    copy.id = uid("page");
    const reid = (l: Layer) => {
      l.id = uid(l.type);
      l.children?.forEach(reid);
    };
    copy.layers.forEach(reid);
    w.pages.splice(index + 1, 0, copy);
    newIndex = index + 1;
  });
  S().setPage(newIndex);
}

export function deletePage(index: number) {
  const total = S().work?.pages.length || 0;
  if (total <= 1) return;
  S().commit((w) => {
    w.pages.splice(index, 1);
  });
  S().setPage(Math.max(0, Math.min(index, total - 2)));
}

export function movePage(index: number, dir: -1 | 1) {
  const target = index + dir;
  if (target < 0) return;
  let ok = false;
  S().commit((w) => {
    if (target >= w.pages.length) return;
    const [p] = w.pages.splice(index, 1);
    w.pages.splice(target, 0, p);
    ok = true;
  });
  if (ok) S().setPage(target);
}

// ── 动画批量工具 ────────────────────────────────────────────
export function applyAnimationToPage(sourceId: string) {
  S().commit((w) => {
    const page = pageOf(w);
    const src = findLayerRef(page, sourceId);
    if (!src?.layer.animation) return;
    page.layers.forEach((l) => {
      l.animation = { ...src.layer.animation! };
    });
  });
}

export function staggerDelays(step = 150) {
  S().commit((w) => {
    const page = pageOf(w);
    const sorted = [...page.layers].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0));
    sorted.forEach((l, i) => {
      l.animation = { ...DEFAULT_ANIMATION, ...(l.animation || {}), delay: i * step } as Animation;
    });
  });
}

export function toggleLayerFlag(id: string, key: "locked" | "visible") {
  S().commit((w) => {
    const ref = findLayerRef(pageOf(w), id);
    if (!ref) return;
    if (key === "visible") {
      // 初始未设置 = 可见；点击一次就应该隐藏
      ref.layer.visible = ref.layer.visible === false ? true : false;
    } else {
      ref.layer.locked = !ref.layer.locked;
    }
  });
}

export { layerAbs };
