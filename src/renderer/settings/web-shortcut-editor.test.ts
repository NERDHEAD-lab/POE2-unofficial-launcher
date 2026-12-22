import { describe, it, expect } from "vitest";

import {
  defaultWebShortcuts,
  normalizeWebShortcuts,
  webUrl,
  shortcutTarget,
} from "../../shared/web-shortcuts";
import { mainQuickTools, resolveQuickTools } from "./quick-tools";
import { buildShortcut, createDraft } from "./web-shortcut-editor";

describe("web shortcuts", () => {
  const png = "data:image/png;base64,iVBORw0KGgoAAA==";
  it.each([
    [true, true],
    [false, true],
    [true, false],
    [false, false],
  ])(
    "separates name %s and address %s without duplicating the tool",
    (separateNames, separateUrls) => {
      const source = defaultWebShortcuts()[0];
      const { draft, checks } = createDraft(source, "GGG");
      draft.separateNames = separateNames;
      draft.separateUrls = separateUrls;
      draft.names.POE2 = "PoE2 Ninja";
      draft.siteIcon = true;
      checks.set(draft.urls.POE1, { reached: true, icon: png });
      const [saved] = normalizeWebShortcuts([
        buildShortcut(draft, checks, source, "GGG"),
      ]);
      const entries = [saved];
      const list = resolveQuickTools([source.id, source.id], entries);
      expect(list).toHaveLength(1);
      expect(mainQuickTools(list, entries, "POE1", "GGG")[0]).toMatchObject({
        menuLabel: "PoE Ninja",
        siteIcon: png,
        url: draft.urls.POE1,
      });
      expect(mainQuickTools(list, entries, "POE2", "GGG")[0]).toMatchObject({
        menuLabel: separateNames ? "PoE2 Ninja" : "PoE Ninja",
        url: separateUrls ? draft.urls.POE2 : draft.urls.POE1,
        siteIcon: separateUrls ? undefined : png,
      });
    },
  );
  it("keeps hidden IDs in the editor, preserves an empty catalog and never treats an unvalidated target as HTML", () => {
    expect(normalizeWebShortcuts(undefined)).toHaveLength(3);
    expect(normalizeWebShortcuts([])).toEqual([]);
    const x = defaultWebShortcuts()[0];
    x.games = "POE2";
    x.targets.POE2.icon = "<svg />";
    x.siteIcon = true;
    const entries = normalizeWebShortcuts([x]);
    const all = resolveQuickTools(["page:general", x.id, "page:game"], entries);
    expect(
      mainQuickTools(all, entries, "POE1", "GGG").map((x) => x.id),
    ).toEqual(["page:general", "page:game"]);
    expect(all.map((x) => x.id)).toEqual(["page:general", x.id, "page:game"]);
    expect(entries[0].targets.POE2.icon).toBeUndefined();
    for (const raw of [
      "javascript:alert(1)",
      "file:///c:/a",
      "https://user:password@example.org",
      "https://localhost",
      "https://127.1",
      "https://[::1]",
      "https://example.org\\test",
    ])
      expect(webUrl(raw)).toBeUndefined();
  });
  it("routes the official filter by service and keeps an edited target as the user's own URL", () => {
    const source = defaultWebShortcuts()[2];
    const { draft, checks } = createDraft(source, "GGG");
    expect(draft.urls.POE2).toBe(
      "https://www.pathofexile.com/item-filter/ladder/follower/type/PoE2",
    );
    draft.urls.POE1 = "https://example.org/custom";
    const [edited] = normalizeWebShortcuts([
      buildShortcut(draft, checks, source, "GGG"),
    ]);
    expect(shortcutTarget(edited, "POE1", "Kakao Games").url).toBe(
      draft.urls.POE1,
    );
    expect(shortcutTarget(edited, "POE2", "Kakao Games").url).toBe(
      "https://poe.kakaogames.com/item-filter/ladder/follower/type/PoE2",
    );
  });
  it("retains official icons for each provider and does not treat a cached icon as a fresh address check", () => {
    let filter = defaultWebShortcuts()[2];
    const other = png.replace("AAA", "BBB");
    for (const service of ["Kakao Games", "GGG"] as const) {
      const { draft, checks } = createDraft(filter, service);
      draft.siteIcon = true;
      checks.set(draft.urls.POE2, {
        reached: false,
        icon: service === "GGG" ? other : png,
      });
      [filter] = normalizeWebShortcuts([
        buildShortcut(draft, checks, filter, service),
      ]);
    }
    const { draft, checks } = createDraft(filter, "Kakao Games");
    expect(checks.get(draft.urls.POE2)).toEqual({ icon: png });
    expect(
      resolveQuickTools([filter.id], [filter], "POE2", "Kakao Games")[0],
    ).toMatchObject({ siteIcon: png, path: "poe.kakaogames.com" });
    expect(
      resolveQuickTools([filter.id], [filter], "POE2", "GGG")[0],
    ).toMatchObject({ siteIcon: other, path: "www.pathofexile.com" });
    expect(shortcutTarget(filter, "POE1", "GGG").icon).toBeUndefined();
  });
});
