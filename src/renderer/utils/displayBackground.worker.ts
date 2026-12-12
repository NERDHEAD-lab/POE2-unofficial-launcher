import { prepareBackground, type BackgroundRequest } from "./displayBackground";

self.onmessage = async ({ data }: MessageEvent<BackgroundRequest>) => {
  // The source remains usable if the codec or the cache is unavailable.
  const blob = await prepareBackground(data).catch(() => null);
  self.postMessage(blob);
};
