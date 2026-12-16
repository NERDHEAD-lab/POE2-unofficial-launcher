import { afterEach, describe, expect, it, vi } from "vitest";

import { backgroundCrop, prepareBackground } from "./displayBackground";

const request = {
  game: "POE2" as const,
  source: "asset://poe2/1.0/bg.png",
  hash: "first",
  height: 960,
};

function setup() {
  const entries = new Map<string, Response>();
  const put = vi.fn(async (key: string, value: Response) => {
    entries.set(key, value);
  });
  const open = vi.fn(async () => ({
    match: async (key: string) => entries.get(key)?.clone(),
    put,
  }));
  const fetch = vi.fn(async () => new Response("original"));
  const close = vi.fn();
  vi.stubGlobal("caches", { open });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("createImageBitmap", async () => ({
    width: 12000,
    height: 6751,
    close,
  }));
  vi.stubGlobal(
    "OffscreenCanvas",
    class {
      getContext() {
        return { drawImage: vi.fn() };
      }
      async convertToBlob() {
        return new Blob(["resized"]);
      }
    },
  );
  return { entries, put, open, fetch, close };
}

describe("theme display cache", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("matches center top cover for wide and tall images without upscaling", () => {
    expect(backgroundCrop(12000, 6751, 960)).toEqual({
      left: 936.75,
      w: 10126.5,
      h: 6751,
      width: 1440,
      height: 960,
    });
    expect(backgroundCrop(900, 1500, 1440)).toEqual({
      left: 0,
      w: 900,
      h: 600,
      width: 900,
      height: 600,
    });
  });

  it("reuses a persistent entry and replaces it on source, hash or physical size changes", async () => {
    const { entries, fetch, close } = setup();
    await prepareBackground(request);
    await prepareBackground(request);
    expect(fetch).toHaveBeenCalledTimes(1);
    await prepareBackground({ ...request, height: 1440 });
    await prepareBackground({ ...request, height: 1440, hash: "second" });
    await prepareBackground({
      ...request,
      height: 1440,
      hash: "second",
      source: "asset://poe2/other/bg.png",
    });
    expect(entries.size).toBe(1);
    expect(fetch).toHaveBeenCalledTimes(4);
    expect(close).toHaveBeenCalledTimes(4);
    await prepareBackground({ ...request, game: "POE1" });
    expect(entries.size).toBe(2);
  });

  it("still resizes when storage fails and never trusts a missing hash", async () => {
    const { open, put, fetch } = setup();
    open.mockRejectedValueOnce(new Error("disabled"));
    expect((await prepareBackground(request))?.size).toBeGreaterThan(0);
    put.mockRejectedValueOnce(new Error("full"));
    expect((await prepareBackground(request))?.size).toBeGreaterThan(0);
    await prepareBackground({ ...request, hash: "" });
    expect(open).toHaveBeenCalledTimes(2);
    expect(fetch).toHaveBeenCalledTimes(3);
  });
});
