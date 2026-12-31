import { afterEach, expect, it, vi } from "vitest";

import defaults from "../../shared/filter-packs.default.json";
import { SUPPORT_URLS } from "../../shared/urls";
import { fetchPackCatalog, parsePackCatalog } from "../filter-pack-catalog";

afterEach(() => vi.unstubAllGlobals());

it("validates the bundled catalog and rejects invalid or ambiguous updates atomically", () => {
  expect(parsePackCatalog(defaults)).toEqual(defaults);
  const pack = defaults.poe2[0];
  for (const input of [
    null,
    { schemaVersion: 1, poe2: [] },
    { ...defaults, schemaVersion: 2 },
    { ...defaults, poe2: [pack, pack] },
    { ...defaults, poe2: [pack, { ...pack, id: "other" }] },
    { ...defaults, poe1: [{ ...pack, filters: [] }] },
    { ...defaults, poe2: [{ ...pack, filters: ["x", "x"] }] },
    { ...defaults, poe2: [{ ...pack, filters: ["x\n"] }] },
    { ...defaults, poe1: [{ ...pack, author: "Fake" }] },
    { ...defaults, poe2: [{ ...pack, url: "https://example.com" }] },
    { ...defaults, poe2: [{ ...pack, id: "../remote" }] },
    { ...defaults, poe2: [{ ...pack, filters: Array(33).fill("filter") }] },
  ]) {
    expect(parsePackCatalog(input)).toBeUndefined();
  }
});

it("uses a fixed public URL without account credentials and ignores broken, oversized and unavailable feeds", async () => {
  const body = JSON.stringify({
    ...defaults,
    $schema: "./filter-packs.schema.json",
  });
  const request = vi
    .fn()
    .mockResolvedValueOnce(new Response(body))
    .mockResolvedValueOnce(new Response(" ".repeat(128 * 1024) + body))
    .mockResolvedValueOnce(new Response("{"))
    .mockResolvedValueOnce(new Response(body, { status: 503 }))
    .mockRejectedValueOnce(new Error("offline"));
  vi.stubGlobal("fetch", request);
  expect(await fetchPackCatalog()).toEqual(defaults);
  expect(request.mock.calls[0][0].split("?")[0]).toBe(
    SUPPORT_URLS.FILTER_PACKS_JSON,
  );
  expect(request.mock.calls[0][1]).toMatchObject({
    credentials: "omit",
    redirect: "error",
    cache: "no-store",
  });
  for (let i = 0; i < 4; i++) expect(await fetchPackCatalog()).toBeUndefined();
});
