// @vitest-environment node
import { EventEmitter } from "node:events";

import { it, expect, vi } from "vitest";

import { checkShortcutSite, iconLinks } from "../services/shortcut-site";

const network = vi.hoisted(() => ({ lookup: vi.fn(), get: vi.fn() }));
vi.mock("node:dns/promises", () => ({ lookup: network.lookup }));
vi.mock("node:https", () => ({ get: network.get }));
it("resolves page-relative icons, ignores non-web protocols and retains the standard fallback", () => {
  expect(
    iconLinks({
      url: new URL("https://site.example/builds/one"),
      type: "text/html",
      bytes: Buffer.from(
        '<head><link rel="icon" href="file:///foo"><link href="img/logo.png" rel="shortcut icon"></head>',
      ),
    }),
  ).toEqual([
    "https://site.example/builds/img/logo.png",
    "https://site.example/favicon.ico",
  ]);
});
it("checks DNS before connecting, including redirects and icon fallback", async () => {
  network.lookup.mockImplementation(async (host: string) => ({
    address: host === "public.example" ? "93.184.216.34" : "127.0.0.1",
  }));
  const resolved = vi.fn();
  network.get.mockImplementation((_url, options, done) => {
    const reply = Object.assign(new EventEmitter(), {
      headers: { location: "https://private.example/hidden" },
      statusCode: 302,
      destroy: vi.fn(),
    });
    options.lookup("public.example", {}, resolved);
    done(reply);
    return new EventEmitter();
  });
  expect(await checkShortcutSite("https://private.example")).toEqual({
    reached: false,
  });
  expect(network.get).not.toHaveBeenCalled();
  expect(await checkShortcutSite("https://public.example")).toEqual({
    reached: false,
  });
  expect(resolved.mock.calls).toEqual([
    [null, "93.184.216.34", 4],
    [null, "93.184.216.34", 4],
  ]);
  expect(network.lookup.mock.calls.map(([host]) => host)).toEqual([
    "private.example",
    "private.example",
    "public.example",
    "private.example",
    "public.example",
    "private.example",
  ]);
  expect(network.get.mock.calls.map(([url]) => url)).toEqual([
    "https://public.example/",
    "https://public.example/favicon.ico",
  ]);
});
