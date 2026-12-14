import {
  isVisibleGame,
  type GameVisibility,
} from "../../shared/game-visibility";
import {
  ACTIVE_GAMES,
  type ActiveGame,
  type ServiceChannel,
} from "../../shared/types";
import {
  shortcutTarget,
  webUrl,
  type WebShortcut,
  type ShortcutTarget,
  type ShortcutCheck,
} from "../../shared/web-shortcuts";

export type GameFields = Record<ActiveGame, string>;
export interface WebDraft {
  games: GameVisibility;
  name: string;
  url: string;
  names: GameFields;
  urls: GameFields;
  separateNames: boolean;
  separateUrls: boolean;
  siteIcon: boolean;
}

export function createDraft(
  item: WebShortcut | undefined,
  service: ServiceChannel,
) {
  const targets = ACTIVE_GAMES.map(
    (game) => item && shortcutTarget(item, game, service),
  );
  const common = targets[item?.games === "POE2" ? 1 : 0];
  const checks = new Map<string, Partial<ShortcutCheck>>();
  for (const target of targets)
    if (target?.icon) checks.set(target.url, { icon: target.icon });
  const draft: WebDraft = {
    games: item?.games ?? "both",
    name: common?.name ?? "",
    url: common?.url ?? "",
    names: { POE1: targets[0]?.name ?? "", POE2: targets[1]?.name ?? "" },
    urls: { POE1: targets[0]?.url ?? "", POE2: targets[1]?.url ?? "" },
    separateNames: item?.separateNames ?? false,
    separateUrls: item?.separateUrls ?? false,
    siteIcon: item?.siteIcon ?? false,
  };
  return { draft, checks, service };
}

export function draftUrl(draft: WebDraft, game: ActiveGame) {
  return webUrl(draft.separateUrls ? draft.urls[game] : draft.url);
}

export function buildShortcut(
  draft: WebDraft,
  checks: Map<string, Partial<ShortcutCheck>>,
  item: WebShortcut | undefined,
  service: ServiceChannel,
): WebShortcut | string {
  const targets: Partial<Record<ActiveGame, ShortcutTarget>> = {};
  for (const game of ACTIVE_GAMES) {
    const label = game === "POE1" ? "PoE 1" : "PoE 2";
    const name = (draft.separateNames ? draft.names[game] : draft.name).trim();
    const url = draftUrl(draft, game);
    if (!name || !url) {
      if (!isVisibleGame(draft.games, game)) continue;
      if (!name)
        return (
          (draft.separateNames ? label + " " : "") +
          "바로가기 이름을 입력해 주세요."
        );
      return (
        (draft.separateUrls ? label + " 주소에 " : "") +
        "https://로 시작하는 웹 주소를 입력해 주세요."
      );
    }
    const original = item && shortcutTarget(item, game, service);
    const official =
      draft.separateUrls && original?.official && original.url === url;
    const icon = checks.get(url)?.icon;
    targets[game] = official
      ? {
          name,
          url,
          official: true,
          officialIcons: {
            ...item?.targets[game].officialIcons,
            [service]: icon,
          },
        }
      : { name, url, icon };
  }
  return {
    id: item?.id ?? "web:" + crypto.randomUUID(),
    games: draft.games,
    separateNames: draft.separateNames,
    separateUrls: draft.separateUrls,
    siteIcon: draft.siteIcon,
    targets: {
      POE1: targets.POE1 ?? targets.POE2!,
      POE2: targets.POE2 ?? targets.POE1!,
    },
  };
}

// Browser image decoding also supports ICO and SVG. Only persist a small PNG.
export async function siteIconPng(source: string) {
  const img = new Image(32, 32);
  img.src = source;
  await img.decode();
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 32;
  const context = canvas.getContext("2d");
  if (!context) return;
  context.drawImage(img, 0, 0, 32, 32);
  return canvas.toDataURL("image/png");
}
