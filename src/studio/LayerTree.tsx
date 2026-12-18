import { useMemo, useState } from "react";
import { App, Button, Input, Tooltip } from "antd";
import { AimOutlined, CaretDownOutlined, CaretRightOutlined, GroupOutlined, UngroupOutlined } from "@ant-design/icons";
import type { Layer } from "../types";
import { useEditor } from "../store";
import { dropLayer, groupSelected, renameLayer, ungroupSelected, toggleLayerFlag } from "../actions";
import { locateLayer } from "./viewEvents";

const ICON: Record<string, string> = {
  text: "T",
  image: "▣",
  shape: "◻",
  group: "⧉",
};

type DropPos = "above" | "below" | "inside";

export default function LayerTree() {
  const work = useEditor((s) => s.work)!;
  const pageIndex = useEditor((s) => s.pageIndex);
  const selectedIds = useEditor((s) => s.selectedIds);
  const select = useEditor((s) => s.select);
  const { message, modal } = App.useApp();
  const page = work.pages[pageIndex];

  // 拖拽排序（像 PS 的图层列表）
  const [dragId, setDragId] = useState<string | null>(null);
  const [drop, setDrop] = useState<{ id: string; pos: DropPos } | null>(null);
  const resetDrag = () => {
    setDragId(null);
    setDrop(null);
  };

  // 默认展开所有组合，让"组合里有什么"一眼可见
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });

  const rows = useMemo(() => {
    const out: { layer: Layer; depth: number; parent: Layer | null }[] = [];
    const walk = (layers: Layer[], depth: number, parent: Layer | null) => {
      // 面板里按 z 从高到低展示（靠前的在上）
      [...layers]
        .sort((a, b) => (b.zIndex || 0) - (a.zIndex || 0))
        .forEach((l) => {
          out.push({ layer: l, depth, parent });
          if (l.children?.length && !collapsed.has(l.id)) walk(l.children, depth + 1, l);
        });
    };
    walk(page.layers, 0, null);
    return out;
  }, [page, collapsed]);

  const selectedGroup = page.layers.find((l) => selectedIds.includes(l.id));

  return (
    <div className="st-prop">
      <div className="st-prop-title">
        <span>图层（{page.layers.length}）</span>
        <span style={{ display: "flex", gap: 2 }}>
          <Tooltip title="把选中的多个元素组合起来（Ctrl+G）">
            <Button
              size="small"
              type="text"
              icon={<GroupOutlined />}
              disabled={selectedIds.length < 2}
              onClick={() => {
                groupSelected();
                const id = useEditor.getState().selectedIds[0];
                if (!id) message.warning("只能组合同一层级的元素");
              }}
            />
          </Tooltip>
          <Tooltip title="解组（Ctrl+Shift+G）">
            <Button
              size="small"
              type="text"
              icon={<UngroupOutlined />}
              disabled={!selectedGroup || selectedGroup.type !== "group"}
              onClick={() => ungroupSelected()}
            />
          </Tooltip>
          <Tooltip title="定位当前选中的元素（画布滚动到它）">
            <Button
              size="small"
              type="text"
              icon={<AimOutlined />}
              disabled={!selectedIds.length}
              onClick={() => {
                const id = selectedIds[0];
                if (!id) return;
                const row = document.querySelector(`.layer-item[data-layer-id="${id}"]`);
                row?.scrollIntoView({ block: "nearest" });
                locateLayer(id);
              }}
            />
          </Tooltip>
        </span>
      </div>

      <div style={{ maxHeight: 300, overflowY: "auto" }}>
        {rows.map(({ layer, depth, parent }) => {
          const isGroup = layer.type === "group" && !!layer.children?.length;
          const isCollapsed = collapsed.has(layer.id);
          const active = selectedIds.includes(layer.id);
          return (
            <div
              key={layer.id}
              data-layer-id={layer.id}
              className={`layer-item${active ? " active" : ""}${depth > 0 ? " nested-row" : ""}${
                dragId === layer.id ? " dragging" : ""
              }${drop?.id === layer.id ? ` drop-${drop.pos}` : ""}`}
              style={{ paddingLeft: 6 + depth * 14 }}
              draggable={!layer.locked}
              onDragStart={(e) => {
                e.stopPropagation();
                e.dataTransfer.effectAllowed = "move";
                e.dataTransfer.setData("text/layer-id", layer.id);
                setDragId(layer.id);
              }}
              onDragEnd={resetDrag}
              onDragOver={(e) => {
                if (!dragId || dragId === layer.id) return;
                e.preventDefault();
                e.stopPropagation();
                e.dataTransfer.dropEffect = "move";
                const r = e.currentTarget.getBoundingClientRect();
                const y = e.clientY - r.top;
                // 组合行中间 40% 区域 = 放进组合；上下边缘 = 前后排序
                const gy = r.height * 0.3;
                const pos: DropPos =
                  isGroup && y > gy && y < r.height - gy ? "inside" : y < r.height / 2 ? "above" : "below";
                if (drop?.id !== layer.id || drop.pos !== pos) setDrop({ id: layer.id, pos });
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) {
                  setDrop((d) => (d?.id === layer.id ? null : d));
                }
              }}
              onDrop={(e) => {
                e.preventDefault();
                e.stopPropagation();
                const id = e.dataTransfer.getData("text/layer-id") || dragId;
                const pos = drop?.id === layer.id ? drop.pos : null;
                resetDrag();
                if (id && pos && id !== layer.id) dropLayer(id, layer.id, pos);
              }}
              onDoubleClick={(e) => {
                e.stopPropagation();
                let name = layer.name || layer.type;
                modal.confirm({
                  title: "重命名图层",
                  icon: null,
                  content: <Input defaultValue={layer.name} onChange={(ev) => (name = ev.target.value)} />,
                  okText: "保存",
                  onOk: () => renameLayer(layer.id, name),
                });
              }}
              onClick={(e) => {
                if (e.shiftKey) {
                  const cur = useEditor.getState().selectedIds;
                  select(cur.includes(layer.id) ? cur.filter((x) => x !== layer.id) : [...cur, layer.id]);
                } else {
                  select([layer.id]);
                }
              }}
              title={layer.name || layer.type}
            >
              <span
                style={{ width: 12, color: "#8f959e", flex: "0 0 12px", cursor: isGroup ? "pointer" : "default" }}
                onClick={(e) => {
                  e.stopPropagation();
                  if (isGroup) toggle(layer.id);
                }}
              >
                {isGroup ? isCollapsed ? <CaretRightOutlined /> : <CaretDownOutlined /> : null}
              </span>
              <span style={{ width: 14, color: "#8f959e", flex: "0 0 14px", textAlign: "center" }}>
                {ICON[layer.type] || "•"}
              </span>
              <span className="name">{layer.name || layer.type}</span>
              <button
                style={{ background: "transparent", border: 0, cursor: "pointer", color: "#8f959e", padding: 0 }}
                title="定位到画布"
                onClick={(e) => {
                  e.stopPropagation();
                  select([layer.id]);
                  locateLayer(layer.id);
                }}
              >
                <AimOutlined style={{ fontSize: 11 }} />
              </button>
              <button
                style={{ background: "transparent", border: 0, cursor: "pointer", color: "#8f959e" }}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleLayerFlag(layer.id, "visible");
                }}
                title={layer.visible === false ? "显示" : "隐藏"}
              >
                {layer.visible === false ? "🙈" : "👁"}
              </button>
              <button
                style={{ background: "transparent", border: 0, cursor: "pointer", color: "#8f959e" }}
                onClick={(e) => {
                  e.stopPropagation();
                  toggleLayerFlag(layer.id, "locked");
                }}
                title={layer.locked ? "解锁" : "锁定"}
              >
                {layer.locked ? "🔒" : "🔓"}
              </button>
            </div>
          );
        })}
        <div
          className={`layer-drop-tail${dragId ? " active" : ""}`}
          onDragOver={(e) => {
            if (!dragId) return;
            e.preventDefault();
            e.dataTransfer.dropEffect = "move";
            setDrop({ id: "__tail__", pos: "below" });
          }}
          onDrop={(e) => {
            e.preventDefault();
            const id = e.dataTransfer.getData("text/layer-id") || dragId;
            resetDrag();
            if (!id) return;
            // 放到最底层：找根层里 z 最小、且不是自己的元素
            const lowest = [...page.layers].sort((a, b) => (a.zIndex || 0) - (b.zIndex || 0)).find((l) => l.id !== id);
            if (lowest) dropLayer(id, lowest.id, "below");
          }}
        >
          {dragId ? "松手 → 移到最底层" : ""}
        </div>
      </div>

      <div style={{ fontSize: 11, color: "#8f959e", marginTop: 8, lineHeight: 1.6 }}>
        拖动图层可调整上下顺序；拖到「组合」行中间可放进组合
      </div>

      {selectedIds.length === 1 && rows.find((r) => r.layer.id === selectedIds[0])?.parent && (
        <div style={{ fontSize: 11, color: "#8f959e", marginTop: 8, lineHeight: 1.6 }}>
          当前是组合内的元素，点上方父级「组合」可整组操作
        </div>
      )}
    </div>
  );
}
