import { expect, it } from "vitest";

import { getFilterPacks } from "./filter-packs";

it("only groups the selected game's official series and always orders pack members by name", () => {
  const rows = [
    ["Endgame Mapping", "fubgun#1755", 50],
    ["Early Mapping", "fubgun#1755", 30],
    ["Uber-Strict Filter", "fubgun#1755", 20],
    ["Fubgun Bow Campaign", "fubgun#1755", 200],
    ["Endgame Mapping", "fubgun#1000", 150],
    ["Endgame Very Strict", "fubgun#1755", 500],
    ["NeverSink-6uberplu-poe2", "NeverSink#3349", 95],
    ["NeverSink-1regular-softcore", "NeverSink#3349", 600],
    ["5-end POE2 서미누기", "seominugi#1944", 120],
  ] as const;
  const items = rows.map(([name, author, followers], index) => ({
    name,
    author,
    followers,
    id: String(index),
    subscribed: index === 0,
  }));
  const packs = getFilterPacks("POE2", items);
  expect(packs.map((p) => [p.id, p.followers, p.subscribed])).toEqual([
    ["fubgun-leveling", 200, 0],
    ["seominugi", 120, 0],
    ["fubgun", 100, 1],
    ["neversink", 95, 0],
  ]);
  const sorted = getFilterPacks("POE2", items, true);
  expect(sorted.map((p) => p.name)).toEqual(
    packs.map((p) => p.name).sort((a, b) => a.localeCompare(b, "ko")),
  );
  for (const list of [packs, sorted]) {
    expect(
      list.find((p) => p.id === "fubgun")?.members.map((r) => r.id),
    ).toEqual(["1", "0", "2"]);
  }
  expect(getFilterPacks("POE1", items.slice(0, 5))).toEqual([]);
  expect(getFilterPacks("POE2", [])).toEqual([]);
});

it("separates the two games, NeverSink leagues and fubgun leveling and mapping", () => {
  const expected = {
    POE1: {
      "neversink-softcore": ["NeverSink-1regular-softcore"],
      "neversink-hardcore": ["NeverSink-0soft-hardcore"],
      seominugi: ["1-basic seoMinugi"],
      fubgun: [
        "Endgame Semi-strict",
        "Endgame Uber Strict",
        "Endgame Very Strict",
        "Entering maps Bows",
        "Entering maps Caster",
        "T16 day 1-3",
      ],
      "fubgun-leveling": [
        "Bow Campaign lvling",
        "Caster lvling",
        "Claw Leveling",
        "Slams leveling",
      ],
    },
    POE2: {
      neversink: ["NeverSink-0toosoft-PoE2"],
      seominugi: ["1-basic POE2 서미누기"],
      fubgun: ["Early Mapping", "Endgame Mapping", "Uber-Strict Filter"],
      "fubgun-leveling": [
        "Fubgun Bow Campaign",
        "Fubgun Caster lvling",
        "Fubgun Shadow Campaign",
        "Fubgun Spear Campaign",
      ],
    },
  };
  const items = Object.values(expected).flatMap((groups) =>
    Object.entries(groups).flatMap(([packId, names]) =>
      names.map((name: string) => ({
        id: name,
        name,
        author: packId.startsWith("fubgun")
          ? "fubgun#1755"
          : packId.startsWith("neversink")
            ? "NeverSink#3349"
            : "seominugi#1944",
        followers: 1,
        subscribed: false,
      })),
    ),
  );
  for (const game of ["POE1", "POE2"] as const) {
    const packs = getFilterPacks(game, items);
    expect(
      Object.fromEntries(
        packs.map((pack) => [pack.id, pack.members.map((m) => m.name)]),
      ),
    ).toEqual(expected[game]);
  }
});
