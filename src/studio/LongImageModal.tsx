import { useEffect, useMemo, useRef, useState } from "react";
import { App, Button, InputNumber, Modal, Segmented, Spin } from "antd";
import type { Work } from "../types";
import { runtimeAssetUrl } from "../assets";
import { renderLongImageBlob, type LongImageFormat } from "../render/longImage";
import { saveBlob } from "../render/exportZip";

export default function LongImageModal({
  open,
  onClose,
  work,
  localUrls,
}: {
  open: boolean;
  onClose: () => void;
  work: Work;
  localUrls: Record<string, string>;
}) {
  const { message } = App.useApp();
  const [gap, setGap] = useState(0);
  const [scale, setScale] = useState<1 | 2>(1);
  const [format, setFormat] = useState<LongImageFormat>("png");
  const [preview, setPreview] = useState<{ url: string; width: number; height: number } | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState("");
  const [exporting, setExporting] = useState(false);
  const urlRef = useRef("");

  const resolveUrl = useMemo(() => (ref: any) => runtimeAssetUrl(ref, localUrls), [localUrls]);

  useEffect(() => {
    if (!open) {
      if (urlRef.current) {
        URL.revokeObjectURL(urlRef.current);
        urlRef.current = "";
      }
      setPreview(null);
      setErr("");
      return;
    }
    let cancelled = false;
    setBusy(true);
    setErr("");
    const timer = setTimeout(async () => {
      try {
        const { blob, width, height } = await renderLongImageBlob(work, resolveUrl, { scale, gap, format });
        if (cancelled) return;
        if (urlRef.current) URL.revokeObjectURL(urlRef.current);
        const url = URL.createObjectURL(blob);
        urlRef.current = url;
        setPreview({ url, width, height });
      } catch (e: any) {
        if (!cancelled) setErr(e?.message || "预览生成失败");
      } finally {
        if (!cancelled) setBusy(false);
      }
    }, 100);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [open, work, resolveUrl, scale, gap, format]);

  useEffect(() => {
    return () => {
      if (urlRef.current) URL.revokeObjectURL(urlRef.current);
    };
  }, []);

  const doExport = async () => {
    setExporting(true);
    try {
      const { blob } = await renderLongImageBlob(work, resolveUrl, { scale, gap, format });
      const ext = format === "jpeg" ? "jpg" : "png";
      const name = `${(work.name || "h5").replace(/[\\/:*?"<>|]/g, "_")}-长图.${ext}`;
      const saved = await saveBlob(blob, name);
      if (saved) message.success(`已保存到 ${saved}`);
      else message.success(`长图已导出（${ext.toUpperCase()}）`);
      onClose();
    } catch (e: any) {
      message.error(e?.message || "导出长图失败");
    } finally {
      setExporting(false);
    }
  };

  const pages = work.pages.length;
  const estH = Math.round((work.canvas.height * pages + gap * Math.max(0, pages - 1)) * scale);
  const estW = Math.round(work.canvas.width * scale);

  return (
    <Modal
      title="导出长图"
      open={open}
      onCancel={onClose}
      width={760}
      footer={
        <div style={{ display: "flex", justifyContent: "flex-end", gap: 8 }}>
          <Button onClick={onClose}>取消</Button>
          <Button type="primary" loading={exporting} disabled={busy || !!err} onClick={doExport}>
            导出长图
          </Button>
        </div>
      }
    >
      <div style={{ display: "grid", gridTemplateColumns: "1fr 260px", gap: 16 }}>
        <div
          style={{
            background: "#f5f6f8",
            borderRadius: 8,
            border: "1px solid #e6e8eb",
            height: 460,
            overflow: "auto",
            display: "flex",
            justifyContent: "center",
            alignItems: "flex-start",
            padding: 12,
          }}
        >
          {err ? (
            <div style={{ color: "#e5484d", fontSize: 12, padding: 24 }}>{err}</div>
          ) : busy && !preview ? (
            <div style={{ padding: 80 }}>
              <Spin />
            </div>
          ) : preview ? (
            <img
              src={preview.url}
              alt="长图预览"
              style={{ width: "auto", maxWidth: "100%", display: "block", boxShadow: "0 2px 12px rgba(0,0,0,.12)" }}
            />
          ) : null}
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 14, fontSize: 12 }}>
          <div>
            <div style={{ color: "#646a73", marginBottom: 6 }}>页间距</div>
            <InputNumber
              min={0}
              max={120}
              step={4}
              value={gap}
              onChange={(v) => setGap(Math.max(0, Number(v) || 0))}
              addonAfter="px"
              style={{ width: "100%" }}
            />
            <div style={{ color: "#8f959e", marginTop: 4 }}>0 为无缝拼接</div>
          </div>
          <div>
            <div style={{ color: "#646a73", marginBottom: 6 }}>倍率</div>
            <Segmented
              block
              value={String(scale)}
              onChange={(v) => setScale(v === "2" ? 2 : 1)}
              options={[
                { label: "1x（原尺寸）", value: "1" },
                { label: "2x（高清）", value: "2" },
              ]}
            />
          </div>
          <div>
            <div style={{ color: "#646a73", marginBottom: 6 }}>格式</div>
            <Segmented
              block
              value={format}
              onChange={(v) => setFormat(v as LongImageFormat)}
              options={[
                { label: "PNG（透明/无损）", value: "png" },
                { label: "JPG（体积小）", value: "jpeg" },
              ]}
            />
          </div>
          <div style={{ color: "#646a73", lineHeight: 1.8 }}>
            共 {pages} 页（已按顺序竖向拼接）
            <br />
            输出尺寸：{estW} × {estH} px
            <br />
            仅包含静态最终画面（不含动画）
          </div>
        </div>
      </div>
    </Modal>
  );
}
