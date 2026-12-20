import { useCallback, useEffect, useRef } from "react";
import { Doc, Rect, Size, Stroke, addPoint, hitStrokes, removeItems, selectionRect } from "../lib/board";
import { INK, drawDoc, drawStroke } from "../lib/render";
import { loadImage, loadedImage } from "../lib/assets";
import type { Tool } from "./Dock";

type Props = {
  doc: Doc;
  selection: Rect | null;
  tool: Tool;
  size: Size;
  dark: boolean;
  onCommit: (doc: Doc) => void;
  onSelection: (rect: Rect | null) => void;
  onFiles: (files: File[]) => void;
};

/** 描いている途中の状態。終わるまで React の状態にしない */
type Live =
  | { kind: "pen"; stroke: Stroke }
  | { kind: "eraser"; x: number; y: number; ids: Set<string> }
  | { kind: "select"; x0: number; y0: number; x1: number; y1: number };

const imageFiles = (list: FileList | null | undefined) =>
  Array.from(list ?? []).filter((f) => f.type.startsWith("image/"));

/** 1 つのタブのキャンバス。座標はキャンバスの左上を原点とする CSS ピクセル */
export function Board({ doc, selection, tool, size, dark, onCommit, onSelection, onFiles }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const live = useRef<Live | null>(null);
  const props = useRef({ doc, selection, tool, size, dark, onCommit, onSelection });
  props.current = { doc, selection, tool, size, dark, onCommit, onSelection };

  const draw = useCallback(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx) return;
    const p = props.current;
    const l = live.current;
    const dpr = window.devicePixelRatio || 1;
    const color = p.dark ? INK.dark : INK.light;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    drawDoc(ctx, p.doc, color, l?.kind === "eraser" ? l.ids : undefined);
    if (l?.kind === "pen") drawStroke(ctx, l.stroke.pts, l.stroke.size);
    const sel =
      l?.kind === "select" ? selectionRect(l.x0, l.y0, l.x1, l.y1) : p.tool === "select" ? p.selection : null;
    if (sel) {
      ctx.save();
      ctx.lineWidth = 1;
      ctx.setLineDash([5, 4]);
      ctx.globalAlpha = 0.7;
      ctx.strokeRect(sel.x + 0.5, sel.y + 0.5, sel.w, sel.h);
      ctx.restore();
    }
  }, []);

  // ウィンドウの大きさに合わせる(描いたものの座標は変えない)
  useEffect(() => {
    const c = canvas.current;
    if (!c) return;
    const fit = () => {
      const dpr = window.devicePixelRatio || 1;
      c.width = Math.round(c.clientWidth * dpr);
      c.height = Math.round(c.clientHeight * dpr);
      draw();
    };
    const ro = new ResizeObserver(fit);
    ro.observe(c);
    fit();
    return () => ro.disconnect();
  }, [draw]);

  useEffect(draw, [doc, selection, tool, dark, draw]);

  // 画像は読み込めたら描き直す
  useEffect(() => {
    for (const it of doc.items) {
      if (it.kind === "image" && !loadedImage(it.name)) loadImage(it.name).then(draw, () => {});
    }
  }, [doc, draw]);

  const onPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || live.current) return;
    const c = e.currentTarget;
    const box = c.getBoundingClientRect();
    const at = (ev: PointerEvent) => [ev.clientX - box.left, ev.clientY - box.top] as const;
    const [x, y] = at(e.nativeEvent);
    const p = props.current;
    const id = e.pointerId;
    if (p.tool === "pen") live.current = { kind: "pen", stroke: { kind: "stroke", id: crypto.randomUUID(), size: p.size, pts: [x, y] } };
    else if (p.tool === "eraser") live.current = { kind: "eraser", x, y, ids: new Set(hitStrokes(p.doc, x, y, x, y)) };
    else live.current = { kind: "select", x0: x, y0: y, x1: x, y1: y };
    draw();

    const move = (ev: PointerEvent) => {
      const l = live.current;
      if (!l || ev.pointerId !== id) return;
      const list = ev.getCoalescedEvents?.() ?? [];
      for (const pe of list.length ? list : [ev]) {
        const [px, py] = at(pe);
        if (l.kind === "pen") l.stroke.pts = addPoint(l.stroke.pts, px, py);
        else if (l.kind === "eraser") {
          for (const hit of hitStrokes(props.current.doc, l.x, l.y, px, py)) l.ids.add(hit);
          l.x = px;
          l.y = py;
        } else {
          l.x1 = px;
          l.y1 = py;
        }
      }
      draw();
    };
    const end = (ev: PointerEvent) => {
      if (ev.pointerId !== id) return;
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", end);
      window.removeEventListener("pointercancel", end);
      const l = live.current;
      live.current = null;
      const cur = props.current;
      if (l && ev.type === "pointerup") {
        if (l.kind === "pen") cur.onCommit({ items: [...cur.doc.items, l.stroke] });
        else if (l.kind === "eraser" && l.ids.size) cur.onCommit(removeItems(cur.doc, l.ids));
        else if (l.kind === "select") cur.onSelection(selectionRect(l.x0, l.y0, l.x1, l.y1));
      }
      draw();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", end);
    window.addEventListener("pointercancel", end);
  };

  return (
    <canvas
      ref={canvas}
      className="board"
      onPointerDown={onPointerDown}
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => {
        e.preventDefault();
        const files = imageFiles(e.dataTransfer?.files);
        if (files.length) onFiles(files);
      }}
    />
  );
}
