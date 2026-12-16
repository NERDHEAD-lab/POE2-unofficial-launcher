// @vitest-environment node
import { beforeEach, expect, it, vi } from "vitest";

import {
  defaultWebShortcuts,
  normalizeWebShortcuts,
  shortcutTarget,
  type ShortcutCheck,
} from "../../shared/web-shortcuts";
import { loadPresetIcons } from "../services/shortcut-preset-icons";
import { checkShortcutSite } from "../services/shortcut-site";

vi.mock("../services/shortcut-site", () => ({ checkShortcutSite: vi.fn() }));
vi.mock("electron", () => ({
  nativeImage: {
    createFromDataURL: (icon: string) => ({
      isEmpty: () => icon === "invalid",
      resize: () => ({ toDataURL: () => icon }),
    }),
  },
}));

const probe = vi.mocked(checkShortcutSite);
const png = "data:image/png;base64,iVBORw0KGgoAAA==";
const second = "data:image/png;base64,iVBORw0KGgoBBB==";
beforeEach(() => probe.mockReset());

it("fetches fresh presets once, keeping game and provider failures local, including after reload", async () => {
  let catalog = normalizeWebShortcuts(defaultWebShortcuts());
  const read = () => catalog;
  const save = vi.fn((entries: typeof catalog) => {
    catalog = normalizeWebShortcuts(JSON.parse(JSON.stringify(entries)));
  });
  probe.mockImplementation(async (url) => {
    if (String(url).includes("poe.ninja")) throw new Error("timeout");
    if (String(url).includes("pathofexile.com")) return { reached: false };
    if (String(url).includes("poe2db.tw"))
      return { reached: true, icon: "invalid" };
    return { reached: true, icon: String(url).includes("PoE2") ? second : png };
  });
  await Promise.all([loadPresetIcons(read, save), loadPresetIcons(read, save)]);
  expect(save).toHaveBeenCalledTimes(1);
  const [ninja, db, filter] = catalog;
  expect(ninja.siteIcon).toBe(false);
  expect(db.siteIcon).toBe(true);
  expect(db.targets.POE1.icon).toBe(png);
  expect(db.targets.POE2.icon).toBeUndefined();
  expect(shortcutTarget(filter, "POE1", "Kakao Games").icon).toBe(png);
  expect(shortcutTarget(filter, "POE2", "Kakao Games").icon).toBe(second);
  expect(shortcutTarget(filter, "POE2", "GGG").icon).toBeUndefined();
  expect(probe).toHaveBeenCalledTimes(8);
  probe.mockClear();
  await loadPresetIcons(read, save);
  expect(probe).not.toHaveBeenCalled();
  catalog = [db, filter, defaultWebShortcuts()[0]];
  await loadPresetIcons(read, save);
  expect(probe.mock.calls.map(([url]) => url)).toEqual([
    "https://poe.ninja/poe1/builds",
    "https://poe.ninja/poe2/builds",
  ]);
});

it("does not contact custom addresses or undo edits, removal or reordering while fetching", async () => {
  const [ninja, db, filter] = defaultWebShortcuts();
  const custom = {
    ...ninja,
    id: "web:custom",
    targets: {
      ...ninja.targets,
      POE1: { name: "test", url: "https://example.org/" },
    },
  };
  let items = [ninja, db, filter, custom];
  const save = vi.fn((newItems: typeof items) => {
    items = newItems;
  });
  const response = Promise.withResolvers<ShortcutCheck>();
  probe.mockReturnValue(response.promise);
  const task = loadPresetIcons(() => items, save);
  const edited = { ...db, pendingSiteIcons: undefined, siteIcon: false };
  items = [custom, filter, edited];
  response.resolve({ reached: true, icon: png });
  await task;
  expect(items.map((x) => x.id)).toEqual([
    "web:custom",
    "web:filter",
    "web:db",
  ]);
  expect(items[0]).toEqual(custom);
  expect(items[1].siteIcon).toBe(true);
  expect(items[2]).toEqual(edited);
  probe.mockClear();
  await loadPresetIcons(() => [{ ...custom, id: "web:ninja" }, edited], save);
  await loadPresetIcons(() => [], save);
  expect(probe).not.toHaveBeenCalled();
});
