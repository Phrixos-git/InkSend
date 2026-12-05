import { useCallback, useEffect, useRef, useState } from "react";
import { invoke } from "@tauri-apps/api/core";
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

const uid = () => crypto.randomUUID();
const darkQuery = matchMedia("(prefers-color-scheme: dark)");
const TL_TOOL: Record<Tool, string> = { pen: "draw", eraser: "eraser", select: "select" };

function makeStore(doc?: unknown): { store: TLStore; ok: boolean } {
  const store = createTLStore();
  if (doc === undefined) return { store, ok: true };
  try {
    loadSnapshot(store, { document: doc as never });
    return { store, ok: true };
  } catch {
    return { store: createTLStore(), ok: false };
  }
}

const hasShapes = (store: TLStore) => store.allRecords().some((r) => r.typeName === "shape");

export default function App() {
  const [tabs, setTabs] = useState<TabsState | null>(null);
  const [theme, setTheme] = useState<Theme>(null);
  const [osDark, setOsDark] = useState(darkQuery.matches);
  const [tool, setTool] = useState<Tool>("pen");
  const [size, setSize] = useState<Size>("m");
  const [ocrOn, setOcrOn] = useState(false); // 起動時は毎回オフ
  const [mounted, setMounted] = useState<Set<string>>(new Set());
  const [toast, setToast] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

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

  // 自動保存（500ms まとめ）。失敗しても前回のファイルは残る
  useEffect(() => {
    if (!tabs) return;
    const h = window.setTimeout(() => {
      const docs: Record<string, unknown> = {};
      for (const t of tabs.tabs) {
        const s = stores.current.get(t.id);
        if (s) docs[t.id] = getSnapshot(s).document;
      }
      invoke("save_state", { json: serialize({ ...tabs, theme, docs }) }).catch((e) =>
        setError(`自動保存に失敗しました。前回の保存内容は残っています: ${e}`),
      );
    }, 500);
    return () => window.clearTimeout(h);
  }, [tabs, theme, rev]);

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
    const ids = ed.getCurrentPageShapes().filter((s) => s.type !== "image").map((s) => s.id);
    if (!ids.length) return;
    ed.markHistoryStoppingPoint("clear");
    ed.deleteShapes(ids);
    say("書き込みをクリアしました。Ctrl+Z で戻せます");
  };

  const copy = () => say("画像のコピーは次の段階で実装します");
  const ocr = () => say("文字起こしは次の段階で実装します");

  // ショートカット（文字入力中は効かない）
  const keys = useRef({ undo, copy, ocr });
  keys.current = { undo, copy, ocr };
  useEffect(() => {
    const on = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest("input, textarea, select, [contenteditable='true']")) return;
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
        onToggleOcr={setOcrOn}
        onToggleTheme={() => setTheme(resolved === "dark" ? "light" : "dark")}
        onOpenSettings={() => say("設定画面は次の段階で実装します")}
      />
      <main className="stage">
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
          onTool={setTool}
          onSize={setSize}
          onUndo={undo}
          onClear={clear}
          onOcr={ocr}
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
      </main>
    </div>
  );
}
