import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import GameBackground from "./GameBackground";
import bgPoe from "../assets/poe1/bg-keepers.png";

import type { BackgroundRequest } from "../utils/displayBackground";

const workers = vi.hoisted(
  () =>
    [] as {
      request: BackgroundRequest;
      finish: (blob: Blob | null) => void;
      terminate: () => void;
    }[],
);
vi.mock("../utils/displayBackground.worker?worker&inline", () => ({
  default: class {
    terminate = vi.fn();
    onmessage!: (msg: { data: Blob | null }) => void;
    postMessage(request: BackgroundRequest) {
      workers.push({
        request,
        finish: (data) => this.onmessage({ data }),
        terminate: this.terminate,
      });
    }
  },
}));

const colors = { text: "", accent: "", footer: "" };
const cache = {
  POE1: { ...colors, assetPath: "asset://poe1/a/bg.png", hash: "one" },
  POE2: { ...colors, assetPath: "asset://poe2/b/bg.png", hash: "two" },
};

describe("game background", () => {
  let root: Root;
  let host: HTMLDivElement;
  let changeDpi: () => void;
  const revoke = vi.fn();
  const show = (game: "POE1" | "POE2", frameHeight = 960) =>
    act(async () =>
      root.render(
        <GameBackground
          game={game}
          ready
          cache={cache}
          frameHeight={frameHeight}
        />,
      ),
    );
  const tick = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });
  const displayed = () => host.querySelector("div")?.style.backgroundImage;

  beforeEach(() => {
    vi.useFakeTimers();
    workers.length = 0;
    revoke.mockClear();
    vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
    vi.stubGlobal("devicePixelRatio", 1.25);
    vi.stubGlobal("matchMedia", () => ({
      addEventListener: (_: string, cb: () => void) => {
        changeDpi = cb;
      },
      removeEventListener: vi.fn(),
    }));
    let id = 0;
    vi.stubGlobal(
      "URL",
      class extends URL {
        static createObjectURL() {
          return "blob:test-" + ++id;
        }
        static revokeObjectURL = revoke;
      },
    );
    vi.stubGlobal(
      "Image",
      class {
        async decode() {}
      },
    );
    host = document.createElement("div");
    root = createRoot(host);
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it("prepares both games once and keeps rapid switches independent of worker completion order", async () => {
    await show("POE1");
    expect(workers.map((w) => w.request.height)).toEqual([1200, 1200]);
    await show("POE2");
    await tick(425);
    await show("POE1");
    await tick(50);
    await act(async () => workers[0].finish(new Blob()));
    await act(async () => workers[1].finish(new Blob()));
    expect(displayed()).toContain("blob:test-1");
    await show("POE2");
    await tick(450);
    expect(displayed()).toContain("blob:test-2");
    expect(workers).toHaveLength(2);
  });

  it("debounces size and DPI changes, retaining the previous frame until the latest is ready", async () => {
    await show("POE1");
    await act(async () => workers[0].finish(new Blob()));
    await show("POE1", 850);
    await tick(200);
    await show("POE1", 800);
    await tick(249);
    expect(workers).toHaveLength(2);
    await tick(1);
    expect(workers[2].request.height).toBe(1000);
    vi.stubGlobal("devicePixelRatio", 2);
    changeDpi();
    await tick(250);
    expect(workers[2].terminate).toHaveBeenCalled();
    expect(workers[4].request.height).toBe(1600);
    expect(displayed()).toContain("blob:test-1");
    await act(async () => workers[4].finish(new Blob()));
    await act(async () => workers[2].finish(new Blob()));
    expect(displayed()).toContain("blob:test-2");
    expect(revoke).toHaveBeenCalledWith("blob:test-1");
    expect(revoke).toHaveBeenCalledWith("blob:test-3");
  });

  it("uses the original when conversion fails", async () => {
    await show("POE2");
    await act(async () => workers[1].finish(null));
    expect(displayed()).toContain(cache.POE2.assetPath);
  });

  it("keeps the old URL for the full fade when a bundled theme replaces a downloaded one", async () => {
    await show("POE1");
    await act(async () => workers[0].finish(new Blob()));
    const updated = {
      ...cache,
      POE1: { ...colors, assetPath: bgPoe, hash: "bundled" },
    };
    await act(async () =>
      root.render(
        <GameBackground game="POE1" ready cache={updated} frameHeight={960} />,
      ),
    );
    expect(workers[2].request.source).toBe(
      new URL(bgPoe, document.baseURI).href,
    );
    await act(async () => workers[2].finish(new Blob()));
    await tick(399);
    expect(displayed()).toContain("blob:test-1");
    expect(host.querySelector("div")?.style.opacity).toBe("0");
    expect(revoke).not.toHaveBeenCalled();
    await tick(1);
    expect(displayed()).toContain("blob:test-2");
    expect(revoke).toHaveBeenCalledWith("blob:test-1");
    await tick(50);
    expect(host.querySelector("div")?.style.opacity).toBe("1");
  });
});
