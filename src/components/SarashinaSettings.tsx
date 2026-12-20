import { useEffect, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { SAMPLE_EXPECT, samplePng } from "../lib/sample";

type KeyStatus = "none" | "keyring" | "memory";
type Feedback = { state: "run" | "ok" | "ng"; msg: string };

const KEY_LABEL: Record<KeyStatus, string> = {
  none: "API キーは未登録です。",
  keyring: "API キーは登録済みです。",
  memory: "資格情報ストアに保存できなかったため、アプリを閉じると API キーが消えます。",
};

export function SarashinaSettings({ open }: { open: boolean }) {
  const [key, setKey] = useState("");
  const [status, setStatus] = useState<KeyStatus>("none");
  const [checking, setChecking] = useState(true);
  const [feedback, setFeedback] = useState<Feedback | null>(null);
  const busy = checking || feedback?.state === "run";

  useEffect(() => {
    invoke<KeyStatus>("sarashina_key_status")
      .then(setStatus)
      .catch(() => setFeedback({ state: "ng", msg: "API キーの登録状況を確認できませんでした。" }))
      .finally(() => setChecking(false));
  }, []);

  useEffect(() => {
    if (!open) setKey("");
  }, [open]);

  const save = async () => {
    setFeedback({ state: "run", msg: "API キーを登録しています。" });
    try {
      setStatus(await invoke<KeyStatus>("set_sarashina_key", { key }));
      setKey("");
      setFeedback(null);
    } catch (error) {
      setFeedback({ state: "ng", msg: String(error) });
    }
  };

  const remove = async () => {
    setFeedback({ state: "run", msg: "API キーを削除しています。" });
    try {
      await invoke("delete_sarashina_key");
      setKey("");
      setStatus("none");
      setFeedback(null);
    } catch (error) {
      setFeedback({ state: "ng", msg: String(error) });
    }
  };

  const test = async () => {
    setFeedback({ state: "run", msg: "Sarashina に見本画像を送っています。" });
    try {
      const png = await samplePng();
      const reply = await invoke<string>("test_sarashina", new Uint8Array(await png.arrayBuffer()));
      setFeedback(reply.includes(SAMPLE_EXPECT)
        ? { state: "ok", msg: `見本の文字（${SAMPLE_EXPECT}）を読み取れました。` }
        : { state: "ng", msg: `応答はありましたが、見本の文字（${SAMPLE_EXPECT}）を読み取れませんでした。` });
    } catch (error) {
      setFeedback({ state: "ng", msg: String(error) });
    }
  };

  return (
    <section>
      <h3>Sarashina</h3>
      <p className="desc">Sarashina Vision で画像の文字起こしをするための設定です。接続テストでは見本画像を送信します。</p>
      <p className={status === "memory" ? "note" : "desc"} id="sarashina-key-status" role="status">
        {checking ? "API キーの登録状況を確認しています。" : KEY_LABEL[status]}
      </p>
      <form className="form" onSubmit={(event) => { event.preventDefault(); if (!busy && key.trim()) void save(); }}>
        <label className="field">
          Sarashina の API キー
          <input
            type="password"
            autoComplete="off"
            spellCheck={false}
            aria-describedby="sarashina-key-status"
            value={key}
            onChange={(event) => setKey(event.target.value)}
            disabled={busy}
          />
        </label>
        <div className="server-actions">
          <button type="submit" className="btn btn-small btn-primary" disabled={busy || !key.trim()}>
            API キーを登録
          </button>
          <button type="button" className="btn btn-small btn-secondary" onClick={remove} disabled={busy || status === "none"}>
            API キーを削除
          </button>
          <button type="button" className="btn btn-small btn-secondary" onClick={test} disabled={busy || status === "none"}>
            接続テスト
          </button>
        </div>
      </form>
      <div role="status" className={feedback ? `test-msg test-${feedback.state}` : undefined}>
        {feedback?.msg}
      </div>
    </section>
  );
}
