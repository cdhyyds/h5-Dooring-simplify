import { useEffect, useState } from "react";
import { App, Button, Spin } from "antd";
import { ArrowLeftOutlined, ExportOutlined } from "@ant-design/icons";
import type { Work } from "../types";
import { getWork } from "../db";
import { buildPreviewHtml } from "../render/build";
import { navigate } from "../App";
import { exportWorkZip } from "../render/exportZip";

export default function Preview({ id }: { id: string }) {
  const { message } = App.useApp();
  const [html, setHtml] = useState("");
  const [work, setWork] = useState<Work | null>(null);
  const [err, setErr] = useState("");

  useEffect(() => {
    let alive = true;
    (async () => {
      const w = await getWork<Work>(id);
      if (!alive) return;
      if (!w) {
        navigate("/");
        return;
      }
      setWork(w);
      try {
        setHtml(await buildPreviewHtml(w));
      } catch (e: any) {
        setErr(e?.message || "预览生成失败");
      }
    })();
    return () => {
      alive = false;
    };
  }, [id]);

  if (err) return <div style={{ padding: 40, color: "#e5484d" }}>{err}</div>;
  if (!html) {
    return (
      <div style={{ height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}>
        <Spin />
      </div>
    );
  }

  return (
    <div className="pv-root">
      <div className="pv-bar">
        <Button size="small" icon={<ArrowLeftOutlined />} onClick={() => navigate(`/studio/${id}`)}>
          返回编辑
        </Button>
        <Button
          size="small"
          type="primary"
          icon={<ExportOutlined />}
          onClick={async () => {
            if (!work) return;
            const saved = await exportWorkZip(work);
            if (saved) message.success(`已保存到 ${saved}`);
          }}
        >
          导出 ZIP
        </Button>
      </div>
      <iframe className="pv-frame" srcDoc={html} title="预览" allow="autoplay" />
    </div>
  );
}
