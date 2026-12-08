import React from "react";

interface State {
  error: Error | null;
}

/**
 * 兜底：任何渲染异常都只显示错误页，而不是整窗白屏。
 * 作品每 500ms 自动保存，刷新后基本不丢内容，所以这里给一个「重新加载」即可。
 */
export default class ErrorBoundary extends React.Component<{ children: React.ReactNode }, State> {
  state: State = { error: null };

  static getDerivedStateFromError(error: Error): State {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    console.error("界面渲染出错", error, info.componentStack);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div
        style={{
          minHeight: "100vh",
          display: "flex",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          gap: 12,
          padding: 24,
          color: "#1f2329",
          background: "#f5f6f8",
          fontSize: 13,
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 600 }}>界面出了点问题</div>
        <div style={{ color: "#646a73", maxWidth: 520, textAlign: "center", lineHeight: 1.7 }}>
          已自动保存到最近一次修改。重新加载即可继续，如果反复出现请把下面的信息反馈给开发者。
        </div>
        <pre
          style={{
            maxWidth: 720,
            maxHeight: 220,
            overflow: "auto",
            background: "#fff",
            border: "1px solid #e6e8eb",
            borderRadius: 8,
            padding: 12,
            fontSize: 11,
            color: "#b42318",
            whiteSpace: "pre-wrap",
          }}
        >
          {String(error?.stack || error?.message || error)}
        </pre>
        <button
          onClick={() => window.location.reload()}
          style={{
            border: 0,
            borderRadius: 8,
            padding: "8px 18px",
            background: "#2563eb",
            color: "#fff",
            cursor: "pointer",
            fontSize: 13,
          }}
        >
          重新加载
        </button>
      </div>
    );
  }
}
