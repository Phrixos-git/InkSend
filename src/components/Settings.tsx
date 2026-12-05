import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { PAD_ACTS, PAD_BUTTONS, PAD_MODES, PadAct, PadMode, holdable, setAct } from "../lib/pad";
import {
  Bg,
  EFFORTS,
  Effort,
  MODEL_TEMPLATES,
  Model,
  NdlMode,
  Server,
  Settings as SettingsT,
  chatBody,
  newModel,
} from "../lib/settings";
import { SAMPLE_EXPECT, sampleImage } from "../lib/sample";

type Props = {
  open: boolean;
  settings: SettingsT;
  onChange: (s: SettingsT) => void;
  onClose: () => void;
};

type Draft = { id: string | null; name: string; url: string; key: string };
type PadStatus = { state: "connected" | "missing" | "denied"; product: string | null };
type Test = { state: "run" | "ok" | "ng"; msg: string };

const uid = () => crypto.randomUUID();
const EFFORT_LABEL: Record<Effort, string> = {
  off: "送らない",
  none: "none（考えない）",
  low: "low",
  medium: "medium",
  high: "high",
};

function Seg<T extends string>(props: {
  name: string;
  value: T;
  options: [T, string][];
  onChange: (v: T) => void;
}) {
  return (
    <div className="radio-seg" role="radiogroup">
      {props.options.map(([v, label]) => (
        <label key={v}>
          <input
            type="radio"
            name={props.name}
            value={v}
            checked={props.value === v}
            onChange={() => props.onChange(v)}
          />
          <span>{label}</span>
        </label>
      ))}
    </div>
  );
}

const BG_OPTIONS: [Bg, string][] = [
  ["white", "白"],
  ["transparent", "透過"],
];

export function Settings({ open, settings, onChange, onClose }: Props) {
  const [hasKey, setHasKey] = useState<Record<string, boolean>>({});
  const [memoryOnly, setMemoryOnly] = useState(false);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [openModel, setOpenModel] = useState<string | null>(null);
  const [tests, setTests] = useState<Record<string, Test>>({});
  const [template, setTemplate] = useState<Record<string, string>>({});
  const [pad, setPad] = useState<PadStatus | null>(null);

  // ExpressKey の状態を読み、変わったら追う
  useEffect(() => {
    let alive = true;
    invoke<PadStatus>("pad_status").then((s) => alive && setPad(s));
    const un = listen<PadStatus>("pad-status", (e) => setPad(e.payload));
    return () => {
      alive = false;
      un.then((f) => f());
    };
  }, []);

  // 開いたときに API キーの有無を読む
  useEffect(() => {
    if (!open) return;
    let alive = true;
    Promise.all(
      settings.servers.map(async (s) => [s.id, await invoke<boolean>("has_api_key", { serverId: s.id })] as const),
    ).then((pairs) => alive && setHasKey(Object.fromEntries(pairs)));
    return () => {
      alive = false;
    };
  }, [open, settings.servers]);

  // Esc で閉じる（入力中の編集フォームがあれば先にそれを閉じる）
  useEffect(() => {
    if (!open) return;
    const on = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.stopPropagation();
      if (draft) setDraft(null);
      else onClose();
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, [open, draft, onClose]);

  const set = (patch: Partial<SettingsT>) => onChange({ ...settings, ...patch });
  const setBinding = (id: keyof SettingsT["pad"], act: PadAct, mode?: PadMode) => {
    const b = setAct({ ...settings.pad[id], mode: mode ?? settings.pad[id].mode }, act);
    set({ pad: { ...settings.pad, [id]: b } });
  };
  const setServers = (servers: Server[], engine = settings.engine) => {
    const exists = servers.some((s) => s.models.some((m) => m.id === engine));
    onChange({ ...settings, servers, engine: exists ? engine : "ndl" });
  };
  const updateModel = (serverId: string, modelId: string, patch: Partial<Model>) =>
    setServers(
      settings.servers.map((s) =>
        s.id !== serverId ? s : { ...s, models: s.models.map((m) => (m.id === modelId ? { ...m, ...patch } : m)) },
      ),
    );

  const saveDraft = async () => {
    if (!draft) return;
    const name = draft.name.trim();
    const url = draft.url.trim();
    if (!name || !url) return;
    const id = draft.id ?? uid();
    if (draft.key) {
      const where = await invoke<string>("set_api_key", { serverId: id, key: draft.key });
      if (where === "memory") setMemoryOnly(true);
      setHasKey((h) => ({ ...h, [id]: true }));
    }
    if (draft.id) setServers(settings.servers.map((s) => (s.id === id ? { ...s, name, url } : s)));
    else setServers([...settings.servers, { id, name, url, models: [] }]);
    setDraft(null);
  };

  const removeKey = async (id: string) => {
    await invoke("delete_api_key", { serverId: id });
    setHasKey((h) => ({ ...h, [id]: false }));
  };

  const removeServer = async (s: Server) => {
    if (!confirm(`「${s.name}」を削除しますか？ 登録したモデルも消えます。`)) return;
    await invoke("delete_api_key", { serverId: s.id }).catch(() => {});
    setServers(settings.servers.filter((x) => x.id !== s.id));
  };

  const addModel = (s: Server) => {
    const m = newModel(uid(), template[s.id] ?? MODEL_TEMPLATES[0].key);
    setServers(settings.servers.map((x) => (x.id === s.id ? { ...x, models: [...x.models, m] } : x)));
    setOpenModel(m.id);
  };

  const removeModel = (s: Server, m: Model) =>
    setServers(settings.servers.map((x) => (x.id === s.id ? { ...x, models: x.models.filter((y) => y.id !== m.id) } : x)));

  const test = async (s: Server, m: Model) => {
    setTests((t) => ({ ...t, [m.id]: { state: "run", msg: "サンプル画像を送っています" } }));
    try {
      const reply = await invoke<string>("llm_chat", {
        serverId: s.id,
        url: s.url,
        body: JSON.stringify(chatBody(m, sampleImage())),
      });
      const ok = reply.includes(SAMPLE_EXPECT);
      const head = reply.trim().slice(0, 80);
      setTests((t) => ({
        ...t,
        [m.id]: ok
          ? { state: "ok", msg: `読み取れました: ${head}` }
          : { state: "ng", msg: `応答はありましたが、見本の文字を読み取れませんでした: ${head}` },
      }));
    } catch (e) {
      setTests((t) => ({ ...t, [m.id]: { state: "ng", msg: String(e) } }));
    }
  };

  const serverForm = (
    <div className="form">
      <label className="field">
        名前
        <input
          value={draft?.name ?? ""}
          placeholder="デスクトップの llama.cpp"
          onChange={(e) => setDraft((d) => d && { ...d, name: e.target.value })}
        />
      </label>
      <label className="field">
        URL
        <input
          value={draft?.url ?? ""}
          placeholder="http://127.0.0.1:8080"
          onChange={(e) => setDraft((d) => d && { ...d, url: e.target.value })}
        />
      </label>
      <label className="field">
        API キー（任意）
        <input
          type="password"
          value={draft?.key ?? ""}
          placeholder={draft?.id && hasKey[draft.id] ? "保存済み。変えるときだけ入力" : "なし"}
          onChange={(e) => setDraft((d) => d && { ...d, key: e.target.value })}
        />
      </label>
      <div className="form-actions">
        <button type="button" className="btn btn-small btn-secondary" onClick={() => setDraft(null)}>
          やめる
        </button>
        <button
          type="button"
          className="btn btn-small btn-primary"
          disabled={!draft?.name.trim() || !draft?.url.trim()}
          onClick={saveDraft}
        >
          保存
        </button>
      </div>
    </div>
  );

  return (
    <>
      <div className={`scrim${open ? " show" : ""}`} onClick={onClose} />
      <aside className={`sheet${open ? " show" : ""}`} aria-label="設定" aria-hidden={!open}>
        <header>
          <h2>設定</h2>
          <button type="button" className="btn btn-small btn-secondary" onClick={onClose}>
            閉じる
          </button>
        </header>
        <div className="scroll">
          <section>
            <h3>画像の背景</h3>
            <p className="desc">既定は白です。画像コピーと文字起こしで別々に選べます。</p>
            <div className="opt">
              <div className="l">
                画像コピー<small>チャットに貼り付ける画像の背景です</small>
              </div>
              <Seg name="copyBg" value={settings.copyBg} options={BG_OPTIONS} onChange={(v) => set({ copyBg: v })} />
            </div>
            <div className="opt">
              <div className="l">
                文字起こし<small>読み取りが不安定なときは白のままにします</small>
              </div>
              <Seg name="ocrBg" value={settings.ocrBg} options={BG_OPTIONS} onChange={(v) => set({ ocrBg: v })} />
            </div>
          </section>

          <section>
            <h3>NDLOCR-Lite の起動のしかた</h3>
            <p className="desc">常駐にすると 2 回目から速くなります。文字起こしをオフにしたときと、アプリを閉じたときに止まります。</p>
            <div className="opt">
              <div className="l">起動</div>
              <Seg<NdlMode>
                name="ndlMode"
                value={settings.ndlMode}
                options={[
                  ["oneshot", "文字起こしのたびに起動"],
                  ["resident", "常駐"],
                ]}
                onChange={(v) => set({ ndlMode: v })}
              />
            </div>
          </section>

          <section>
            <h3>ペンとタブレット</h3>
            <p className="desc">Wacom CTL-6100 の ExpressKey とペンのサイドスイッチに操作を割り当てます。</p>
            <div className="pad-rows">
              {PAD_BUTTONS.map(({ id, label }) => {
                const b = settings.pad[id];
                return (
                  <div className="pad-row" key={id}>
                    <span>{label}</span>
                    <select
                      aria-label={`${label} の操作`}
                      value={b.act}
                      onChange={(e) => setBinding(id, e.target.value as PadAct)}
                    >
                      {PAD_ACTS.map((a) => (
                        <option key={a.id} value={a.id}>
                          {a.label}
                        </option>
                      ))}
                    </select>
                    <select
                      aria-label={`${label} の動き方`}
                      value={b.mode}
                      disabled={!holdable(b.act)}
                      onChange={(e) => setBinding(id, b.act, e.target.value as PadMode)}
                    >
                      {PAD_MODES.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.label}
                        </option>
                      ))}
                    </select>
                  </div>
                );
              })}
            </div>
            <div className="opt">
              <div className="l">
                タブレットの範囲をこのウィンドウに合わせる
                <small>Hyprland で、InkSend を使っている間だけ合わせます。縦横の比はウィンドウに合わせます</small>
              </div>
              <Seg
                name="fitTablet"
                value={settings.fitTablet ? "on" : "off"}
                options={[
                  ["on", "オン"],
                  ["off", "オフ"],
                ]}
                onChange={(v) => set({ fitTablet: v === "on" })}
              />
            </div>
            {pad && (
              <div className="pad-note">
                {pad.state === "connected" && <p>ExpressKey とサイドスイッチを使えます</p>}
                {pad.state === "missing" && <p>タブレットが見つかりません。つなぐと自動で使えます</p>}
                {pad.state === "denied" && (
                  <>
                    <p>ExpressKey とサイドスイッチを使うには udev ルールが必要です。ペンで描くことは、ルールがなくてもできます。</p>
                    <p>/etc/udev/rules.d/70-inksend-wacom.rules に次の 1 行を書きます。</p>
                    <pre>{`SUBSYSTEM=="input", ATTRS{idVendor}=="056a", ATTRS{idProduct}=="${pad.product || "0375"}", TAG+="uaccess"`}</pre>
                    <p>書いたら、タブレットをつなぎ直すか、次を実行します。</p>
                    <pre>sudo udevadm control --reload && sudo udevadm trigger</pre>
                  </>
                )}
              </div>
            )}
          </section>

          <section>
            <h3>モデルプロバイダー</h3>
            <p className="desc">
              llama.cpp などの OpenAI 互換サーバーを登録します。API キーは OS の資格情報ストアに保存します。
            </p>
            {memoryOnly && <p className="note">資格情報ストアを使えないため、アプリを閉じるまでだけ覚えます</p>}

            {settings.servers.map((s) => (
              <div className="server" key={s.id}>
                <div className="server-in">
                  {draft?.id === s.id ? (
                    serverForm
                  ) : (
                    <>
                      <div className="server-top">
                        <strong>{s.name}</strong>
                        <span className="url">{s.url}</span>
                      </div>
                      <div className="server-actions">
                        <button
                          type="button"
                          className="btn btn-small btn-secondary"
                          onClick={() => setDraft({ id: s.id, name: s.name, url: s.url, key: "" })}
                        >
                          編集
                        </button>
                        {hasKey[s.id] && (
                          <button type="button" className="btn btn-small btn-secondary" onClick={() => removeKey(s.id)}>
                            API キーを消す
                          </button>
                        )}
                        <button type="button" className="btn btn-small btn-secondary" onClick={() => removeServer(s)}>
                          削除
                        </button>
                      </div>
                    </>
                  )}

                  <div className="models">
                    {s.models.map((m) => {
                      const t = tests[m.id];
                      const expanded = openModel === m.id;
                      return (
                        <div className="model" key={m.id}>
                          <div className="model-row">
                            <div className="mn">
                              <span>{m.label || "名前なし"}</span>
                              <small>{m.model || "モデル名が未入力です"}</small>
                            </div>
                            <button
                              type="button"
                              className="btn btn-small btn-secondary"
                              disabled={t?.state === "run"}
                              onClick={() => test(s, m)}
                            >
                              {t?.state === "run" ? "テスト中" : "接続テスト"}
                            </button>
                            <button
                              type="button"
                              className="btn btn-small btn-secondary"
                              aria-expanded={expanded}
                              onClick={() => setOpenModel(expanded ? null : m.id)}
                            >
                              {expanded ? "閉じる" : "編集"}
                            </button>
                          </div>
                          {t && t.state !== "run" && (
                            <div className={`test-msg ${t.state === "ok" ? "test-ok" : "test-ng"}`}>{t.msg}</div>
                          )}
                          {expanded && (
                            <div className="form">
                              <label className="field">
                                表示名
                                <input value={m.label} onChange={(e) => updateModel(s.id, m.id, { label: e.target.value })} />
                              </label>
                              <label className="field">
                                モデル名（サーバーに送る名前）
                                <input value={m.model} onChange={(e) => updateModel(s.id, m.id, { model: e.target.value })} />
                              </label>
                              <label className="field">
                                プロンプト
                                <textarea value={m.prompt} onChange={(e) => updateModel(s.id, m.id, { prompt: e.target.value })} />
                              </label>
                              <div className="opt">
                                <div className="l">
                                  effort<small>「送らない」のときはサーバーの既定のままです</small>
                                </div>
                                <select
                                  aria-label="effort"
                                  value={m.effort}
                                  onChange={(e) => updateModel(s.id, m.id, { effort: e.target.value as Effort })}
                                >
                                  {EFFORTS.map((v) => (
                                    <option key={v} value={v}>
                                      {EFFORT_LABEL[v]}
                                    </option>
                                  ))}
                                </select>
                              </div>
                              <label className="field">
                                思考の上限トークン（任意）
                                <input
                                  inputMode="numeric"
                                  value={m.budget ?? ""}
                                  placeholder="空欄なら送りません"
                                  onChange={(e) => {
                                    const v = e.target.value.trim();
                                    const n = Number(v);
                                    if (v === "") updateModel(s.id, m.id, { budget: null });
                                    else if (Number.isInteger(n) && n >= 0) updateModel(s.id, m.id, { budget: n });
                                  }}
                                />
                              </label>
                              <div className="form-actions">
                                <button type="button" className="btn btn-small btn-secondary" onClick={() => removeModel(s, m)}>
                                  このモデルを削除
                                </button>
                              </div>
                            </div>
                          )}
                        </div>
                      );
                    })}
                    <div className="model-row model">
                      <select
                        aria-label="追加するモデル"
                        value={template[s.id] ?? MODEL_TEMPLATES[0].key}
                        onChange={(e) => setTemplate((t) => ({ ...t, [s.id]: e.target.value }))}
                      >
                        {MODEL_TEMPLATES.map((t) => (
                          <option key={t.key} value={t.key}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                      <span />
                      <button type="button" className="btn btn-small btn-secondary" onClick={() => addModel(s)}>
                        モデルを追加
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ))}

            {draft && draft.id === null ? (
              <div className="server">
                <div className="server-in">{serverForm}</div>
              </div>
            ) : (
              <div className="server-actions">
                <button
                  type="button"
                  className="btn btn-small btn-secondary"
                  onClick={() => setDraft({ id: null, name: "", url: "http://127.0.0.1:8080", key: "" })}
                >
                  サーバーを追加
                </button>
              </div>
            )}
          </section>
        </div>
      </aside>
    </>
  );
}
