import React from "react";
import { Alert, App, Button, Empty, Input, Modal, Select, Spin, Switch, Tag } from "antd";
import { DeleteOutlined, PlusOutlined, StarOutlined, ThunderboltOutlined } from "@ant-design/icons";
import {
  AI_PROTOCOLS,
  AI_QUICK_TEMPLATES,
  AI_SIZE_PRESETS,
  getAiConfig,
  saveAiConfig,
  testAiConnection,
  type AiImageProfile,
  type AiImageProtocol,
  type AiQuickTemplate,
  type AiTestResult,
} from "../ai-image";

interface Props {
  open: boolean;
  onClose: () => void;
  onSaved?: () => void;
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

const newProfileId = () =>
  `ai_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;

const normalizeProfile = (p: AiImageProfile): AiImageProfile => ({
  ...p,
  id: p.id || newProfileId(),
  name: p.name || "",
  protocol: p.protocol || "openai",
  baseUrl: p.baseUrl || "",
  apiKey: p.apiKey || "",
  model: p.model || "",
  defaultSize: p.defaultSize || "1024x1792",
  supportsRefImage: p.supportsRefImage !== false,
});

function makeProfile(protocol: AiImageProtocol, index: number): AiImageProfile {
  const preset = AI_PROTOCOLS[protocol];
  return {
    id: newProfileId(),
    name: `配置 ${index}`,
    protocol,
    baseUrl: preset.baseUrl,
    apiKey: "",
    model: preset.model,
    defaultSize: "1024x1792",
    supportsRefImage: preset.supportsRefImage,
  };
}

const protocolOptions = (Object.keys(AI_PROTOCOLS) as AiImageProtocol[]).map((k) => ({
  value: k,
  label: AI_PROTOCOLS[k].label,
}));

const presetSizeValues = AI_SIZE_PRESETS.filter((x) => x.value !== "custom").map((x) => x.value);

export default function AiSettingsModal({ open, onClose, onSaved }: Props) {
  const { message } = App.useApp();
  const [loading, setLoading] = React.useState(false);
  const [saving, setSaving] = React.useState(false);
  const [configPath, setConfigPath] = React.useState("");
  const [profiles, setProfiles] = React.useState<AiImageProfile[]>([]);
  const [activeId, setActiveId] = React.useState<string | undefined>(undefined);
  const [selectedId, setSelectedId] = React.useState<string | undefined>(undefined);
  const [loadError, setLoadError] = React.useState<string | null>(null);
  const [testing, setTesting] = React.useState(false);
  const [testResult, setTestResult] = React.useState<AiTestResult | null>(null);

  React.useEffect(() => {
    if (!open) return;
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setTestResult(null);
    setTesting(false);
    setSaving(false);
    getAiConfig()
      .then((res) => {
        if (cancelled) return;
        const cfg = res?.config || { profiles: [] };
        const list = (cfg.profiles || []).map(normalizeProfile);
        setConfigPath(res?.configPath || "");
        setProfiles(list);
        setActiveId(cfg.activeProfileId);
        const firstId =
          cfg.activeProfileId && list.some((p) => p.id === cfg.activeProfileId)
            ? cfg.activeProfileId
            : list[0]?.id;
        setSelectedId(firstId);
      })
      .catch((e: any) => {
        if (cancelled) return;
        setLoadError(e?.message || String(e) || "读取 AI 配置失败");
        setConfigPath("");
        setProfiles([]);
        setActiveId(undefined);
        setSelectedId(undefined);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [open]);

  const selected = React.useMemo(
    () => profiles.find((p) => p.id === selectedId) || profiles[0],
    [profiles, selectedId]
  );

  const updateSelected = (patch: Partial<AiImageProfile>) => {
    if (!selected) return;
    const id = selected.id;
    setProfiles((list) => list.map((p) => (p.id === id ? { ...p, ...patch } : p)));
    setTestResult(null);
  };

  const selectProfile = (id: string) => {
    setSelectedId(id);
    setTestResult(null);
  };

  const addProfile = () => {
    const p = makeProfile("openai", profiles.length + 1);
    setProfiles((list) => [...list, p]);
    setSelectedId(p.id);
    setActiveId((prev) => prev || p.id);
    setTestResult(null);
  };

  const removeProfile = (p: AiImageProfile) => {
    const idx = profiles.findIndex((x) => x.id === p.id);
    const rest = profiles.filter((x) => x.id !== p.id);
    setProfiles(rest);
    if (selectedId === p.id) {
      setSelectedId(rest[Math.min(idx, rest.length - 1)]?.id || rest[0]?.id);
    }
    if (activeId === p.id) {
      setActiveId(rest[0]?.id);
    }
    setTestResult(null);
  };

  const setDefaultProfile = (p: AiImageProfile) => {
    setActiveId(p.id);
    setSelectedId(p.id);
    message.success(`已将「${p.name || "未命名配置"}」设为默认`);
  };

  const changeProtocol = (protocol: AiImageProtocol) => {
    if (!selected) return;
    const prev = AI_PROTOCOLS[selected.protocol];
    const next = AI_PROTOCOLS[protocol];
    const patch: Partial<AiImageProfile> = { protocol };
    const base = selected.baseUrl.trim();
    const model = selected.model.trim();
    // Base URL 或模型名为空 / 仍是上一协议默认值时，自动切到新协议默认值
    if (!base || (prev && base === prev.baseUrl)) patch.baseUrl = next.baseUrl;
    if (!model || (prev && model === prev.model)) patch.model = next.model;
    updateSelected(patch);
  };

  const applyTemplate = (tpl: AiQuickTemplate) => {
    if (!selected) return;
    updateSelected({
      name: selected.name.trim() && !/^配置 \d+$/.test(selected.name.trim()) ? selected.name : tpl.label,
      protocol: tpl.protocol,
      baseUrl: tpl.baseUrl,
      model: tpl.model,
      defaultSize: tpl.defaultSize,
      supportsRefImage: tpl.supportsRefImage,
    });
    message.success(`已填入「${tpl.label}」模板（${tpl.note}）`);
  };

  const handleTest = async () => {
    if (!selected) return;
    setTesting(true);
    setTestResult(null);
    try {
      const res = await testAiConnection({
        ...selected,
        name: selected.name.trim() || "未命名配置",
        baseUrl: selected.baseUrl.trim(),
        apiKey: selected.apiKey.trim(),
        model: selected.model.trim(),
      });
      setTestResult(res);
    } catch (e: any) {
      setTestResult({ ok: false, message: e?.message || String(e) || "测试连接失败" });
    } finally {
      setTesting(false);
    }
  };

  const handleSave = async () => {
    const clean = profiles.map((p, i) => ({
      ...p,
      name: p.name.trim() || `配置 ${i + 1}`,
      baseUrl: p.baseUrl.trim(),
      model: p.model.trim(),
      apiKey: p.apiKey.trim(),
      defaultSize: p.defaultSize?.trim() || undefined,
      supportsRefImage: p.supportsRefImage !== false,
    }));
    const bad = clean.find((p) => !p.baseUrl || !p.model);
    if (bad) {
      setSelectedId(bad.id);
      message.warning(`请完整填写「${bad.name}」的 Base URL 与模型名`);
      return;
    }
    const nextActive =
      (activeId && clean.find((p) => p.id === activeId)?.id) || clean[0]?.id;
    setSaving(true);
    try {
      const savedPath = await saveAiConfig({
        activeProfileId: nextActive,
        profiles: clean,
      });
      if (savedPath) setConfigPath(savedPath);
      setProfiles(clean);
      setActiveId(nextActive);
      message.success("AI 配置已保存");
      onSaved?.();
      onClose();
    } catch (e: any) {
      message.error(e?.message || String(e) || "保存 AI 配置失败");
    } finally {
      setSaving(false);
    }
  };

  const sizeValue = presetSizeValues.includes(selected?.defaultSize || "")
    ? (selected?.defaultSize as string)
    : "custom";

  return (
    <Modal
      open={open}
      title="AI 生图设置"
      width={880}
      footer={null}
      onCancel={() => {
        if (!saving) onClose();
      }}
      styles={{ body: { maxHeight: "calc(100vh - 180px)", overflowY: "auto" } }}
    >
      <Spin spinning={loading}>
        {loadError ? (
          <Alert
            type="error"
            showIcon
            message="无法读取 AI 配置"
            description={loadError}
            style={{ marginBottom: 12 }}
          />
        ) : null}
        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 14 }}
          message={
            configPath
              ? `配置文件保存在：${configPath}（独立于工作区，不会随作品/ZIP 导出泄露）`
              : "配置文件保存在本机用户配置目录（独立于工作区，不会随作品/ZIP 导出泄露）"
          }
        />

        <div style={{ display: "flex", gap: 14, minHeight: 360 }}>
          <div
            style={{
              width: 236,
              flex: "0 0 236px",
              borderRight: "1px solid #eef0f2",
              paddingRight: 12,
              display: "flex",
              flexDirection: "column",
              gap: 8,
            }}
          >
            <Button icon={<PlusOutlined />} onClick={addProfile} block>
              新增配置
            </Button>
            <div
              style={{
                display: "flex",
                flexDirection: "column",
                gap: 8,
                overflowY: "auto",
                maxHeight: 420,
              }}
            >
              {profiles.length === 0 ? (
                <Empty
                  image={Empty.PRESENTED_IMAGE_SIMPLE}
                  description="暂无配置，点上方新增"
                  style={{ marginTop: 24 }}
                />
              ) : (
                profiles.map((p) => {
                  const isActive = p.id === activeId;
                  const isSelected = p.id === selected?.id;
                  return (
                    <div
                      key={p.id}
                      onClick={() => selectProfile(p.id)}
                      style={{
                        border: `1px solid ${isSelected ? "#2563eb" : "#e6e8eb"}`,
                        background: isSelected ? "#eef2ff" : "#fff",
                        borderRadius: 8,
                        padding: "8px 10px",
                        cursor: "pointer",
                      }}
                    >
                      <div style={{ display: "flex", alignItems: "center", gap: 6 }}>
                        <div
                          style={{
                            flex: 1,
                            minWidth: 0,
                            fontWeight: 500,
                            fontSize: 13,
                            whiteSpace: "nowrap",
                            overflow: "hidden",
                            textOverflow: "ellipsis",
                          }}
                          title={p.name}
                        >
                          {p.name || "未命名配置"}
                        </div>
                        {isActive ? (
                          <Tag color="blue" style={{ marginInlineEnd: 0 }}>
                            默认
                          </Tag>
                        ) : null}
                      </div>
                      <div style={{ fontSize: 11, color: "#8f959e", marginTop: 4 }}>
                        {AI_PROTOCOLS[p.protocol]?.label || p.protocol}
                      </div>
                      <div
                        style={{
                          fontSize: 11,
                          color: "#8f959e",
                          marginTop: 2,
                          whiteSpace: "nowrap",
                          overflow: "hidden",
                          textOverflow: "ellipsis",
                        }}
                        title={p.model}
                      >
                        {p.model || "未填写模型"}
                      </div>
                      <div
                        style={{ display: "flex", gap: 6, marginTop: 8 }}
                        onClick={(e) => e.stopPropagation()}
                      >
                        {!isActive ? (
                          <Button
                            size="small"
                            icon={<StarOutlined />}
                            onClick={() => setDefaultProfile(p)}
                          >
                            设为默认
                          </Button>
                        ) : null}
                        <Button
                          size="small"
                          danger
                          icon={<DeleteOutlined />}
                          title="删除配置"
                          onClick={() => removeProfile(p)}
                        />
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>

          <div style={{ flex: 1, minWidth: 0 }}>
            {!selected ? (
              <Empty
                description="请选择或新增一套模型配置"
                style={{ marginTop: 90 }}
              />
            ) : (
              <>
                <Field label="快捷填入平台模板" hint="选择后自动填入推荐的协议、地址、模型名与默认尺寸（不会覆盖已有 API Key）">
                  <Select
                    style={{ width: "100%" }}
                    placeholder="选择主流平台一键填入（可选）"
                    value={undefined}
                    options={AI_QUICK_TEMPLATES.map((t) => ({
                      value: t.id,
                      label: `${t.label} · ${t.note}`,
                    }))}
                    onChange={(id) => {
                      const tpl = AI_QUICK_TEMPLATES.find((t) => t.id === id);
                      if (tpl) applyTemplate(tpl);
                    }}
                  />
                </Field>
                <Field label="配置名称">
                  <Input
                    value={selected.name}
                    placeholder="例如：OpenAI 官方 / 中转站"
                    onChange={(e) => updateSelected({ name: e.target.value })}
                  />
                </Field>
                <Field
                  label="协议类型"
                  hint={AI_PROTOCOLS[selected.protocol]?.description}
                >
                  <Select
                    style={{ width: "100%" }}
                    value={selected.protocol}
                    options={protocolOptions}
                    onChange={(v) => changeProtocol(v as AiImageProtocol)}
                  />
                </Field>
                <Field label="Base URL">
                  <Input
                    value={selected.baseUrl}
                    placeholder={AI_PROTOCOLS[selected.protocol]?.baseUrl}
                    onChange={(e) => updateSelected({ baseUrl: e.target.value })}
                  />
                </Field>
                <Field
                  label="API Key"
                  hint="可填明文，或填 env:变量名（例如 env:OPENAI_API_KEY）从系统环境变量读取"
                >
                  <Input.Password
                    value={selected.apiKey}
                    placeholder={AI_PROTOCOLS[selected.protocol]?.keyHint}
                    autoComplete="off"
                    onChange={(e) => updateSelected({ apiKey: e.target.value })}
                  />
                </Field>
                <Field label="模型名" hint={`示例：${AI_PROTOCOLS[selected.protocol]?.model}`}>
                  <Input
                    value={selected.model}
                    placeholder={AI_PROTOCOLS[selected.protocol]?.model}
                    onChange={(e) => updateSelected({ model: e.target.value })}
                  />
                </Field>
                <Field label="默认尺寸">
                  <Select
                    style={{ width: "100%" }}
                    value={sizeValue}
                    options={AI_SIZE_PRESETS.map((x) => ({ value: x.value, label: x.label }))}
                    onChange={(v) =>
                      updateSelected({ defaultSize: v === "custom" ? "" : (v as string) })
                    }
                  />
                  {sizeValue === "custom" ? (
                    <Input
                      style={{ marginTop: 6 }}
                      value={selected.defaultSize || ""}
                      placeholder="输入宽x高，例如 1024x1536"
                      onChange={(e) => updateSelected({ defaultSize: e.target.value })}
                    />
                  ) : null}
                </Field>
                <Field
                  label="支持参考图"
                  hint="开启后可在生成弹窗里选择或上传参考图做图生图"
                >
                  <Switch
                    checked={selected.supportsRefImage !== false}
                    onChange={(v) => updateSelected({ supportsRefImage: v })}
                  />
                </Field>
              </>
            )}
          </div>
        </div>

        {testResult ? (
          <Alert
            style={{ marginTop: 12 }}
            type={testResult.ok ? "success" : "error"}
            showIcon
            message={testResult.ok ? "连接成功" : "连接失败"}
            description={testResult.message}
          />
        ) : null}

        <div
          style={{
            display: "flex",
            alignItems: "center",
            gap: 8,
            marginTop: 14,
            paddingTop: 12,
            borderTop: "1px solid #eef0f2",
          }}
        >
          <Button
            icon={<ThunderboltOutlined />}
            loading={testing}
            disabled={!selected || saving}
            onClick={handleTest}
          >
            测试连接
          </Button>
          <div style={{ flex: 1 }} />
          <Button onClick={onClose} disabled={saving}>
            取消
          </Button>
          <Button type="primary" loading={saving} onClick={handleSave}>
            保存配置
          </Button>
        </div>
      </Spin>
    </Modal>
  );
}
