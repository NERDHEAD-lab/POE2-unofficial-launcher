import { useState } from "react";

import type { ActiveGame } from "../../shared/types";
import type { SectionView } from "../components/AccountPanelList";

const storageKey = "poe-launcher:account-panel";

interface FilterPreferences {
  groupByAuthor: boolean;
  subscriptions: SectionView;
  packs: SectionView;
  list: SectionView;
  openPacks: Record<ActiveGame, string[]>;
  collapsedAuthors: Record<ActiveGame, string[]>;
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function readPanel(): Record<string, unknown> {
  try {
    return record(JSON.parse(window.localStorage.getItem(storageKey) ?? "{}"));
  } catch {
    return {};
  }
}

function section(value: unknown, fallback: SectionView["sort"]): SectionView {
  const { expanded, sort } = record(value);
  return {
    expanded: expanded !== false,
    sort: sort === "name" || sort === "popular" ? sort : fallback,
  };
}

function groupNames(value: unknown) {
  if (!Array.isArray(value)) return [];
  return value.filter((id) => typeof id === "string");
}

function groupsByGame(value: unknown) {
  const groups = record(value);
  return { POE1: groupNames(groups.POE1), POE2: groupNames(groups.POE2) };
}

function readFilters(): FilterPreferences {
  const filters = record(readPanel().filters);

  return {
    groupByAuthor: filters.groupByAuthor !== false,
    subscriptions: section(filters.subscriptions, "name"),
    packs: section(filters.packs, "popular"),
    list: section(filters.list, "popular"),
    openPacks: groupsByGame(filters.openPacks),
    collapsedAuthors: groupsByGame(filters.collapsedAuthors),
  };
}

// View choices are common to all accounts. Group labels belong to a game.
export function useFilterPanelPreferences(game: ActiveGame) {
  const [filters, setFilters] = useState(readFilters);
  function update(patch: Partial<FilterPreferences>) {
    const next = { ...filters, ...patch };
    setFilters(next);
    try {
      window.localStorage.setItem(
        storageKey,
        JSON.stringify({ ...readPanel(), filters: next }),
      );
    } catch {
      // Keep the current view usable when profile storage is unavailable.
    }
  }
  function group(key: "openPacks" | "collapsedAuthors", id: string) {
    const byGame = filters[key];
    const ids = byGame[game];
    const listed = ids.includes(id);
    return {
      expanded: key === "openPacks" ? listed : !listed,
      onToggle: () =>
        update({
          [key]: {
            ...byGame,
            [game]: listed ? ids.filter((value) => value !== id) : [...ids, id],
          },
        }),
    };
  }
  return { filters, update, group };
}
