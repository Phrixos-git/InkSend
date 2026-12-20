import { invoke } from "@tauri-apps/api/core";

const EXT: Record<string, string> = {
  "image/png": "png",
  "image/jpeg": "jpg",
  "image/gif": "gif",
  "image/webp": "webp",
  "image/svg+xml": "svg",
};
const MIME: Record<string, string> = Object.fromEntries(Object.entries(EXT).map(([m, e]) => [e, m]));

/** 貼った画像を app data dir の assets/ に置き、ファイル名を返す */
export async function saveAsset(file: File): Promise<string> {
  const ext = EXT[file.type] ?? file.name.split(".").pop() ?? "";
  return invoke<string>("save_asset", new Uint8Array(await file.arrayBuffer()), {
    headers: { "x-ext": ext },
  });
}

// ファイル名ごとの blob URL と読み込んだ画像。アプリを閉じるまで使い回す
const urls = new Map<string, Promise<string>>();
const images = new Map<string, Promise<HTMLImageElement>>();
const ready = new Map<string, HTMLImageElement>();

/** read_asset で読んだバイト列の blob URL(同じオリジンなので書き出し時にキャンバスが汚染されない) */
export function assetUrl(name: string): Promise<string> {
  let url = urls.get(name);
  if (!url) {
    const type = MIME[name.split(".").pop() ?? ""] ?? "";
    url = invoke<ArrayBuffer>("read_asset", { name }).then((buf) =>
      URL.createObjectURL(new Blob([buf], { type })),
    );
    url.catch(() => urls.delete(name)); // 失敗したら次回また読みに行く
    urls.set(name, url);
  }
  return url;
}

/** 画像を読み込む。読み込み済みなら同じものを返す */
export function loadImage(name: string): Promise<HTMLImageElement> {
  let p = images.get(name);
  if (!p) {
    p = assetUrl(name).then(
      (url) =>
        new Promise<HTMLImageElement>((resolve, reject) => {
          const img = new Image();
          img.onload = () => {
            ready.set(name, img);
            resolve(img);
          };
          img.onerror = () => reject(new Error(`画像を読み込めませんでした: ${name}`));
          img.src = url;
        }),
    );
    p.catch(() => images.delete(name));
    images.set(name, p);
  }
  return p;
}

/** 読み込み済みの画像(まだなら undefined) */
export const loadedImage = (name: string): HTMLImageElement | undefined => ready.get(name);
