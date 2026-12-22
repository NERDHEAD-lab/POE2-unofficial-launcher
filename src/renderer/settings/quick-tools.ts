import { isVisibleGame, visibleSelection } from "../../shared/game-visibility";
import { DEFAULT_QUICK_TOOLS, GAME_TOOL_IDS } from "../../shared/quick-tools";
import {
  shortcutNames,
  shortcutTarget,
  type WebShortcut,
} from "../../shared/web-shortcuts";
import { SETTINGS_CONFIG } from "./settings-config";

import type { ActiveGame, ServiceChannel } from "../../shared/types";

export interface SettingsTarget {
  id: string;
  label: string;
  icon: string;
  pageId: string;
  sectionId?: string;
  kind: "page" | "section" | "option";
  path: string;
}

export const settingsTree = SETTINGS_CONFIG.map((page) => {
  const target: SettingsTarget = {
    id: "page:" + page.id,
    label: page.label,
    pageId: page.id,
    icon: page.icon,
    kind: "page",
    path: "설정",
  };
  const sections = page.sections.map((section) => {
    const label = section.title ?? page.label;
    const group: SettingsTarget = {
      id: "section:" + page.id + "/" + section.id,
      label,
      pageId: page.id,
      sectionId: section.id,
      icon: "folder",
      kind: "section",
      path: page.label,
    };
    const items = section.extra
      ? [...section.items, section.extra]
      : section.items;
    const options: SettingsTarget[] = items.map((item) => ({
      id: item.id,
      label: item.label,
      icon: item.icon ?? "tune",
      pageId: page.id,
      sectionId: section.id,
      kind: "option",
      path: page.label + " › " + label,
    }));
    return { target: group, options };
  });
  return { target, sections };
});

const targets = settingsTree.flatMap((page) => [
  page.target,
  ...page.sections.flatMap(({ target, options }) => [target, ...options]),
]);
export const settingsTargets = new Map(
  targets.map((target) => [target.id, target]),
);

export type QuickTool =
  | (SettingsTarget & { menuLabel: string })
  | {
      kind: "web";
      id: string;
      label: string;
      menuLabel: string;
      icon: string;
      path: string;
      url: string;
      siteIcon?: string;
      games: string;
    };

export function resolveQuickTools(
  stored: unknown,
  shortcuts: WebShortcut[] = [],
  game: ActiveGame = "POE1",
  service: ServiceChannel = "Kakao Games",
): QuickTool[] {
  const ids = Array.isArray(stored) ? stored : DEFAULT_QUICK_TOOLS;
  const web = new Map(shortcuts.map((x) => [x.id, x]));
  const counts = new Map<string, number>();
  const tools: QuickTool[] = [];
  for (const id of new Set(ids)) {
    if (typeof id !== "string") continue;
    const shortcut = web.get(id);
    if (shortcut) {
      const label = shortcutNames(shortcut);
      const { games } = shortcut;
      const target = shortcutTarget(
        shortcut,
        visibleSelection(games, game),
        service,
      );
      const hosts = [
        ...new Set(
          [
            ...(games !== "POE2"
              ? [shortcutTarget(shortcut, "POE1", service)]
              : []),
            ...(games !== "POE1"
              ? [shortcutTarget(shortcut, "POE2", service)]
              : []),
          ].map((t) => new URL(t.url).hostname),
        ),
      ];
      tools.push({
        id,
        kind: "web",
        icon: "language",
        menuLabel: label,
        label,
        url: target.url,
        siteIcon: shortcut.siteIcon ? target.icon : undefined,
        path: hosts.join(" · "),
        games:
          games === "both"
            ? "PoE 1 · PoE 2"
            : games === "POE1"
              ? "PoE 1"
              : "PoE 2",
      });
      continue;
    }
    const target = settingsTargets.get(id);
    if (!target) continue;
    const menuLabel =
      id === GAME_TOOL_IDS.font ? "커스텀 폰트 설정" : target.label;
    counts.set(menuLabel, (counts.get(menuLabel) ?? 0) + 1);
    tools.push({ ...target, menuLabel });
  }
  return tools.map((tool) =>
    tool.kind !== "web" && counts.get(tool.menuLabel)! > 1
      ? { ...tool, menuLabel: tool.path + " › " + tool.menuLabel }
      : tool,
  );
}

// Filtering is presentation-only: the editor must never save a game-filtered order.
export function mainQuickTools(
  tools: QuickTool[],
  shortcuts: WebShortcut[],
  game: ActiveGame,
  service: ServiceChannel,
): QuickTool[] {
  const web = new Map(shortcuts.map((x) => [x.id, x]));
  return tools.flatMap<QuickTool>((tool) => {
    if (tool.kind !== "web") return [tool];
    const x = web.get(tool.id);
    if (!x || !isVisibleGame(x.games, game)) return [];
    const { name, url, icon } = shortcutTarget(x, game, service);
    return [
      {
        ...tool,
        menuLabel: name,
        url,
        siteIcon: x.siteIcon ? icon : undefined,
      },
    ];
  });
}
