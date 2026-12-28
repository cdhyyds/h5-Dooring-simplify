import React from "react";
import { Alert, App, Button, Empty, Input, Modal, Segmented, Select, Spin, Switch, Upload } from "antd";
import {
  CheckOutlined,
  CloseOutlined,
  PictureOutlined,
  SettingOutlined,
  ThunderboltOutlined,
  UploadOutlined,
} from "@ant-design/icons";
import type { AssetFolder, GlobalAsset } from "../types";
import { uploadGlobalAsset } from "../assets-global";
import {
  AI_PROTOCOLS,
  AI_SIZE_PRESETS,
  AI_STYLE_TAGS,
  base64ToFile,
  generateAiImage,
  getAiConfig,
  type AiImageGenerateRequest,
  type AiImageProfile,
  type RefImageInput,
} from "../ai-image";

interface Props {
  open: boolean;
  onClose: () => void;
  imageAssets: GlobalAsset[];
  imageUrls: Record<string, string>;
  imageFolders: AssetFolder[];
  defaultFolderId?: string;
  initialRefAssetId?: string;
  onSaved: (saved?: GlobalAsset) => void;
  onOpenSettings: () => void;
  /** 可选：从编辑器画布打开时传入，保存后一键复制并插入当前页 */
  insertLabel?: string;
  onInsert?: (saved: GlobalAsset, file: File) => Promise<void>;
}

interface GenResult {
  mime: string;
  base64: string;
  revisedPrompt?: string;
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div style={{ marginBottom: 12 }}>
      <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 4 }}>{label}</div>
      {children}
      {hint ? (
        <div style={{ fontSize: 12, color: "#8f959e", marginTop: 4, lineHeight: 1.5 }}>{hint}</div>
      ) : null}
    </div>
  );
}

const fmtBytes = (n: number) => {
  if (!n) return "0 B";
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(0)} KB`;
  return `${(n / 1024 / 1024).toFixed(1)} MB`;
};

const imageExtFromMime = (mime: string) => {
  const m = (mime || "").toLowerCase();
  if (m.includes("jpeg") || m.includes("jpg")) return "jpg";
  if (m.includes("webp")) return "webp";
  if (m.includes("gif")) return "gif";
  if (m.includes("bmp")) return "bmp";
  return "png";
};

const estimateBase64Bytes = (b64: string) => {
  const raw = b64 || "";
  const pure = raw.includes(",") ? raw.slice(raw.indexOf(",") + 1) : raw;
  return Math.floor((pure.replace(/\s+/g, "").length * 3) / 4);
};

const readFileAsBase64 = (file: File) =>
  new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const s = String(reader.result || "");
      resolve(s.includes(",") ? s.slice(s.indexOf(",") + 1) : s);
    };
    reader.onerror = () => reject(reader.error || new Error("读取文件失败"));
    reader.readAsDataURL(file);
  });

const normalizeProfile = (p: AiImageProfile): AiImageProfile => ({
  ...p,
  id: p.id || `ai_${Date.now().toString(36)}`,
  name: p.name || "",
  protocol: p.protocol || "openai",
  baseUrl: p.baseUrl || "",
  apiKey: p.apiKey || "",
  model: p.model || "",
  defaultSize: p.defaultSize || "1024x1792",
  supportsRefImage: p.supportsRefImage !== false,
});

const presetSizeValues = AI_SIZE_PRESETS.filter((x) => x.value !== "custom").map((x) => x.value);

const refItemStyle: React.CSSProperties = {
  position: "relative",
  width: 72,
  height: 72,
  borderRadius: 8,
  overflow: "hidden",
  border: "1px solid #e6e8eb",
  background: "#fafbfc",
  flex: "0 0 72px",
};
const refImgStyle: React.CSSProperties = {
  width: "100%",
  height: "100%",
  objectFit: "cover",
  display: "block",
};
const refRemoveStyle: React.CSSProperties = {
  position: "absolute",
  top: 2,
  right: 2,
  width: 18,
  height: 18,
  padding: 0,
  borderRadius: "50%",
  border: 0,
  background: "rgba(0, 0, 0, 0.55)",
  color: "#fff",
  cursor: "pointer",
  display: "flex",
  alignItems: "center",
  justifyContent: "center",
  fontSize: 10,
};

export default function AiGenerateModal({
  open,
  onClose,
  imageAssets,
  imageUrls,
  imageFolders,
  defaultFolderId,
  initialRefAssetId,
  onSaved,
  onOpenSettings,
  insertLabel,
  onInsert,
}: Props) {
  const { message } = App.useApp();
  const [loadingConfig, setLoadingConfig] = React.useState(false);
  const [configError, setConfigError] = React.useState<string | null>(null);
  const [profiles, setProfiles] = React.useState<AiImageProfile[]>([]);
  const [profileId, setProfileId] = React.useState("");
  const [mode, setMode] = React.useState<"text" | "ref">("text");
  const [prompt, setPrompt] = React.useState("");
  const [refAssetIds, setRefAssetIds] = React.useState<string[]>([]);
  const [refImages, setRefImages] = React.useState<RefImageInput[]>([]);
  const [pickerOpen, setPickerOpen] = React.useState(false);
  const [pickerFolder, setPickerFolder] = React.useState("all");
  const [sizePreset, setSizePreset] = React.useState("1024x1792");
  const [customSize, setCustomSize] = React.useState("");
  const [transparent, setTransparent] = React.useState(false);
  const [targetFolderId, setTargetFolderId] = React.useState("");
  const [name, setName] = React.useState("");
  const [generating, setGenerating] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [inserting, setInserting] = React.useState(false);
  const [saved, setSaved] = React.useState(false);
  const [savedAsset, setSavedAsset] = React.useState<GlobalAsset | null>(null);
  const [savedFile, setSavedFile] = React.useState<File | null>(null);
  const [genError, setGenError] = React.useState<string | null>(null);
  const [result, setResult] = React.useState<GenResult | null>(null);

  // 用 ref 保存最新参考图列表，避免多文件上传并发时拿到旧 state
  const refAssetIdsRef = React.useRef<string[]>([]);
  const refImagesRef = React.useRef<RefImageInput[]>([]);
  const setRefAssetList = (next: string[]) => {
    refAssetIdsRef.current = next;
    setRefAssetIds(next);
  };
  const setRefImageList = (next: RefImageInput[]) => {
    refImagesRef.current = next;
    setRefImages(next);
  };

  const applyProfileSize = (p?: AiImageProfile) => {
    const s = (p?.defaultSize || "").trim() || "1024x1792";
    if (presetSizeValues.includes(s)) {
      setSizePreset(s);
      setCustomSize("");
    } else {
      setSizePreset("custom");
      setCustomSize(s);
    }
  };

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoadingConfig(true);
    setConfigError(null);
    setProfiles([]);
    setProfileId("");
    setMode(initialRefAssetId ? "ref" : "text");
    setPrompt("");
    setRefAssetList(initialRefAssetId ? [initialRefAssetId] : []);
    setRefImageList([]);
    setPickerOpen(false);
    setPickerFolder("all");
    setSizePreset("1024x1792");
    setCustomSize("");
    setTransparent(false);
    setTargetFolderId(defaultFolderId || "");
    setName("");
    setGenerating(false);
    setSaving(false);
    setInserting(false);
    setSaved(false);
    setSavedAsset(null);
    setSavedFile(null);
    setGenError(null);
    setResult(null);

    getAiConfig()
      .then((res) => {
        if (cancelled) return;
        const cfg = res?.config || { profiles: [] };
        const list = (cfg.profiles || []).map(normalizeProfile);
        setProfiles(list);
        const active =
          cfg.activeProfileId && list.some((p) => p.id === cfg.activeProfileId)
            ? cfg.activeProfileId
            : list[0]?.id || "";
        setProfileId(active);
        applyProfileSize(list.find((p) => p.id === active));
      })
      .catch((e: any) => {
        if (cancelled) return;
        setConfigError(e?.message || String(e) || "读取 AI 配置失败");
        setProfiles([]);
        setProfileId("");
      })
      .finally(() => {
        if (!cancelled) setLoadingConfig(false);
      });
    return () => {
      cancelled = true;
    };
    // 只在打开弹窗（或外部指定参考图变化）时重新加载配置
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, initialRefAssetId]);

  const selectedProfile = React.useMemo(
    () => profiles.find((p) => p.id === profileId) || profiles[0],
    [profiles, profileId]
  );

  const isKnownImageFolder = (id?: string) =>
    Boolean(id) && imageFolders.some((f) => f.id === id);
  const folderOfAsset = (g: GlobalAsset) =>
    g.folderId && isKnownImageFolder(g.folderId) ? (g.folderId as string) : "";

  const effectivePickerFolder =
    pickerFolder === "all" ||
    pickerFolder === "none" ||
    isKnownImageFolder(pickerFolder)
      ? pickerFolder
      : "all";
  const pickerAssets = imageAssets.filter(
    (g) =>
      g.kind === "image" &&
      (effectivePickerFolder === "all"
        ? true
        : effectivePickerFolder === "none"
        ? !folderOfAsset(g)
        : folderOfAsset(g) === effectivePickerFolder)
  );
  const targetFolderValue = isKnownImageFolder(targetFolderId) ? targetFolderId : "";
  const totalRefs = refAssetIds.length + refImages.length;

  const appendStyleTag = (tag: string) => {
    setPrompt((prev) => {
      const t = prev.trim();
      if (!t) return tag;
      return `${t}${/[，,。.\s]$/.test(t) ? "" : "，"}${tag}`;
    });
  };

  const toggleRefAsset = (id: string) => {
    if (refAssetIds.includes(id)) {
      setRefAssetList(refAssetIds.filter((x) => x !== id));
      return;
    }
    if (refAssetIdsRef.current.length + refImagesRef.current.length >= 4) {
      message.warning("最多选择 4 张参考图");
      return;
    }
    setRefAssetList([...refAssetIdsRef.current, id]);
  };

  const removeRefAsset = (id: string) => {
    setRefAssetList(refAssetIdsRef.current.filter((x) => x !== id));
  };

  const removeTempRef = (index: number) => {
    setRefImageList(refImagesRef.current.filter((_, i) => i !== index));
  };

  const addTempRef = async (file: File) => {
    const mime = file.type || "image/png";
    if (!/^image\//i.test(mime)) {
      message.warning("仅支持上传图片作为参考图");
      return;
    }
    if (refAssetIdsRef.current.length + refImagesRef.current.length >= 4) {
      message.warning("最多选择 4 张参考图");
      return;
    }
    try {
      const base64 = await readFileAsBase64(file);
      // 读取文件期间可能有其他文件已加入，落库前再检查一次数量
      if (refAssetIdsRef.current.length + refImagesRef.current.length >= 4) {
        message.warning("最多选择 4 张参考图");
        return;
      }
      const next: RefImageInput = {
        name: file.name || `参考图-${Date.now()}.${imageExtFromMime(mime)}`,
        mime,
        base64,
      };
      setRefImageList([...refImagesRef.current, next]);
    } catch (e: any) {
      message.error(e?.message || "读取参考图失败");
    }
  };

  const handleProfileChange = (id: string) => {
    setProfileId(id);
    const p = profiles.find((x) => x.id === id);
    applyProfileSize(p);
    if (p && p.supportsRefImage === false && mode === "ref") {
      setMode("text");
    }
    if (p && !AI_PROTOCOLS[p.protocol]?.supportsTransparent) {
      setTransparent(false);
    }
  };

  const buildAutoName = (mime?: string) => {
    const clean = prompt
      .trim()
      .replace(/[\\/:*?"<>|]/g, "")
      .replace(/\s+/g, " ")
      .slice(0, 10)
      .trim();
    const d = new Date();
    const mm = String(d.getMonth() + 1).padStart(2, "0");
    const dd = String(d.getDate()).padStart(2, "0");
    const ext = imageExtFromMime(mime || "image/png");
    return `AI-${clean || "生成图"}-${mm}${dd}.${ext}`;
  };

  const handleGenerate = async () => {
    if (!selectedProfile) {
      message.warning("请先选择模型配置");
      return;
    }
    const text = prompt.trim();
    if (!text) {
      message.warning("请填写提示词");
      return;
    }
    let size = "";
    if (sizePreset === "custom") {
      size = customSize.trim();
      if (!size) {
        message.warning("请填写自定义尺寸，例如 1024x1536");
        return;
      }
      if (!/^\d+\s*[xX*]\s*\d+$/.test(size)) {
        message.warning("自定义尺寸格式应为「宽x高」，例如 1024x1536");
        return;
      }
    } else {
      size = sizePreset;
    }
    if (mode === "ref" && selectedProfile.supportsRefImage === false) {
      message.warning("当前模型配置不支持参考图，请切换模型或改用文生图");
      return;
    }
    if (mode === "ref" && totalRefs === 0) {
      message.warning("参考图生图需要至少选择 1 张参考图");
      return;
    }
    const transparentSupported = selectedProfile
      ? Boolean(AI_PROTOCOLS[selectedProfile.protocol]?.supportsTransparent)
      : false;
    const request: AiImageGenerateRequest = {
      profileId: selectedProfile.id,
      prompt: text,
      size,
      transparent: transparent && transparentSupported,
      watermark: false,
      ...(mode === "ref"
        ? {
            refAssetIds: [...refAssetIdsRef.current],
            refImages: [...refImagesRef.current],
          }
        : {}),
    };
    setGenerating(true);
    setGenError(null);
    setResult(null);
    setSaved(false);
    setSavedAsset(null);
    setSavedFile(null);
    try {
      const res = await generateAiImage(request);
      if (!res || !res.base64) throw new Error("模型没有返回图片数据");
      setResult({
        mime: res.mime || "image/png",
        base64: res.base64,
        revisedPrompt: res.revisedPrompt,
      });
    } catch (e: any) {
      const msg = e?.message || String(e) || "生成失败";
      setGenError(msg);
      message.error(msg);
    } finally {
      setGenerating(false);
    }
  };

  const saveResultAsset = async (): Promise<{ asset: GlobalAsset; file: File } | null> => {
    if (!result) return null;
    if (savedAsset && savedFile) return { asset: savedAsset, file: savedFile };
    const mime = result.mime || "image/png";
    let filename = name.trim() || buildAutoName(mime);
    filename = filename.replace(/[\\/:*?"<>|]/g, "_");
    if (!/\.(png|jpe?g|webp|gif|bmp)$/i.test(filename)) {
      filename = `${filename}.${imageExtFromMime(mime)}`;
    }
    const file = base64ToFile(result.base64, mime, filename);
    const folder = imageFolders.find((f) => f.id === targetFolderValue);
    const asset = await uploadGlobalAsset(file, folder?.id);
    setSaved(true);
    setSavedAsset(asset);
    setSavedFile(file);
    onSaved(asset);
    return { asset, file };
  };

  const handleSave = async () => {
    if (!result) return;
    setSaving(true);
    try {
      const done = await saveResultAsset();
      if (!done) return;
      const folder = imageFolders.find((f) => f.id === targetFolderValue);
      message.success(
        folder ? `已保存到通用素材「${folder.name}」` : "已保存到通用素材（未分类）"
      );
    } catch (e: any) {
      message.error(e?.message || String(e) || "保存失败");
    } finally {
      setSaving(false);
    }
  };

  const handleSaveAndInsert = async () => {
    if (!result || !onInsert) return;
    setInserting(true);
    try {
      const done = await saveResultAsset();
      if (!done) return;
      await onInsert(done.asset, done.file);
    } catch (e: any) {
      message.error(e?.message || String(e) || "插入画布失败");
    } finally {
      setInserting(false);
    }
  };

  const useAsReference = () => {
    if (!result) return;
    const newRef: RefImageInput = {
      name: buildAutoName(result.mime),
      mime: result.mime || "image/png",
      base64: result.base64,
    };
    const assetIds = [...refAssetIdsRef.current];
    const tempRefs = [...refImagesRef.current];
    // 超过 4 张时从最早选的参考图开始移除，保证刚生成的图一定在列表里
    while (assetIds.length + tempRefs.length >= 4) {
      if (assetIds.length > 0) assetIds.shift();
      else tempRefs.shift();
    }
    setRefAssetList(assetIds);
    setRefImageList([...tempRefs, newRef]);
    setMode("ref");
    setResult(null);
    setSaved(false);
    setSavedAsset(null);
    setSavedFile(null);
    setGenError(null);
    message.success("已把生成图加入参考图，可修改提示词后继续生成");
  };

  const autoNamePreview = buildAutoName(result?.mime || "image/png");
  const resultUrl = result ? `data:${result.mime};base64,${result.base64}` : "";
  const folderOptions = [
    { value: "", label: "未分类" },
    ...imageFolders.map((f) => ({ value: f.id, label: f.name })),
  ];

  const refModeSupported = selectedProfile ? selectedProfile.supportsRefImage !== false : true;
  const transparentSupported = selectedProfile
    ? Boolean(AI_PROTOCOLS[selectedProfile.protocol]?.supportsTransparent)
    : false;

  return (
    <Modal
      open={open}
      title="AI 生图"
      width={980}
      footer={null}
      onCancel={onClose}
      styles={{ body: { maxHeight: "calc(100vh - 160px)", overflowY: "auto" } }}
    >
      {loadingConfig ? (
        <div style={{ padding: 60, textAlign: "center" }}>
          <Spin />
        </div>
      ) : profiles.length === 0 ? (
        <div style={{ padding: "40px 0", textAlign: "center" }}>
          <Empty
            description={
              configError
                ? `暂时无法读取 AI 配置：${configError}`
                : "还没有配置任何 AI 模型，配置好 API Key 后即可开始生成图片"
            }
          />
          <Button
            type="primary"
            icon={<SettingOutlined />}
            style={{ marginTop: 12 }}
            onClick={onOpenSettings}
          >
            去配置 AI 生图
          </Button>
        </div>
      ) : (
        <div className="ai-gen-layout">
          <div style={{ minWidth: 0 }}>
            <Field label="模型配置">
              <Select
                style={{ width: "100%" }}
                value={selectedProfile?.id}
                options={profiles.map((p) => ({
                  value: p.id,
                  label: `${p.name || "未命名配置"}（${
                    AI_PROTOCOLS[p.protocol]?.label || p.protocol
                  } · ${p.model || "未填模型"}）`,
                }))}
                onChange={handleProfileChange}
              />
            </Field>

            <Field label="生成模式">
              <Segmented
                block
                value={mode}
                onChange={(v) => setMode(v as "text" | "ref")}
                options={[
                  { label: "文生图", value: "text" },
                  { label: "参考图生图", value: "ref", disabled: !refModeSupported },
                ]}
              />
              {!refModeSupported ? (
                <div style={{ fontSize: 12, color: "#8f959e", marginTop: 4 }}>
                  当前模型配置未开启「支持参考图」，可在 AI 设置里开启
                </div>
              ) : null}
            </Field>

            {mode === "ref" ? (
              <Field label={`参考图（最多 4 张，已选 ${totalRefs}/4）`}>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, marginBottom: 8 }}>
                  <Button
                    size="small"
                    icon={<PictureOutlined />}
                    onClick={() => setPickerOpen((v) => !v)}
                  >
                    {pickerOpen ? "收起通用素材" : "从通用素材选择"}
                  </Button>
                  <Upload
                    showUploadList={false}
                    accept="image/*"
                    multiple
                    beforeUpload={async (file) => {
                      await addTempRef(file as File);
                      return false;
                    }}
                  >
                    <Button size="small" icon={<UploadOutlined />}>
                      上传临时参考图
                    </Button>
                  </Upload>
                </div>

                <div className="ai-ref-strip">
                  {refAssetIds.map((id) => {
                    const g = imageAssets.find((a) => a.id === id);
                    const url = imageUrls[id];
                    return (
                      <div key={`asset-${id}`} style={refItemStyle} title={g?.name || id}>
                        {url ? (
                          <img src={url} alt={g?.name || id} style={refImgStyle} />
                        ) : (
                          <div
                            style={{
                              width: "100%",
                              height: "100%",
                              display: "flex",
                              alignItems: "center",
                              justifyContent: "center",
                              fontSize: 11,
                              color: "#8f959e",
                            }}
                          >
                            图片缺失
                          </div>
                        )}
                        <button
                          type="button"
                          style={refRemoveStyle}
                          title="移除参考图"
                          onClick={() => removeRefAsset(id)}
                        >
                          <CloseOutlined />
                        </button>
                      </div>
                    );
                  })}
                  {refImages.map((r, idx) => (
                    <div key={`temp-${idx}`} style={refItemStyle} title={r.name}>
                      <img
                        src={`data:${r.mime};base64,${r.base64}`}
                        alt={r.name}
                        style={refImgStyle}
                      />
                      <button
                        type="button"
                        style={refRemoveStyle}
                        title="移除参考图"
                        onClick={() => removeTempRef(idx)}
                      >
                        <CloseOutlined />
                      </button>
                    </div>
                  ))}
                  {totalRefs === 0 ? (
                    <div style={{ fontSize: 12, color: "#8f959e", padding: "8px 0" }}>
                      还没有选择参考图，可从通用素材选择或上传临时图片
                    </div>
                  ) : null}
                </div>

                {pickerOpen ? (
                  <div
                    style={{
                      marginTop: 8,
                      border: "1px solid #e6e8eb",
                      borderRadius: 8,
                      padding: 10,
                      background: "#fafbfc",
                    }}
                  >
                    <div
                      style={{
                        display: "flex",
                        alignItems: "center",
                        gap: 8,
                        marginBottom: 8,
                        flexWrap: "wrap",
                      }}
                    >
                      <span style={{ fontSize: 12, color: "#646a73" }}>按分类夹筛选</span>
                      <Select
                        size="small"
                        style={{ width: 170 }}
                        value={effectivePickerFolder}
                        onChange={setPickerFolder}
                        options={[
                          { value: "all", label: "全部图片" },
                          { value: "none", label: "未分类" },
                          ...imageFolders.map((f) => ({ value: f.id, label: f.name })),
                        ]}
                      />
                      <span style={{ fontSize: 12, color: "#8f959e" }}>点击图片勾选 / 取消</span>
                    </div>
                    {pickerAssets.length === 0 ? (
                      <Empty
                        image={Empty.PRESENTED_IMAGE_SIMPLE}
                        description="这个分类夹下没有图片"
                        style={{ margin: "12px 0" }}
                      />
                    ) : (
                      <div
                        style={{
                          display: "grid",
                          gridTemplateColumns: "repeat(auto-fill, minmax(64px, 1fr))",
                          gap: 8,
                          maxHeight: 180,
                          overflowY: "auto",
                        }}
                      >
                        {pickerAssets.map((g) => {
                          const selected = refAssetIds.includes(g.id);
                          return (
                            <div
                              key={g.id}
                              title={g.name}
                              onClick={() => toggleRefAsset(g.id)}
                              style={{
                                position: "relative",
                                aspectRatio: "1",
                                borderRadius: 6,
                                overflow: "hidden",
                                border: selected ? "2px solid #2563eb" : "1px solid #e6e8eb",
                                cursor: "pointer",
                                background: "#fff",
                              }}
                            >
                              {imageUrls[g.id] ? (
                                <img
                                  src={imageUrls[g.id]}
                                  alt={g.name}
                                  style={{
                                    width: "100%",
                                    height: "100%",
                                    objectFit: "cover",
                                    display: "block",
                                  }}
                                />
                              ) : (
                                <div
                                  style={{
                                    width: "100%",
                                    height: "100%",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    fontSize: 11,
                                    color: "#8f959e",
                                  }}
                                >
                                  缺失
                                </div>
                              )}
                              {selected ? (
                                <span
                                  style={{
                                    position: "absolute",
                                    top: 3,
                                    right: 3,
                                    width: 16,
                                    height: 16,
                                    borderRadius: "50%",
                                    background: "#2563eb",
                                    color: "#fff",
                                    display: "flex",
                                    alignItems: "center",
                                    justifyContent: "center",
                                    fontSize: 10,
                                  }}
                                >
                                  <CheckOutlined />
                                </span>
                              ) : null}
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                ) : null}
              </Field>
            ) : null}

            <Field label="提示词">
              <Input.TextArea
                rows={5}
                value={prompt}
                placeholder="例如：一张扁平插画风格的校园清新背景，淡蓝色天空，中间留出放文字的空白区域"
                onChange={(e) => setPrompt(e.target.value)}
              />
              <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 6 }}>
                {AI_STYLE_TAGS.map((tag) => (
                  <span
                    key={tag}
                    onClick={() => appendStyleTag(tag)}
                    style={{
                      fontSize: 12,
                      padding: "2px 8px",
                      borderRadius: 10,
                      border: "1px solid #e6e8eb",
                      background: "#fafbfc",
                      color: "#646a73",
                      cursor: "pointer",
                      userSelect: "none",
                    }}
                  >
                    {tag}
                  </span>
                ))}
              </div>
            </Field>

            <Field label="尺寸">
              <Select
                style={{ width: "100%" }}
                value={sizePreset}
                options={AI_SIZE_PRESETS.map((x) => ({ value: x.value, label: x.label }))}
                onChange={(v) => setSizePreset(v as string)}
              />
              {sizePreset === "custom" ? (
                <Input
                  style={{ marginTop: 6 }}
                  value={customSize}
                  placeholder="宽x高，例如 1024x1536"
                  onChange={(e) => setCustomSize(e.target.value)}
                />
              ) : null}
            </Field>

            <Field
              label="透明背景 PNG"
              hint={
                transparentSupported
                  ? "开启后请求模型直接输出带透明通道的 RGBA PNG（默认关闭水印）"
                  : "当前平台暂不支持原生透明底，可生成纯白底图后再抠图，或切换至 Seedream 5.5 / Nano Banana 3 / GPT Image"
              }
            >
              <Switch
                checked={transparent && transparentSupported}
                disabled={!transparentSupported}
                onChange={(v) => setTransparent(v)}
              />
            </Field>

            <Field label="保存到图片分类夹">
              <Select
                style={{ width: "100%" }}
                value={targetFolderValue}
                options={folderOptions}
                onChange={(v) => setTargetFolderId(v as string)}
              />
            </Field>

            <Field label="素材名称" hint="留空则自动按提示词前 10 字与日期命名">
              <Input
                value={name}
                placeholder={`留空自动命名：${autoNamePreview}`}
                maxLength={80}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>

            <Button
              type="primary"
              size="large"
              block
              icon={<ThunderboltOutlined />}
              loading={generating}
              onClick={handleGenerate}
            >
              {generating ? "正在生成…" : "开始生成"}
            </Button>
            {generating ? (
              <div
                style={{
                  fontSize: 12,
                  color: "#646a73",
                  marginTop: 8,
                  textAlign: "center",
                  lineHeight: 1.6,
                }}
              >
                正在调用模型生成，请稍候（通常需 10–60 秒）…
              </div>
            ) : null}
          </div>

          <div style={{ minWidth: 0 }}>
            <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 8 }}>结果预览</div>
            {generating ? (
              <div
                style={{
                  minHeight: 280,
                  display: "flex",
                  flexDirection: "column",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 12,
                  border: "1px dashed #e6e8eb",
                  borderRadius: 10,
                  background: "#fafbfc",
                  padding: 24,
                }}
              >
                <Spin size="large" />
                <div style={{ fontSize: 13, color: "#646a73", textAlign: "center", lineHeight: 1.6 }}>
                  正在调用模型生成，请稍候（通常需 10–60 秒）…
                </div>
              </div>
            ) : result ? (
              <div
                style={{
                  border: "1px solid #e6e8eb",
                  borderRadius: 10,
                  padding: 12,
                  background: "#fff",
                }}
              >
                <div
                  style={{
                    background:
                      "repeating-conic-gradient(#f3f5f7 0 25%, #fff 0 50%) 0 0 / 16px 16px",
                    borderRadius: 8,
                    overflow: "hidden",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    minHeight: 220,
                  }}
                >
                  <img
                    src={resultUrl}
                    alt="生成结果"
                    style={{
                      maxWidth: "100%",
                      maxHeight: 360,
                      objectFit: "contain",
                      display: "block",
                    }}
                  />
                </div>
                <div style={{ fontSize: 12, color: "#8f959e", marginTop: 8 }}>
                  图片格式：{result.mime || "image/png"} · 预计文件大小：
                  {fmtBytes(estimateBase64Bytes(result.base64))}
                </div>
                {result.revisedPrompt ? (
                  <div
                    style={{
                      fontSize: 12,
                      color: "#646a73",
                      marginTop: 6,
                      lineHeight: 1.6,
                      whiteSpace: "pre-wrap",
                      wordBreak: "break-word",
                    }}
                  >
                    模型改写提示词：{result.revisedPrompt}
                  </div>
                ) : null}
                <div style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 12 }}>
                  {onInsert ? (
                    <Button
                      type="primary"
                      icon={<PictureOutlined />}
                      loading={inserting}
                      disabled={saving}
                      onClick={handleSaveAndInsert}
                    >
                      {insertLabel || "保存并插入当前页"}
                    </Button>
                  ) : null}
                  <Button
                    type={onInsert ? "default" : "primary"}
                    icon={<CheckOutlined />}
                    loading={saving}
                    disabled={saved || inserting}
                    onClick={handleSave}
                  >
                    {saved ? "已保存到通用素材" : "保存到通用素材"}
                  </Button>
                  <Button icon={<PictureOutlined />} disabled={saving || inserting} onClick={useAsReference}>
                    设为新参考图继续改
                  </Button>
                  <Button
                    icon={<ThunderboltOutlined />}
                    disabled={saving || inserting || generating}
                    onClick={handleGenerate}
                  >
                    再生成一张
                  </Button>
                </div>
                {saved ? (
                  <Alert
                    style={{ marginTop: 10 }}
                    type="success"
                    showIcon
                    message="已保存到通用素材库"
                  />
                ) : null}
              </div>
            ) : (
              <div
                style={{
                  minHeight: 280,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  border: "1px dashed #e6e8eb",
                  borderRadius: 10,
                  background: "#fafbfc",
                  color: "#8f959e",
                  fontSize: 13,
                  textAlign: "center",
                  padding: 24,
                  lineHeight: 1.7,
                }}
              >
                {genError ? (
                  <div style={{ color: "#e5484d", whiteSpace: "pre-wrap", wordBreak: "break-word" }}>
                    生成失败：{genError}
                  </div>
                ) : (
                  "填写左侧参数后点击「开始生成」，结果会显示在这里"
                )}
              </div>
            )}
          </div>
        </div>
      )}
    </Modal>
  );
}
