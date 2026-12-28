import { useEffect, useMemo, useState } from "react";
import { Button, ColorPicker, Divider, Input, InputNumber, Modal, Select, Slider, Tooltip, Upload, App } from "antd";
import {
  BgColorsOutlined,
  CopyOutlined,
  DeleteOutlined,
  UploadOutlined,
  VideoCameraOutlined,
} from "@ant-design/icons";
import type { AssetRef, GlobalAsset, Layer, PageBackground } from "../types";
import { findLayerRef, useEditor } from "../store";
import { buildLinearGradient, parseLinearGradient, safeColor } from "../sanitize";
import LayerTree from "./LayerTree";
import { ANIM_LIST } from "../data/animations";
import { allFonts } from "../data/fonts";
import { htmlToText, textToHtml } from "../text-content";
import { setTextHtmlTx, fitTextHeight, fitTextBox, resizeLayer, resizeTextWidth, alignSelected, setLayerAsPageBackground, batchDelays } from "../actions";
import { runtimeAssetUrl, builtinUrl } from "../assets";
import { putAsset } from "../db";
import { uploadImageToWork, uploadAudioToWork, workAudioAssets, deleteWorkAsset } from "../assets-library";
import { copyGlobalToCurrentWork, ensureGlobalAssets, getGlobalAssets } from "../assets-global";
import {
  applyAnimationToPage,
  applyToAllPages,
  deleteSelected,
  duplicateSelected,
  groupSelected,
  reorder,
  staggerDelays,
  toggleLayerFlag,
  ungroupSelected,
  updateAnimation,
  updateImage,
  updateLayer,
  updatePageSettings,
  updateShape,
  updateText,
  updateWorkSettings,
} from "../actions";
import { uid } from "../store";
import { assetExt } from "../assets";

function Row({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="st-row">
      <div className="st-row-label">{label}</div>
      {children}
    </div>
  );
}

/** 颜色/渐变选择：纯色时是原来的 ColorPicker，点「渐变」切换成起止色 + 角度 */
function PaintPicker({
  value,
  fallback,
  onChange,
}: {
  value: string;
  fallback: string;
  onChange: (v: string) => void;
}) {
  const parsed = parseLinearGradient(value);
  if (!parsed) {
    const solid = safeColor(value, fallback);
    return (
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <ColorPicker value={solid} showText onChange={(c) => onChange(c.toRgbString())} />
        <Button
          size="small"
          type="link"
          style={{ padding: 0, height: 20 }}
          onClick={() =>
            onChange(
              buildLinearGradient(180, [
                { color: solid, pos: 0 },
                { color: "#ffffff", pos: 100 },
              ])
            )
          }
        >
          渐变
        </Button>
      </div>
    );
  }
  const stops = parsed.stops;
  const first = stops[0]?.color || "#ffffff";
  const last = stops[stops.length - 1]?.color || "#ffffff";
  const set = (c1: string, c2: string, angle: number) =>
    onChange(
      buildLinearGradient(angle, [
        { color: c1, pos: 0 },
        { color: c2, pos: 100 },
      ])
    );
  return (
    <div style={{ display: "flex", flexDirection: "column", gap: 4, flex: 1 }}>
      <div style={{ display: "flex", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
        <ColorPicker size="small" value={first} onChange={(c) => set(c.toRgbString(), last, parsed.angle)} />
        <span style={{ color: "#8f959e" }}>→</span>
        <ColorPicker size="small" value={last} onChange={(c) => set(first, c.toRgbString(), parsed.angle)} />
        <InputNumber
          size="small"
          min={0}
          max={360}
          step={15}
          addonAfter="°"
          value={Math.round(parsed.angle)}
          onChange={(v) => set(first, last, Number.isFinite(Number(v)) ? Number(v) : 180)}
          style={{ width: 96 }}
        />
      </div>
      <Button
        size="small"
        type="link"
        style={{ padding: 0, height: 18, alignSelf: "flex-start" }}
        onClick={() => onChange(safeColor(first, fallback))}
      >
        切回纯色
      </Button>
    </div>
  );
}

function Section({ title, extra, children }: { title: React.ReactNode; extra?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="st-prop">
      <div className="st-prop-title">
        <span>{title}</span>
        {extra}
      </div>
      {children}
    </div>
  );
}

export default function Inspector({ localUrls }: { localUrls: Record<string, string> }) {
  const work = useEditor((s) => s.work);
  const pageIndex = useEditor((s) => s.pageIndex);
  const selectedIds = useEditor((s) => s.selectedIds);
  const { message } = App.useApp();

  const page = work?.pages[pageIndex] || null;
  // 递归查找选中图层，确保点击组合内子元素时也能在右栏正常编辑属性（含父级面包屑）
  const selected = page
    ? selectedIds.map((id) => findLayerRef(page, id)?.layer).filter((l): l is Layer => !!l)
    : [];
  const single: Layer | null = selected.length === 1 ? selected[0] : null;

  if (!work || !page) return null;

  return (
    <div className="st-right">
      {single ? (
        <ElementProps layer={single} localUrls={localUrls} />
      ) : selected.length > 1 ? (
        <Section title={`已选中 ${selected.length} 个元素`}>
          <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
            <Button size="small" onClick={() => groupSelected()}>
              成组
            </Button>
            <Button size="small" icon={<CopyOutlined />} onClick={() => duplicateSelected()}>
              复制
            </Button>
            <Button size="small" danger icon={<DeleteOutlined />} onClick={() => deleteSelected()}>
              删除
            </Button>
          </div>
        </Section>
      ) : (
        <PageSettings localUrls={localUrls} />
      )}

      <LayerTree />
    </div>
  );
}

// ── 页面设置 ────────────────────────────────────────────────
function PageSettings({ localUrls }: { localUrls: Record<string, string> }) {
  const { message } = App.useApp();
  const work = useEditor((s) => s.work)!;
  const pageIndex = useEditor((s) => s.pageIndex);
  const page = work.pages[pageIndex];

  const bg: PageBackground = page.background || { color: "#ffffff" };

  // 音乐：本作品音频 + 通用素材里的音频（选中后复制进本作品）
  const audioAssets = workAudioAssets(work);
  const [globalAudio, setGlobalAudio] = useState<GlobalAsset[]>([]);
  useEffect(() => {
    (async () => {
      await ensureGlobalAssets();
      const list = await getGlobalAssets();
      setGlobalAudio(list.filter((a) => a.kind === "audio"));
    })();
  }, []);
  const musicValue = !work.music
    ? "none"
    : work.music.kind === "builtin"
    ? `builtin:${work.music.path}`
    : `local:${work.music.id}`;

  return (
    <>
      <Section title={`第 ${pageIndex + 1} 页 · 页面设置`}>
        <Row label="背景色">
          <PaintPicker
            value={bg.color}
            fallback="#ffffff"
            onChange={(v) => updatePageSettings({ background: { ...bg, color: v } })}
          />
        </Row>
        <Row label="背景图">
          <div style={{ display: "flex", gap: 6, alignItems: "center", flex: 1 }}>
            {bg.image ? (
              <img
                src={runtimeAssetUrl(bg.image, localUrls)}
                alt=""
                style={{ width: 40, height: 40, objectFit: "cover", borderRadius: 4, border: "1px solid #e6e8eb" }}
              />
            ) : (
              <span style={{ fontSize: 12, color: "#8f959e" }}>无</span>
            )}
            <Upload
              showUploadList={false}
              accept="image/*"
              beforeUpload={async (file) => {
                const { ref } = await uploadImageToWork(file as File);
                updatePageSettings({ background: { ...bg, image: ref } });
                return false;
              }}
            >
              <Button size="small" icon={<UploadOutlined />}>
                上传
              </Button>
            </Upload>
            {bg.image && (
              <Button
                size="small"
                onClick={() => updatePageSettings({ background: { color: bg.color } })}
              >
                移除
              </Button>
            )}
          </div>
        </Row>
        <Row label="音乐">
          <Select
            size="small"
            value={musicValue}
            onChange={async (v) => {
              if (v === "none") updateWorkSettings({ music: undefined });
              else if (v.startsWith("builtin:")) updateWorkSettings({ music: { kind: "builtin", path: v.slice(8) } });
              else if (v.startsWith("local:")) {
                const id = v.slice(6);
                const a = audioAssets.find((x) => x.id === id);
                updateWorkSettings({ music: { kind: "local", id, name: a?.name } });
              } else if (v.startsWith("global:")) {
                // 通用音乐：复制一份进本作品再使用（不是引用）
                const meta = await copyGlobalToCurrentWork(v.slice(7));
                if (!meta) {
                  message.warning("这个音频文件缺失，无法使用");
                  return;
                }
                updateWorkSettings({ music: { kind: "local", id: meta.id, name: meta.name } });
                message.success("已复制到本作品音乐");
              }
            }}
            options={[
              { value: "none", label: "无背景音乐" },
              ...(audioAssets.length
                ? [
                    {
                      label: "本作品音乐",
                      options: audioAssets.map((a) => ({ value: `local:${a.id}`, label: a.name || "未命名音频" })),
                    },
                  ]
                : []),
              ...(globalAudio.length
                ? [
                    {
                      label: "通用音乐（选择后复制到本作品）",
                      options: globalAudio.map((a) => ({ value: `global:${a.id}`, label: a.name })),
                    },
                  ]
                : []),
            ]}
            style={{ flex: 1 }}
          />
        </Row>
        <div style={{ display: "flex", gap: 6, marginBottom: 8 }}>
          <Upload
            showUploadList={false}
            accept="audio/*"
            beforeUpload={async (file) => {
              const ref = await uploadAudioToWork(file as File);
              updateWorkSettings({ music: ref });
              message.success("已上传并设为背景音乐");
              return false;
            }}
          >
            <Button size="small" icon={<UploadOutlined />} style={{ flex: 1 }}>
              上传音乐到本作品
            </Button>
          </Upload>
          {work.music?.kind === "local" && (
            <Button
              size="small"
              danger
              onClick={async () => {
                const id = (work.music as any).id as string;
                updateWorkSettings({ music: undefined });
                const r = await deleteWorkAsset(id);
                if (!r.ok) message.warning("这条音乐还在别处使用");
                else message.success("已从本作品音乐库移除");
              }}
            >
              移除
            </Button>
          )}
        </div>
        <Button size="small" block icon={<BgColorsOutlined />} onClick={() => applyToAllPages({ color: bg.color })}>
          背景色应用到全部页面
        </Button>
      </Section>
    </>
  );
}

// ── 元素属性 ────────────────────────────────────────────────
function ElementProps({ layer, localUrls }: { layer: Layer; localUrls: Record<string, string> }) {
  const { modal } = App.useApp();
  const page = useEditor((s) => s.work!.pages[s.pageIndex]);
  const ref = findLayerRef(page, layer.id);
  const parent = ref?.parent || null;

  const [delayOpen, setDelayOpen] = useState(false);
  const [delayStart, setDelayStart] = useState(0);
  const [delayStep, setDelayStep] = useState(150);
  const openDelayModal = () => setDelayOpen(true);
  const anim = layer.animation || { type: "none" as const, delay: 0, duration: 800, easing: "ease-out" as const };

  return (
    <>
      <Modal
        title="批量设置延迟"
        open={delayOpen}
        onCancel={() => setDelayOpen(false)}
        okText="应用"
        onOk={() => {
          batchDelays(delayStart, delayStep);
          setDelayOpen(false);
        }}
        getContainer={false}
      >
        <div style={{ display: "grid", gap: 12, marginTop: 6 }}>
          <div>
            <div style={{ fontSize: 12, color: "#646a73", marginBottom: 4 }}>起始延迟（ms）</div>
            <InputNumber min={0} step={100} value={delayStart} onChange={(v) => setDelayStart(Number(v) || 0)} style={{ width: "100%" }} />
          </div>
          <div>
            <div style={{ fontSize: 12, color: "#646a73", marginBottom: 4 }}>每层递增量（ms）</div>
            <InputNumber min={0} step={50} value={delayStep} onChange={(v) => setDelayStep(Number(v) || 0)} style={{ width: "100%" }} />
          </div>
          <div style={{ fontSize: 12, color: "#8f959e" }}>按图层顺序（从下到上）依次递增，覆盖本页所有元素</div>
        </div>
      </Modal>
      {parent && (
        <div className="st-prop" style={{ paddingBottom: 0 }}>
          <div style={{ fontSize: 12, color: "#8f959e", display: "flex", alignItems: "center", gap: 6 }}>
            <span>组合内元素 · 父级「{parent.name || "组合"}」</span>
            <Button size="small" type="link" onClick={() => useEditor.getState().select([parent.id])}>
              选中组合
            </Button>
          </div>
        </div>
      )}
      <Section
        title={
          <span>
            {TYPE_LABEL[layer.type]} · {layer.name}
          </span>
        }
      >
        <div style={{ display: "flex", gap: 6, flexWrap: "wrap" }}>
          <Button size="small" onClick={() => reorder(layer.id, "up")}>
            上移
          </Button>
          <Button size="small" onClick={() => reorder(layer.id, "down")}>
            下移
          </Button>
          <Button size="small" onClick={() => reorder(layer.id, "top")} title="移到最上层">
            置顶
          </Button>
          <Button size="small" onClick={() => reorder(layer.id, "bottom")} title="移到最底层">
            置底
          </Button>
          <Button size="small" onClick={() => duplicateSelected()}>
            复制
          </Button>
          {layer.type === "group" && (
            <Button size="small" onClick={() => ungroupSelected()}>
              解组
            </Button>
          )}
          <Button size="small" danger onClick={() => deleteSelected()}>
            删除
          </Button>
        </div>
      </Section>

      <Section title="位置与大小">
        <div className="st-4grid">
          <InputNumber
            size="small"
            addonBefore="X"
            value={Math.round(layer.x)}
            onChange={(v) => updateLayer(layer.id, { x: Number(v) || 0 })}
          />
          <InputNumber
            size="small"
            addonBefore="Y"
            value={Math.round(layer.y)}
            onChange={(v) => updateLayer(layer.id, { y: Number(v) || 0 })}
          />
          <InputNumber
            size="small"
            addonBefore="宽"
            value={Math.round(layer.width)}
            onChange={(v) => {
              const w = Math.max(1, Number(v) || 1);
              if (layer.type === "image") {
                if (layer.image?.lockAspect !== false) {
                  resizeLayer(layer.id, w, Math.round((w / Math.max(1, layer.width)) * layer.height));
                } else {
                  resizeLayer(layer.id, w, layer.height);
                }
              } else if (layer.type === "group") {
                resizeLayer(layer.id, w, layer.height);
              } else if (layer.type === "text") {
                resizeTextWidth(layer.id, w);
              } else {
                updateLayer(layer.id, { width: w });
              }
            }}
          />
          <InputNumber
            size="small"
            addonBefore="高"
            value={Math.round(layer.height)}
            onChange={(v) => {
              const h = Math.max(1, Number(v) || 1);
              if (layer.type === "image") {
                if (layer.image?.lockAspect !== false) {
                  resizeLayer(layer.id, Math.round((h / Math.max(1, layer.height)) * layer.width), h);
                } else {
                  resizeLayer(layer.id, layer.width, h);
                }
              } else if (layer.type === "group") {
                resizeLayer(layer.id, layer.width, h);
              } else {
                updateLayer(layer.id, { height: h });
              }
            }}
          />
        </div>
        <Row label="旋转">
          <InputNumber
            size="small"
            min={-360}
            max={360}
            step={1}
            addonAfter="°"
            value={Math.round(Number(layer.rotation) || 0)}
            onChange={(v) => updateLayer(layer.id, { rotation: Number.isFinite(Number(v)) ? Number(v) : 0 })}
          />
        </Row>
        <Row label="层级">
          <InputNumber
            size="small"
            value={layer.zIndex}
            onChange={(v) => updateLayer(layer.id, { zIndex: Number.isFinite(Number(v)) ? Number(v) : 1 })}
          />
        </Row>
        <Row label="透明度">
          <Slider
            min={0}
            max={100}
            value={Math.round((layer.opacity ?? 1) * 100)}
            onChange={(v) => updateLayer(layer.id, { opacity: v / 100 })}
            style={{ flex: 1 }}
          />
        </Row>
        <Row label="锁定">
          <Button size="small" onClick={() => toggleLayerFlag(layer.id, "locked")}>
            {layer.locked ? "已锁定" : "未锁定"}
          </Button>
        </Row>
        <div className="st-prop-title" style={{ marginTop: 6 }}>
          <span>对齐（相对画布）</span>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "repeat(3, 1fr)", gap: 6 }}>
          <Button size="small" onClick={() => alignSelected("left")}>左</Button>
          <Button size="small" onClick={() => alignSelected("hcenter")}>水平居中</Button>
          <Button size="small" onClick={() => alignSelected("right")}>右</Button>
          <Button size="small" onClick={() => alignSelected("top")}>顶</Button>
          <Button size="small" onClick={() => alignSelected("vcenter")}>垂直居中</Button>
          <Button size="small" onClick={() => alignSelected("bottom")}>底</Button>
        </div>
      </Section>

      {layer.type === "text" && layer.text && <TextPropsPanel layer={layer} />}
      {layer.type === "image" && layer.image && <ImagePropsPanel layer={layer} localUrls={localUrls} />}
      {layer.type === "shape" && layer.shape && <ShapePropsPanel layer={layer} />}

      <Section title="入场动画">
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, marginBottom: 10 }}>
          {ANIM_LIST.map((a) => {
            const active = anim.type === a.type;
            return (
              <button
                key={a.type}
                onClick={() => updateAnimation(layer.id, { type: a.type })}
                style={{
                  height: 34,
                  borderRadius: 6,
                  cursor: "pointer",
                  fontSize: 12,
                  border: `1px solid ${active ? "#2563eb" : "#e6e8eb"}`,
                  background: active ? "#eef2ff" : "#fff",
                  color: active ? "#2563eb" : "#1f2329",
                }}
              >
                {a.label}
              </button>
            );
          })}
        </div>
        <Row label="延迟">
          <InputNumber
            size="small"
            min={0}
            step={100}
            addonAfter="ms"
            value={anim.delay}
            onChange={(v) => updateAnimation(layer.id, { delay: Number(v) || 0 })}
          />
        </Row>
        <Row label="时长">
          <InputNumber
            size="small"
            min={100}
            step={100}
            addonAfter="ms"
            value={anim.duration}
            onChange={(v) => updateAnimation(layer.id, { duration: Number(v) || 800 })}
          />
        </Row>
        <Row label="缓动">
          <Select
            size="small"
            value={anim.easing}
            onChange={(v) => updateAnimation(layer.id, { easing: v })}
            options={[
              { value: "linear", label: "匀速" },
              { value: "ease", label: "平滑" },
              { value: "ease-in", label: "缓入（渐快）" },
              { value: "ease-out", label: "缓出（渐慢）" },
              { value: "ease-in-out", label: "缓入缓出" },
            ]}
          />
        </Row>
        <div style={{ display: "flex", gap: 6 }}>
          <Button size="small" onClick={() => applyAnimationToPage(layer.id)}>
            应用到本页全部
          </Button>
          <Button size="small" onClick={() => openDelayModal()}>
            批量延迟…
          </Button>
        </div>
      </Section>
    </>
  );
}

const TYPE_LABEL: Record<string, string> = {
  text: "文本",
  image: "图片",
  shape: "形状",
  group: "组合",
};

/** 内容编辑：默认纯文本（一行一段），可切到源码模式看 HTML */
function TextContentEditor({ layerId, html }: { layerId: string; html: string }) {
  const [source, setSource] = useState(false);
  return (
    <div className="st-prop">
      <div className="st-prop-title">
        <span>内容</span>
        <span>
          <Button size="small" type="link" onClick={() => fitTextBox(layerId)}>
            适应内容
          </Button>
          <Button size="small" type="link" onClick={() => setSource((v) => !v)}>
            {source ? "文字模式" : "源码"}
          </Button>
        </span>
      </div>
      {source ? (
        <Input.TextArea
          value={html}
          autoSize={{ minRows: 3, maxRows: 8 }}
          onFocus={() => useEditor.getState().beginTx()}
          onBlur={() => useEditor.getState().endTx()}
          onChange={(e) => setTextHtmlTx(layerId, e.target.value)}
          style={{ fontSize: 12, fontFamily: "monospace" }}
        />
      ) : (
        <Input.TextArea
          value={htmlToText(html)}
          autoSize={{ minRows: 3, maxRows: 8 }}
          placeholder="输入文字，回车换行"
          onFocus={() => useEditor.getState().beginTx()}
          onBlur={() => useEditor.getState().endTx()}
          onChange={(e) => setTextHtmlTx(layerId, textToHtml(e.target.value))}
          style={{ fontSize: 13 }}
        />
      )}
    </div>
  );
}

function TextPropsPanel({ layer }: { layer: Layer }) {
  const t = layer.text!;

  return (
    <>
      <TextContentEditor layerId={layer.id} html={t.html} />
      <Section title="文字样式">
      <Row label="字体">
        <Select
          size="small"
          value={t.fontKey}
          onChange={(v) => updateText(layer.id, { fontKey: v })}
          options={allFonts().map((f) => ({ value: f.key, label: f.name }))}
        />
      </Row>
      <Row label="字号">
        <InputNumber
          size="small"
          min={8}
          max={200}
          value={t.fontSize}
          onChange={(v) => updateText(layer.id, { fontSize: Number(v) || 16 })}
        />
      </Row>
      <Row label="行高">
        <InputNumber
          size="small"
          min={0.8}
          max={4}
          step={0.1}
          value={t.lineHeight}
          onChange={(v) => updateText(layer.id, { lineHeight: Number(v) || 1 })}
        />
      </Row>
      <Row label="字距">
        <InputNumber
          size="small"
          min={-20}
          max={100}
          step={1}
          addonAfter="%"
          value={t.letterSpacing}
          onChange={(v) => updateText(layer.id, { letterSpacing: Number(v) || 0 })}
        />
      </Row>
      <Row label="颜色">
        <PaintPicker
          value={t.color}
          fallback="rgba(31,35,41,1)"
          onChange={(v) => updateText(layer.id, { color: v })}
        />
      </Row>
      <Row label="对齐">
        <Select
          size="small"
          value={t.align}
          onChange={(v) => updateText(layer.id, { align: v })}
          options={[
            { value: "left", label: "左对齐" },
            { value: "center", label: "居中" },
            { value: "right", label: "右对齐" },
            { value: "justify", label: "两端对齐" },
          ]}
        />
      </Row>
      <Row label="字重">
        <Select
          size="small"
          value={t.weight}
          onChange={(v) => updateText(layer.id, { weight: v })}
          options={[
            { value: "normal", label: "常规" },
            { value: "bold", label: "加粗" },
          ]}
        />
      </Row>
      </Section>
    </>
  );
}

function ImagePropsPanel({ layer, localUrls }: { layer: Layer; localUrls: Record<string, string> }) {
  const { modal } = App.useApp();
  const img = layer.image!;
  const url = runtimeAssetUrl(img.src, localUrls);
  return (
    <Section title="图片">
      <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
        <img
          src={url}
          alt=""
          style={{ width: 64, height: 64, objectFit: "contain", background: "#f6f8fa", borderRadius: 6, border: "1px solid #e6e8eb" }}
        />
        <div style={{ display: "flex", flexDirection: "column", gap: 6, flex: 1 }}>
          <Upload
            showUploadList={false}
            accept="image/*"
            beforeUpload={async (file) => {
              const f = file as File;
              const { ref, w, h } = await uploadImageToWork(f);
              const width = 200;
              const height = Math.round((width / w) * h);
              updateImage(layer.id, {
                src: ref,
                baseW: width,
                baseH: height,
                crop: { left: 0, top: 0, width, height },
              });
              updateLayer(layer.id, { width, height });
              return false;
            }}
          >
            <Button size="small" icon={<UploadOutlined />}>
              替换图片
            </Button>
          </Upload>
          <Button
            size="small"
            onClick={() => {
              modal.confirm({
                title: "设为整页背景？",
                content: "会铺满整页并从图层中移除（可在页面设置里换掉/移除）。",
                okText: "设为背景",
                onOk: () => setLayerAsPageBackground(layer.id),
              });
            }}
          >
            设为页面背景
          </Button>
        </div>
      </div>
      <Row label="比例">
        <Button
          size="small"
          type={img.lockAspect === false ? "default" : "primary"}
          onClick={() => updateImage(layer.id, { lockAspect: img.lockAspect === false })}
        >
          {img.lockAspect === false ? "已解锁（可自由拉伸）" : "已锁定（等比缩放）"}
        </Button>
      </Row>
      <Row label="圆角">
        <InputNumber
          size="small"
          min={0}
          value={img.radius}
          onChange={(v) => updateImage(layer.id, { radius: Number(v) || 0 })}
        />
      </Row>
      <div className="st-prop-title" style={{ marginTop: 6 }}>
        <span>裁切（left / top / 宽 / 高）</span>
      </div>
      <div className="st-4grid">
        <InputNumber
          size="small"
          value={Math.round(img.crop.left)}
          onChange={(v) => updateImage(layer.id, { crop: { ...img.crop, left: Number(v) || 0 } })}
        />
        <InputNumber
          size="small"
          value={Math.round(img.crop.top)}
          onChange={(v) => updateImage(layer.id, { crop: { ...img.crop, top: Number(v) || 0 } })}
        />
        <InputNumber
          size="small"
          value={Math.round(img.crop.width)}
          onChange={(v) => updateImage(layer.id, { crop: { ...img.crop, width: Number(v) || 1 } })}
        />
        <InputNumber
          size="small"
          value={Math.round(img.crop.height)}
          onChange={(v) => updateImage(layer.id, { crop: { ...img.crop, height: Number(v) || 1 } })}
        />
      </div>
      <div className="st-prop-title" style={{ marginTop: 8 }}>
        <span>原图完整尺寸（缩放基准）</span>
      </div>
      <div className="st-4grid">
        <InputNumber
          size="small"
          min={1}
          addonBefore="宽"
          value={Math.round(img.baseW * 100) / 100}
          onChange={(v) => updateImage(layer.id, { baseW: Math.max(1, Number(v) || 1) })}
        />
        <InputNumber
          size="small"
          min={1}
          addonBefore="高"
          value={Math.round(img.baseH * 100) / 100}
          onChange={(v) => updateImage(layer.id, { baseH: Math.max(1, Number(v) || 1) })}
        />
      </div>
    </Section>
  );
}

function ShapePropsPanel({ layer }: { layer: Layer }) {
  const s = layer.shape!;
  return (
    <Section title="形状">
      <Row label="填充">
        <PaintPicker
          value={s.fill || "#ffffff"}
          fallback="#ffffff"
          onChange={(v) => updateShape(layer.id, { fill: v })}
        />
      </Row>
      <Row label="描边">
        <ColorPicker value={s.border} showText onChange={(c) => updateShape(layer.id, { border: c.toRgbString() })} />
      </Row>
      <Row label="描边宽">
        <InputNumber
          size="small"
          min={0}
          value={s.borderWidth}
          onChange={(v) => updateShape(layer.id, { borderWidth: Number(v) || 0 })}
        />
      </Row>
      <Row label="圆角">
        <InputNumber
          size="small"
          min={0}
          value={s.radius}
          onChange={(v) => updateShape(layer.id, { radius: Number(v) || 0 })}
        />
      </Row>
    </Section>
  );
}
