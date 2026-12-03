// BeefTV plugin: a HaryAI API key in, every HaryAI model out in
// 设置 → 模型服务, as one channel.

import { BASE_URL, CHANNEL_ID, buildChannel, loadModels } from "./profiles.js";

const KEYS_URL = "https://haryai.com/zh/dashboard";

export function activate(host) {
  const React = host.React;
  const h = React.createElement;

  function Settings() {
    const channels = host.channels;
    let existing;
    try {
      existing = channels?.list().find((channel) => channel.id === CHANNEL_ID);
    } catch {
      // The settings panel remains usable if the host denies channel access.
    }
    const [apiKey, setApiKey] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [status, setStatus] = React.useState("");
    const [error, setError] = React.useState("");

    const sync = async () => {
      if (busy) return;
      const key = apiKey.trim();
      if (!key && !existing?.hasApiKey) {
        setError("请填写 HaryAI API Key");
        return;
      }
      setBusy(true);
      setError("");
      setStatus("");
      try {
        let allowedIds = existing?.models ?? [];
        if (key) {
          if (!channels?.fetchCatalog) {
            setError("请更新 BeefTV 后验证 HaryAI API Key");
            return;
          }
          try {
            const result = await channels.fetchCatalog({ baseUrl: BASE_URL, apiKey: key, apiFormat: "openai" });
            allowedIds = result.models;
          } catch (err) {
            setError(err?.reason === "catalog_auth_failed" ? "HaryAI API Key 无效或缺少访问权限，请在账户页核对" : "无法验证 HaryAI API Key，请检查密钥和网络后重试");
            return;
          }
        }
        const models = await loadModels();
        const channel = buildChannel({ apiKey: key, models, allowedIds, existing });
        if (!channel) {
          setError("该 HaryAI API Key 暂无可同步的模型，请在账户页核对权限");
          return;
        }
        await channels.upsert(channel);
        setApiKey("");
        setStatus(`已同步 ${channel.models.length} 个模型到 HaryAI 渠道`);
        host.ui?.notify?.("HaryAI 模型已同步", "success");
      } catch {
        setError("无法保存 HaryAI 渠道，请重试");
      } finally {
        setBusy(false);
      }
    };

    const input = {
      type: "password",
      value: apiKey,
      placeholder: existing?.hasApiKey ? "已保存，换 Key 时再填" : "sk-...",
      autoComplete: "off",
      onChange: (e) => setApiKey(e.target.value),
      style: { padding: "8px 10px", borderRadius: 8, border: "1px solid rgba(148,163,184,0.35)", background: "transparent", color: "inherit" },
    };
    return h(
      "div",
      { style: { display: "flex", flexDirection: "column", gap: 10, padding: "4px 0", fontSize: 13 } },
      h("label", { style: { fontWeight: 500 } }, "HaryAI API Key"),
      h("input", input),
      h(
        "a",
        { href: KEYS_URL, target: "_blank", rel: "noreferrer", style: { fontSize: 12, opacity: 0.75 } },
        "在 HaryAI 账户页获取 API Key",
      ),
      h(
        "button",
        {
          type: "button",
          disabled: busy,
          onClick: sync,
          style: { alignSelf: "flex-start", padding: "7px 14px", borderRadius: 8, border: "none", background: "#2563eb", color: "#fff", cursor: busy ? "wait" : "pointer" },
        },
        busy ? "同步中…" : "保存并同步模型",
      ),
      (status || existing?.hasApiKey) ? h("div", { role: "status", style: { fontSize: 12, opacity: 0.8 } }, status || "已保存 HaryAI API Key") : null,
      error ? h("div", { role: "alert", style: { fontSize: 12, color: "#dc2626" } }, error) : null,
    );
  }

  return host.contribute("app.settings", { id: "haryai-settings", title: "HaryAI", label: "HaryAI", render: Settings });
}

export default { activate };
