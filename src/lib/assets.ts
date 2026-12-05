import { invoke } from "@tauri-apps/api/core";
import type { TLAssetStore } from "tldraw";

const PREFIX = "asset:"; // tldraw の srcUrl 検証が通すプロトコル
const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};

// ファイル名ごとの blob URL。アプリを閉じるまで使い回す
const urls = new Map<string, Promise<string>>();

function blobUrl(name: string, type: string): Promise<string> {
  let url = urls.get(name);
  if (!url) {
    url = invoke<ArrayBuffer>("read_asset", { name }).then((buf) =>
      URL.createObjectURL(new Blob([buf], { type })),
    );
    url.catch(() => urls.delete(name)); // 失敗したら次回また読みに行く
    urls.set(name, url);
  }
  return url;
}

/** 貼った画像を app data dir の assets/ に置き、状態には参照だけを持たせる */
export const assetStore: TLAssetStore = {
  async upload(_asset, file) {
    const ext = EXT[file.type] ?? file.name.split(".").pop() ?? "";
    const name = await invoke<string>("save_asset", new Uint8Array(await file.arrayBuffer()), {
      headers: { "x-ext": ext },
    });
    return { src: PREFIX + name };
  },
  resolve(asset) {
    const src = asset.props.src;
    if (!src?.startsWith(PREFIX)) return src;
    const mime = "mimeType" in asset.props ? asset.props.mimeType : null;
    return blobUrl(src.slice(PREFIX.length), mime ?? "");
  },
};
