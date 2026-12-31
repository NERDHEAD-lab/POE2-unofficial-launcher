import defaults from "./filter-packs.default.json";

import type { ItemFilter } from "./item-filters";
import type { ActiveGame } from "./types";

export interface PackDefinition {
  id: string;
  name: string;
  author: string;
  filters: string[];
}

export interface PackCatalog {
  schemaVersion: number;
  poe1: PackDefinition[];
  poe2: PackDefinition[];
}

export function definitionsFor(
  game: ActiveGame,
  catalog: PackCatalog = defaults,
) {
  return game === "POE1" ? catalog.poe1 : catalog.poe2;
}

const collator = new Intl.Collator("ko", {
  numeric: true,
  sensitivity: "base",
});

export function getFilterPacks(
  game: ActiveGame,
  items: ItemFilter[],
  byName = false,
  definitions = definitionsFor(game),
) {
  return definitions
    .flatMap(({ id, name, author, filters }) => {
      const members = items
        .filter((row) => row.author === author && filters.includes(row.name))
        .sort((a, b) => collator.compare(a.name, b.name));
      if (!members.length) return [];
      const followers = members.reduce((sum, row) => sum + row.followers, 0);
      const subscribed = members.filter((row) => row.subscribed).length;
      // Follower counts can change independently of the requested action.
      const snapshot = JSON.stringify([
        name,
        author,
        members.map((row) => [row.id, row.subscribed]),
      ]);
      return [{ id, name, members, followers, subscribed, snapshot }];
    })
    .sort(
      (a, b) =>
        (!byName && b.followers - a.followers) ||
        collator.compare(a.name, b.name),
    );
}
