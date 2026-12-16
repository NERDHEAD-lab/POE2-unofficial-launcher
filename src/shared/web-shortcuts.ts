import {
  gameVisibility,
  isVisibleGame,
  type GameVisibility,
} from "./game-visibility";
import { ACTIVE_GAMES, type ActiveGame, type ServiceChannel } from "./types";

export interface ShortcutTarget {
  name: string;
  url: string;
  icon?: string;
  // Only untouched official filter targets follow the launcher service.
  official?: boolean;
  officialIcons?: Partial<Record<ServiceChannel, string>>;
}

export interface WebShortcut {
  id: string;
  games: GameVisibility;
  separateNames: boolean;
  separateUrls: boolean;
  siteIcon: boolean;
  /** Only fresh or restored presets opt in. A manual save ends automatic lookup. */
  pendingSiteIcons?: true;
  targets: Record<ActiveGame, ShortcutTarget>;
}

export interface ShortcutCheck {
  reached: boolean;
  icon?: string;
}

export function filterUrl(game: ActiveGame, service: ServiceChannel) {
  if (service === "GGG")
    return (
      "https://www.pathofexile.com/item-filter/ladder/follower/type/" +
      (game === "POE1" ? "PoE1" : "PoE2")
    );
  return (
    "https://poe.kakaogames.com/item-filter/ladder/follower" +
    (game === "POE2" ? "/type/PoE2" : "")
  );
}

export function defaultWebShortcuts(): WebShortcut[] {
  function preset(
    id: string,
    name: string,
    first: string,
    second: string,
  ): WebShortcut {
    const official = id === "filter";
    return {
      id: "web:" + id,
      games: "both",
      separateNames: false,
      separateUrls: true,
      siteIcon: false,
      pendingSiteIcons: true,
      targets: {
        POE1: { name, url: first, official },
        POE2: { name, url: second, official },
      },
    };
  }
  return [
    preset(
      "ninja",
      "PoE Ninja",
      "https://poe.ninja/poe1/builds",
      "https://poe.ninja/poe2/builds",
    ),
    preset("db", "PoEDB", "https://poedb.tw/kr/", "https://poe2db.tw/kr/"),
    preset(
      "filter",
      "공식 아이템 필터",
      filterUrl("POE1", "Kakao Games"),
      filterUrl("POE2", "Kakao Games"),
    ),
  ];
}

export function webUrl(raw: unknown): string | undefined {
  if (
    typeof raw !== "string" ||
    raw.length > 4096 ||
    !/^https:\/\/[^/\\\s]/i.test(raw.trim()) ||
    raw.includes("\\") ||
    /\p{Cc}/u.test(raw)
  )
    return;
  try {
    const url = new URL(raw.trim());
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      !url.hostname.includes(".") ||
      /(?:^|\.)(?:localhost|local|internal|home|lan)\.?$/i.test(url.hostname) ||
      /^[\d.]+$/.test(url.hostname) ||
      url.hostname.startsWith("[")
    )
      return;
    return url.href;
  } catch {
    return;
  }
}

export function safeSiteIcon(icon: unknown): icon is string {
  return (
    typeof icon === "string" &&
    icon.length < 24000 &&
    /^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(icon)
  );
}

export function shortcutTarget(
  shortcut: WebShortcut,
  game: ActiveGame,
  service: ServiceChannel,
): ShortcutTarget {
  const target = shortcut.targets[game];
  if (!target.official) return target;
  const url = filterUrl(game, service);
  return { ...target, url, icon: target.officialIcons?.[service] };
}

export function normalizeWebShortcuts(input: unknown): WebShortcut[] {
  if (!Array.isArray(input)) return defaultWebShortcuts();
  const result: WebShortcut[] = [];
  const seen = new Set<string>();
  for (const raw of input) {
    const x = raw as WebShortcut | undefined;
    if (
      !x ||
      typeof x.id !== "string" ||
      !/^web:[a-z0-9-]{1,64}$/.test(x.id) ||
      seen.has(x.id)
    )
      continue;
    const games = gameVisibility(x.games);
    function clean(game: ActiveGame): ShortcutTarget | undefined {
      const t = x?.targets?.[game];
      const name =
        typeof t?.name === "string" ? t.name.trim().slice(0, 48) : "";
      const url = webUrl(t?.url);
      if (!t || !url || !name) return;
      return {
        name,
        url,
        icon: safeSiteIcon(t.icon) ? t.icon : undefined,
        official: x?.id === "web:filter" && t.official === true,
        officialIcons:
          x?.id === "web:filter" && t.official
            ? {
                GGG: safeSiteIcon(t.officialIcons?.GGG)
                  ? t.officialIcons.GGG
                  : undefined,
                "Kakao Games": safeSiteIcon(t.officialIcons?.["Kakao Games"])
                  ? t.officialIcons["Kakao Games"]
                  : undefined,
              }
            : undefined,
      };
    }
    const first = clean("POE1"),
      second = clean("POE2");
    if ((!first && games !== "POE2") || (!second && games !== "POE1")) continue;
    seen.add(x.id);
    result.push({
      id: x.id,
      games,
      separateNames: x.separateNames === true,
      separateUrls: x.separateUrls === true,
      siteIcon: x.siteIcon === true,
      ...(x.pendingSiteIcons === true && { pendingSiteIcons: true }),
      targets: { POE1: first ?? second!, POE2: second ?? first! },
    });
  }
  return result;
}

export function shortcutNames(x: WebShortcut) {
  return [
    ...new Set(
      ACTIVE_GAMES.filter((g) => isVisibleGame(x.games, g)).map(
        (g) => x.targets[g].name,
      ),
    ),
  ].join(" / ");
}
