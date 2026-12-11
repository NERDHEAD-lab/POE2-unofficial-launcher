import { SETTINGS_CONFIG } from "./settings-config";
import { DEFAULT_QUICK_TOOLS, GAME_TOOL_IDS } from "../../shared/quick-tools";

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

export interface QuickTool extends SettingsTarget {
  menuLabel: string;
}

export function resolveQuickTools(stored: unknown): QuickTool[] {
  const ids = Array.isArray(stored) ? stored : DEFAULT_QUICK_TOOLS;
  const counts = new Map<string, number>();
  const tools = Array.from(new Set(ids)).flatMap((id) => {
    const target = typeof id === "string" ? settingsTargets.get(id) : undefined;
    if (!target) return [];
    const menuLabel =
      id === GAME_TOOL_IDS.font ? "커스텀 폰트 설정" : target.label;
    counts.set(menuLabel, (counts.get(menuLabel) ?? 0) + 1);
    return [{ ...target, menuLabel }];
  });
  return tools.map((tool) =>
    counts.get(tool.menuLabel)! > 1
      ? { ...tool, menuLabel: tool.path + " › " + tool.menuLabel }
      : tool,
  );
}
