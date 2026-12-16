import { nativeImage } from "electron";

import { checkShortcutSite } from "./shortcut-site";
import { ACTIVE_GAMES, type ActiveGame } from "../../shared/types";
import {
  defaultWebShortcuts,
  filterUrl,
  safeSiteIcon,
  type ShortcutTarget,
  type WebShortcut,
} from "../../shared/web-shortcuts";

const loading = new Set<string>();

async function fetchIcon(url: string) {
  try {
    const { icon } = await checkShortcutSite(url);
    if (!icon) return;
    const image = nativeImage.createFromDataURL(icon);
    if (image.isEmpty()) return;
    const png = image.resize({ width: 32, height: 32 }).toDataURL();
    return safeSiteIcon(png) ? png : undefined;
  } catch {
    return;
  }
}

async function gameIcons(game: ActiveGame, target: ShortcutTarget) {
  if (!target.official) return { icon: await fetchIcon(target.url) };
  const [kakao, ggg] = await Promise.all([
    fetchIcon(filterUrl(game, "Kakao Games")),
    fetchIcon(filterUrl(game, "GGG")),
  ]);
  return { officialIcons: { "Kakao Games": kakao, GGG: ggg } };
}

function eligible(item: WebShortcut, preset: WebShortcut) {
  return (
    item?.pendingSiteIcons &&
    item.id === preset.id &&
    ACTIVE_GAMES.every(
      (game) =>
        item.targets?.[game]?.url === preset.targets[game].url &&
        !!item.targets[game].official === !!preset.targets[game].official,
    )
  );
}

// Request only bundled URLs. Re-read the catalog immediately before writing
// so a save, deletion or reorder during the network request takes precedence.
export async function loadPresetIcons(
  read: () => WebShortcut[],
  save: (items: WebShortcut[]) => void,
) {
  const current = read();
  if (!Array.isArray(current)) return;
  const pending = defaultWebShortcuts().filter(
    (preset) =>
      !loading.has(preset.id) && current.some((item) => eligible(item, preset)),
  );
  if (!pending.length) return;

  try {
    const resolved = await Promise.all(
      pending.map(async (preset) => {
        loading.add(preset.id);
        const [POE1, POE2] = await Promise.all([
          gameIcons("POE1", preset.targets.POE1),
          gameIcons("POE2", preset.targets.POE2),
        ]);
        return { preset, POE1, POE2 };
      }),
    );
    const latest = read();
    if (!Array.isArray(latest)) return;
    let changed = false;
    const next = latest.map((item) => {
      const result = resolved.find(({ preset }) => eligible(item, preset));
      if (!result) return item;
      changed = true;
      const targets = {
        POE1: { ...item.targets.POE1, ...result.POE1 },
        POE2: { ...item.targets.POE2, ...result.POE2 },
      };
      const siteIcon = Object.values(targets).some(
        (t) =>
          t.icon || t.officialIcons?.GGG || t.officialIcons?.["Kakao Games"],
      );
      return { ...item, targets, siteIcon, pendingSiteIcons: undefined };
    });
    if (changed) save(next);
  } finally {
    for (const preset of pending) loading.delete(preset.id);
  }
}
