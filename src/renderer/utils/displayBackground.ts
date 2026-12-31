import type { AppConfig } from "../../shared/types";

export const BACKGROUND_CACHE = "launcher-background-v1";

export interface BackgroundRequest {
  game: AppConfig["activeGame"];
  source: string;
  hash: string;
  height: number;
}

// The launcher frame is 3:2. Match CSS cover, anchored at center top.
export function backgroundCrop(
  width: number,
  height: number,
  targetHeight: number,
) {
  const h = Math.min(height, width / 1.5);
  const w = h * 1.5;
  const output = Math.min(targetHeight, Math.floor(h / 2) * 2);
  return { left: (width - w) / 2, w, h, width: output * 1.5, height: output };
}

async function resize({ source, hash, height }: BackgroundRequest) {
  const url = new URL(source);
  if (hash) url.searchParams.set("v", hash);
  const response = await fetch(url, { cache: "no-store" });
  if (!response.ok) throw new Error("Background unavailable");
  const original = await response.blob();
  // Converting an animated WebP or APNG to a bitmap would freeze its first frame.
  if (
    typeof ImageDecoder !== "undefined" &&
    /image\/(webp|png)/.test(original.type)
  ) {
    const decoder = new ImageDecoder({
      data: original.stream(),
      type: original.type,
    });
    try {
      await decoder.tracks.ready;
      if (decoder.tracks.selectedTrack?.animated) return null;
    } finally {
      decoder.close();
    }
  }
  const image = await createImageBitmap(original);
  try {
    const crop = backgroundCrop(image.width, image.height, height);
    const canvas = new OffscreenCanvas(crop.width, crop.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true });
    if (!ctx) throw new Error("Canvas unavailable");
    ctx.imageSmoothingQuality = "high";
    ctx.drawImage(
      image,
      crop.left,
      0,
      crop.w,
      crop.h,
      0,
      0,
      crop.width,
      crop.height,
    );
    return await canvas.convertToBlob({ type: "image/webp", quality: 0.96 });
  } finally {
    image.close();
  }
}

export async function prepareBackground(request: BackgroundRequest) {
  const { source, game, hash, height } = request;
  // One replaceable entry per game, local Cache Storage only. No network request.
  const key = "https://launcher.invalid/background/" + game;
  const version = encodeURIComponent(JSON.stringify([source, hash, height]));
  let cache: Cache | undefined;
  if (hash) {
    try {
      cache = await caches.open(BACKGROUND_CACHE);
      const hit = await cache.match(key);
      if (hit?.headers.get("x-version") === version) {
        const blob = await hit.blob();
        if (blob.size) return blob;
      }
    } catch {
      // Cache Storage may be unavailable in a restricted profile.
    }
  }

  const blob = await resize(request);
  if (cache && blob) {
    const response = new Response(blob, { headers: { "x-version": version } });
    await cache.put(key, response).catch(() => {});
  }
  return blob;
}
