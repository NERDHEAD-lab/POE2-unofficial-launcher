import { expect, it } from "vitest";

import { decodeFilterShare, encodeFilterShare } from "./filter-share";

it("keeps exact public IDs and has constant overhead for eight-character IDs", () => {
  const ids = ["ER174xSj", "XjNoVxsq", "a-00_r9X"];
  const code = encodeFilterShare([...ids, ids[0]])!;
  expect(code).toHaveLength(8 * ids.length + 3);
  expect(code).toBe(encodeFilterShare(ids.toReversed()));
  expect(
    decodeFilterShare("  " + code.slice(0, 8) + "\n" + code.slice(8)),
  ).toEqual(ids);
  expect(decodeFilterShare(encodeFilterShare(["AB", "cd_-", ids[0]]))).toEqual([
    "AB",
    ids[0],
    "cd_-",
  ]);
});

it("rejects invalid input, corrupt codes and arbitrary paths", () => {
  const code = encodeFilterShare(["ER174xSj"])!;
  for (const bad of [
    code.replace("E", "e"),
    code.slice(0, -1),
    "https://example.org/",
    "",
    null,
    [],
    "x".repeat(20000),
  ])
    expect(decodeFilterShare(bad)).toBeUndefined();
  for (const ids of [
    [],
    ["a/b"],
    [".."],
    ["a?x"],
    Array.from({ length: 257 }, (_, i) => String(i)),
  ])
    expect(encodeFilterShare(ids)).toBeUndefined();
});
