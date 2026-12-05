import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import {
  DefaultSizeStyle,
  Editor,
  TLStore,
  Tldraw,
  createTLStore,
  getSnapshot,
  loadSnapshot,
} from "tldraw";
import "tldraw/tldraw.css";
import "./App.css";
import { TopBar } from "./components/TopBar";
import { Dock, Size, Tool } from "./components/Dock";
import {
  TabsState,
  addTab,
  closeTab,
  createInitial,
  moveTab,
  renameTab,
  selectTab,
} from "./lib/tabs";
import { Theme, parse, serialize } from "./lib/persist";
import { assetStore } from "./lib/assets";
import { fitCentered } from "./lib/geometry";
import { onWhite, toDataUrl } from "./lib/png";
import { Settings as SettingsT, chatBody, defaultSettings, findModel } from "./lib/settings";
import {
  NDL_ID,
  OcrResult,
  STAGE_LABEL,
  Stage,
  editResult,
  engineLabel,
  engineOptions,
  isCancelled,
  readReply,
} from "./lib/ocr";
import { Held, PadButton, PenEvent, PenState, nextSize, padStep, penStep } from "./lib/pad";
import { Settings } from "./components/Settings";
import { OcrPanel } from "./components/OcrPanel";
import { OcrStatus, OcrStatusView } from "./components/OcrStatus";

/** 実行中の文字起こし。`n` が今の番号と違う結果は捨てる */
type Job = { n: number; tabId: string; tabName: string; engine: string; stage: Stage };
/** 終わった後の表示（実行中の表示は Job から作る） */
type After =
  | { kind: "cancelled"; tabName: string }
  | { kind: "done"; tabId: string; tabName: string; sec: number }
  | { kind: "error"; tabId: string; engine: string; message: string };

const uid = () => crypto.randomUUID();
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const TL_TOOL: Record<Tool, string> = { pen: "draw", eraser: "eraser", select: "select" };
const PEN_TYPE: Record<string, PenEvent["type"]> = {
  pointerdown: "down",
  pointermove: "move",
  pointerup: "up",
  pointercancel: "cancel",
};

function makeStore(doc?: unknown): { store: TLStore; ok: boolean } {
  const store = createTLStore({ assets: assetStore });
  if (doc === undefined) return { store, ok: true };
  try {
    loadSnapshot(store, { document: doc as never });
    return { store, ok: true };
  } catch {
    return { store: createTLStore({ assets: assetStore }), ok: false };
  }
}

/** 画像まわりの決まりをエディタに登録する(貼った画像は表示範囲に収める・消しゴムで消さない) */
function setupImages(ed: Editor) {
  const fitted = new Set<string>(); // やり直しで再作成された画像は動かさない
  ed.sideEffects.registerAfterCreateHandler("shape", (shape, source) => {
    if (shape.type !== "image" || source !== "user" || fitted.has(shape.id)) return;
    fitted.add(shape.id);
    const { w, h } = shape.props as { w: number; h: number };
    const v = ed.getViewportPageBounds();
    const r = fitCentered(w, h, { x: v.x, y: v.y, w: v.w, h: v.h });
    ed.updateShape({ id: shape.id, type: "image", x: r.x, y: r.y, props: { w: r.w, h: r.h } });
  });
  ed.sideEffects.registerBeforeChangeHandler("instance_page_state", (_prev, next) => {
    const ids = next.erasingShapeIds.filter((id) => ed.getShape(id)?.type !== "image");
    return ids.length === next.erasingShapeIds.length ? next : { ...next, erasingShapeIds: ids };
  });
  ed.sideEffects.registerBeforeDeleteHandler("shape", (shape) => {
    if (shape.type === "image" && ed.isInAny("eraser.pointing", "eraser.erasing")) return false; // 消しゴムでは消さない
  });
}

const hasShapes = (store: TLStore) => store.allRecords().some((r) => r.typeName === "shape");

export default function App() {
  const [tabs, setTabs] = useState<TabsState | null>(null);
  const [theme, setTheme] = useState<Theme>(null);
  const [osDark, setOsDark] = useState(darkQuery.matches);
  const [tool, setTool] = useState<Tool>("pen");
  const [size, setSize] = useState<Size>("m");
  const [ocrOn, setOcrOn] = useState(false); // 起動時は毎回オフ
  const [clearImages, setClearImages] = useState(false); // 起動時は毎回オフ
  const [mounted, setMounted] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [settings, setSettings] = useState<SettingsT>(defaultSettings);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [ocr, setOcr] = useState<Record<string, OcrResult>>({});
  const [job, setJob] = useState<Job | null>(null);
  const [after, setAfter] = useState<After | null>(null);
  const jobNo = useRef(0);

  const stores = useRef(new Map<string, TLStore>());
  const editors = useRef(new Map<string, Editor>());
  const started = useRef(false);
  const [rev, setRev] = useState(0); // 描画の変更で自動保存を起こす

  const resolved: "light" | "dark" = theme ?? (osDark ? "dark" : "light");

  const say = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((t) => (t === msg ? null : t)), 2200);
  }, []);

  const storeFor = useCallback((id: string, doc?: unknown) => {
    let s = stores.current.get(id);
    if (!s) {
      const made = makeStore(doc);
      s = made.store;
      if (!made.ok) setError("一部のタブを復元できませんでした。空のタブとして開きます。");
      s.listen(() => setRev((r) => r + 1), { scope: "document", source: "user" });
      stores.current.set(id, s);
    }
    return s;
  }, []);

  // 起動時の復元
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    (async () => {
      let raw: string | null = null;
      try {
        raw = await invoke<string | null>("load_state");
      } catch (e) {
        setError(`保存データを読み込めませんでした: ${e}`);
      }
      const p = raw ? parse(raw) : null;
      if (raw && !p) {
        await invoke("quarantine_state").catch(() => {});
        setError("保存データが壊れていたため、空のタブで始めます。壊れたデータは state.broken.json に残しています。");
      }
      const st = p ? { tabs: p.tabs, activeId: p.activeId } : createInitial(uid());
      for (const t of st.tabs) storeFor(t.id, p?.docs[t.id]);
      setTheme(p?.theme ?? null);
      setSettings(p?.settings ?? defaultSettings());
      setOcr(p?.ocr ?? {});
      setMounted(new Set([st.activeId]));
      setTabs(st);
    })();
  }, [storeFor]);

  // OS のテーマ変更に追従
  useEffect(() => {
    const on = (e: MediaQueryListEvent) => setOsDark(e.matches);
    darkQuery.addEventListener("change", on);
    return () => darkQuery.removeEventListener("change", on);
  }, []);

  useEffect(() => {
    if (theme) document.documentElement.dataset.theme = theme;
    else delete document.documentElement.dataset.theme;
    editors.current.forEach((ed) => ed.setColorMode(resolved));
  }, [theme, resolved]);

  // タブレットの範囲をウィンドウに合わせる（Hyprland のときだけ Rust 側が働く）
  const loaded = tabs !== null;
  const fitTablet = settings.fitTablet;
  useEffect(() => {
    if (loaded) invoke("fit_tablet", { on: fitTablet }).catch(() => {});
  }, [loaded, fitTablet]);

  // 自動保存（500ms まとめ）。失敗しても前回のファイルは残る
  useEffect(() => {
    if (!tabs) return;
    const h = window.setTimeout(() => {
      const docs: Record<string, unknown> = {};
      for (const t of tabs.tabs) {
        const s = stores.current.get(t.id);
        if (s) docs[t.id] = getSnapshot(s).document;
      }
      invoke("save_state", { json: serialize({ ...tabs, theme, settings, docs, ocr }) }).catch((e) =>
        setError(`自動保存に失敗しました。前回の保存内容は残っています: ${e}`),
      );
    }, 500);
    return () => window.clearTimeout(h);
  }, [tabs, theme, settings, ocr, rev]);

  // 完了は 4 秒、中止は 2.5 秒で消す。失敗は押すまで残す
  useEffect(() => {
    if (!after || after.kind === "error") return;
    const h = window.setTimeout(() => setAfter((a) => (a === after ? null : a)), after.kind === "done" ? 4000 : 2500);
    return () => window.clearTimeout(h);
  }, [after]);

  const activeEditor = () => (tabs ? editors.current.get(tabs.activeId) : undefined);

  const applyTool = useCallback(
    (ed: Editor) => {
      ed.setCurrentTool(TL_TOOL[tool]);
      ed.setStyleForNextShapes(DefaultSizeStyle, size);
    },
    [tool, size],
  );

  useEffect(() => {
    if (!tabs) return;
    const ed = editors.current.get(tabs.activeId);
    if (ed) applyTool(ed);
  }, [tabs?.activeId, applyTool]);

  const onSelect = (id: string) => {
    setTabs((s) => (s ? selectTab(s, id) : s));
    setMounted((m) => (m.has(id) ? m : new Set(m).add(id)));
  };

  const onAdd = () => {
    const id = uid();
    storeFor(id);
    setTabs((s) => (s ? addTab(s, id) : s));
    setMounted((m) => new Set(m).add(id));
  };

  const onClose = (id: string) => {
    if (!tabs) return;
    const s = stores.current.get(id);
    const name = tabs.tabs.find((t) => t.id === id)?.name ?? "";
    if (s && hasShapes(s) && !confirm(`「${name}」を閉じますか？ 描いた内容は消えます。`)) return;
    if (job?.tabId === id) stopJob(false);
    setOcr(({ [id]: _, ...rest }) => rest);
    const newId = uid();
    const next = closeTab(tabs, id, newId);
    stores.current.delete(id);
    editors.current.delete(id);
    if (next.tabs.some((t) => t.id === newId)) storeFor(newId);
    setTabs(next);
    setMounted((m) => {
      const n = new Set(m);
      n.delete(id);
      n.add(next.activeId);
      return n;
    });
  };

  const undo = () => activeEditor()?.undo();

  const clear = () => {
    const ed = activeEditor();
    if (!ed) return;
    const ids = ed
      .getCurrentPageShapes()
      .filter((s) => clearImages || s.type !== "image")
      .map((s) => s.id);
    if (!ids.length) return;
    ed.markHistoryStoppingPoint("clear");
    ed.deleteShapes(ids);
    say(clearImages ? "すべてクリアしました。Ctrl+Z で戻せます" : "書き込みをクリアしました。Ctrl+Z で戻せます");
  };

  const addImages = (files: File[]) => {
    const ed = activeEditor();
    if (!ed) return;
    ed.putExternalContent({ type: "files", files, point: ed.getViewportPageBounds().center });
  };

  /** コピーと文字起こしの対象: 選択中の図形、なければ全図形 */
  const targetIds = (ed: Editor) => {
    const selected = ed.getSelectedShapeIds();
    return { selected: selected.length > 0, ids: selected.length ? selected : ed.getCurrentPageShapes().map((s) => s.id) };
  };

  const copy = async () => {
    const ed = activeEditor();
    if (!ed) return;
    const { selected, ids } = targetIds(ed);
    if (!ids.length) return say("描画がありません");
    try {
      const { blob } = await ed.toImage(ids, { format: "png", background: false, darkMode: false, padding: 32 });
      const clear = settings.copyBg === "transparent";
      const png = clear ? blob : await onWhite(blob);
      await invoke("copy_png", new Uint8Array(await png.arrayBuffer()));
      const what = selected ? "選択範囲をコピーしました" : "画像をコピーしました";
      say(clear ? `透過PNGで${what}` : what);
    } catch (e) {
      setError(`画像をコピーできませんでした: ${e}`);
    }
  };
  // ---------- 文字起こし ----------
  const tabsRef = useRef(tabs);
  tabsRef.current = tabs;

  /** 実行中の処理を止める。`show` なら「中止しました」を出す */
  const stopJob = (show: boolean) => {
    if (!job) return;
    jobNo.current++;
    invoke("cancel_ocr").catch(() => {});
    setJob(null);
    setAfter(show ? { kind: "cancelled", tabName: job.tabName } : null);
  };

  const runOcr = async (tabId = tabs?.activeId) => {
    const ed = tabId ? editors.current.get(tabId) : undefined;
    if (!ocrOn || job || !tabs || !tabId || !ed) return;
    const { ids } = targetIds(ed);
    if (!ids.length) return say("描画がありません");
    const n = ++jobNo.current;
    const tabName = tabs.tabs.find((t) => t.id === tabId)?.name ?? "";
    const engine = engineLabel(settings, settings.engine);
    const found = settings.engine === NDL_ID ? null : findModel(settings, settings.engine);
    const stage = (s: Stage) => setJob((j) => (j?.n === n ? { ...j, stage: s } : j));
    const started = performance.now();
    setAfter(null);
    setJob({ n, tabId, tabName, engine, stage: "prepare" });
    try {
      const { blob } = await ed.toImage(ids, { format: "png", background: false, darkMode: false, padding: 32 });
      const png = settings.ocrBg === "transparent" ? blob : await onWhite(blob);
      if (jobNo.current !== n) return;
      let reply: string;
      if (found) {
        stage("send");
        const body = JSON.stringify(chatBody(found.model, await toDataUrl(png)));
        reply = await invoke<string>("ocr_llm", { serverId: found.server.id, url: found.server.url, body });
      } else {
        stage("ndl");
        reply = await invoke<string>("ocr_ndl", new Uint8Array(await png.arrayBuffer()), {
          headers: { "x-resident": settings.ndlMode === "resident" ? "1" : "0" },
        });
      }
      if (jobNo.current !== n) return;
      const r = readReply(reply);
      if (!r.ok) throw r.error;
      setJob(null);
      if (!tabsRef.current?.tabs.some((t) => t.id === tabId)) return; // タブが消えていれば捨てる
      setOcr((o) => ({ ...o, [tabId]: { text: r.text, engine, at: new Date().toISOString() } }));
      setAfter({ kind: "done", tabId, tabName, sec: (performance.now() - started) / 1000 });
    } catch (e) {
      if (jobNo.current !== n) return;
      setJob(null);
      if (isCancelled(e)) setAfter({ kind: "cancelled", tabName });
      else setAfter({ kind: "error", tabId, engine, message: String(e) });
    }
  };

  const onToggleOcr = (on: boolean) => {
    if (!on) {
      if (job) {
        stopJob(false);
        say("文字起こしをオフにしたので、処理を中止しました");
      }
      setAfter(null);
      invoke("stop_ndl").catch(() => {});
    }
    setOcrOn(on);
  };

  const onEngine = (id: string) => {
    if (job) {
      stopJob(false);
      say("モデルを変えたので、実行中の文字起こしを中止しました");
    }
    if (id !== NDL_ID) invoke("stop_ndl").catch(() => {});
    setSettings((s) => ({ ...s, engine: id }));
  };

  const copyText = async () => {
    const text = tabs ? ocr[tabs.activeId]?.text ?? "" : "";
    if (!text.trim()) return say("コピーするテキストがありません");
    try {
      await invoke("copy_text", { text });
      say("テキストをコピーしました");
    } catch (e) {
      setError(`テキストをコピーできませんでした: ${e}`);
    }
  };

  const statusView: OcrStatusView | null = job
    ? { kind: "running", tabName: job.tabName, engine: job.engine, stage: STAGE_LABEL[job.stage] }
    : after?.kind === "done"
      ? { kind: "done", tabName: after.tabName, sec: after.sec, away: after.tabId !== tabs?.activeId }
      : after;

  // ショートカット（文字入力中は効かない）
  // ExpressKey とサイドスイッチ（「押している間」に覚えた道具は held に持つ）
  const held = useRef<Held>({});
  const onPad = (button: PadButton, down: boolean) => {
    const r = padStep(held.current, settings.pad, button, down, tool);
    held.current = r.held;
    const fx = r.effect;
    if (!fx) return;
    if (fx.kind === "tool") return setTool(fx.tool);
    if (fx.act === "undo") undo();
    else if (fx.act === "redo") activeEditor()?.redo();
    else if (fx.act === "clear") clear();
    else if (fx.act === "copy") void copy();
    else if (fx.act === "ocr") {
      if (ocrOn) void runOcr();
      else say("文字起こしがオフです");
    } else if (fx.act === "width") setSize(nextSize(size));
  };

  const keys = useRef({ undo, copy, ocr: () => {}, pad: onPad });
  keys.current = { undo, copy, ocr: () => void runOcr(), pad: onPad };

  useEffect(() => {
    const un = listen<{ button: PadButton; down: boolean }>("pad", (e) =>
      keys.current.pad(e.payload.button, e.payload.down),
    );
    return () => void un.then((f) => f());
  }, []);

  // tldraw にはペン先（主ボタン）の操作だけを渡す。サイドスイッチ自体は Rust が evdev で読む
  useEffect(() => {
    let st: PenState = { side: false, tip: false };
    let synthetic = false;
    const on = (e: PointerEvent) => {
      if (synthetic) return;
      const r = penStep(st, { type: PEN_TYPE[e.type], button: e.button, buttons: e.buttons });
      st = r.state;
      if (r.block) {
        e.preventDefault();
        e.stopImmediatePropagation();
      }
      if (r.synth && e.target) {
        const down = r.synth === "down";
        synthetic = true;
        e.target.dispatchEvent(
          new PointerEvent(down ? "pointerdown" : "pointerup", {
            bubbles: true,
            cancelable: true,
            composed: true,
            pointerId: e.pointerId,
            pointerType: e.pointerType,
            isPrimary: e.isPrimary,
            clientX: e.clientX,
            clientY: e.clientY,
            screenX: e.screenX,
            screenY: e.screenY,
            pressure: down ? e.pressure || 0.5 : 0,
            tiltX: e.tiltX,
            tiltY: e.tiltY,
            button: 0,
            buttons: down ? 1 : 0,
            altKey: e.altKey,
            ctrlKey: e.ctrlKey,
            metaKey: e.metaKey,
            shiftKey: e.shiftKey,
          }),
        );
        synthetic = false;
      }
    };
    const menu = (e: MouseEvent) => {
      if (!(e.target as HTMLElement | null)?.closest?.("input, textarea")) e.preventDefault();
    };
    const types = Object.keys(PEN_TYPE);
    for (const t of types) window.addEventListener(t, on as EventListener, true);
    window.addEventListener("contextmenu", menu, true);
    return () => {
      for (const t of types) window.removeEventListener(t, on as EventListener, true);
      window.removeEventListener("contextmenu", menu, true);
    };
  }, []);
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true'], .sheet")) return;
      const k = e.key.toLowerCase();
      const mod = e.ctrlKey || e.metaKey;
      let handled = true;
      if (mod && e.shiftKey && k === "c") keys.current.copy();
      else if (mod && e.shiftKey && k === "t") keys.current.ocr();
      else if (mod && !e.shiftKey && k === "z") keys.current.undo();
      else if (!mod && !e.altKey && k === "p") setTool("pen");
      else if (!mod && !e.altKey && k === "e") setTool("eraser");
      else if (!mod && !e.altKey && k === "s") setTool("select");
      else handled = false;
      if (handled) {
        e.preventDefault();
        e.stopPropagation();
      }
    };
    window.addEventListener("keydown", on, true);
    return () => window.removeEventListener("keydown", on, true);
  }, []);

  if (!tabs) return <div className="app" />;

  return (
    <div className="app">
      <TopBar
        tabs={tabs.tabs}
        activeId={tabs.activeId}
        ocrOn={ocrOn}
        theme={resolved}
        onSelect={onSelect}
        onAdd={onAdd}
        onRename={(id, name) => setTabs((s) => (s ? renameTab(s, id, name) : s))}
        onClose={onClose}
        onMove={(from, to) => setTabs((s) => (s ? moveTab(s, from, to) : s))}
        onToggleOcr={onToggleOcr}
        onToggleTheme={() => setTheme(resolved === "dark" ? "light" : "dark")}
        onOpenSettings={() => setSheetOpen(true)}
      />
      <Settings
        open={sheetOpen}
        settings={settings}
        onChange={setSettings}
        onClose={() => setSheetOpen(false)}
      />
      <main className="work">
        <div className="stage">
          {tabs.tabs
            .filter((t) => mounted.has(t.id))
            .map((t) => {
              const active = t.id === tabs.activeId;
              return (
                <div
                  key={t.id}
                  className="canvas-host"
                  style={active ? undefined : { visibility: "hidden", pointerEvents: "none" }}
                  aria-hidden={!active}
                >
                  <Tldraw
                    store={storeFor(t.id)}
                    hideUi
                    onMount={(ed) => {
                      editors.current.set(t.id, ed);
                      setupImages(ed);
                      ed.setColorMode(resolved);
                      applyTool(ed);
                    }}
                  />
                </div>
              );
            })}
          <Dock
            tool={tool}
            size={size}
            ocrOn={ocrOn}
            ocrBusy={job !== null}
            onTool={setTool}
            onSize={setSize}
            onUndo={undo}
            onClear={clear}
            clearImages={clearImages}
            onClearImages={setClearImages}
            onAddImages={addImages}
            onOcr={() => void runOcr()}
            onCopy={copy}
          />
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button type="button" className="btn btn-small btn-secondary" onClick={() => setError(null)}>
                閉じる
              </button>
            </div>
          )}
          <div className={`toast${toast ? " show" : ""}`} role="status">
            {toast}
          </div>
        </div>
        {ocrOn && (
          <OcrPanel
            tabName={tabs.tabs.find((t) => t.id === tabs.activeId)?.name ?? ""}
            result={ocr[tabs.activeId]}
            options={engineOptions(settings)}
            engine={settings.engine}
            onEngine={onEngine}
            onEdit={(text) =>
              setOcr((o) => ({ ...o, [tabs.activeId]: editResult(o[tabs.activeId], text, new Date().toISOString()) }))
            }
            onClear={() => setOcr(({ [tabs.activeId]: _, ...rest }) => rest)}
            onCopy={copyText}
          />
        )}
      </main>
      <OcrStatus
        view={statusView}
        onCancel={() => stopJob(true)}
        onGo={() => {
          if (after?.kind === "done") onSelect(after.tabId);
          setAfter(null);
        }}
        onClose={() => setAfter(null)}
        onRetry={() => {
          if (after?.kind !== "error") return;
          setAfter(null);
          onSelect(after.tabId);
          void runOcr(after.tabId);
        }}
      />
    </div>
  );
}
