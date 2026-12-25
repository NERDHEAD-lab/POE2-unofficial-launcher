import assert from "node:assert/strict";
import test from "node:test";
import { existsSync, readFileSync } from "node:fs";
import { extname, resolve } from "node:path";
import { registerHooks } from "node:module";
import { pathToFileURL } from "node:url";
import { parsePromotionFeed } from "./contract.mjs";
import {
  parseArticle,
  compileGameRules,
  mergePromotions,
} from "./collector.mjs";
import samples from "./fixtures/stash-sales-contract.json" with { type: "json" };
import { parsePromotionFeed as parseLegacy } from "./fixtures/legacy-contract-v1.mjs";
import watchUrls from "./fixtures/watch-urls.json" with { type: "json" };

const event = {
  id: "ggg-4000901-twitch-471bcf3ba0",
  kind: "twitch-drops",
  game: "poe1",
  startsAt: "2026-09-03T21:00:00Z",
  endsAt: "2026-09-04T21:00:00.000Z",
  sourceUrl: "https://www.pathofexile.com/forum/view-thread/4000901",
  precision: "exact",
};
const feed = {
  schemaVersion: 1,
  generatedAt: "2026-09-04T08:00:00Z",
  events: [event],
};
const communityEvent = {
  ...event,
  id: "ggg-community-113-twitch-aabbccddee",
  sourceGroupId: "ggg-community-113-twitch-aabbccddee",
  game: "poe2",
  sourceUrl: "https://pathofexile2.com/en/community/post/113",
};
const mixed = { ...feed, communityDrops: [communityEvent] };
function checkCommunity(parse) {
  assert.deepEqual(parse(mixed), mixed);
  for (const change of [
    { id: event.id },
    { kind: "stash-sale" },
    { sourceGroupId: undefined },
    { sourceGroupId: "ggg-community-19-twitch-aabbccddee" },
    { sourceUrl: event.sourceUrl },
    { sourceUrl: communityEvent.sourceUrl.replace(".com/", ".com.evil.test/") },
    { sourceUrl: communityEvent.sourceUrl + "?redirect=1" },
  ])
    assert.throws(() =>
      parse({ ...feed, communityDrops: [{ ...communityEvent, ...change }] }),
    );
  assert.throws(() => parse({ ...feed, events: [communityEvent] }));
  assert.throws(() => parse({ ...feed, communityDrops: null }));
  assert.throws(() =>
    parse({
      ...feed,
      communityDrops: Array.from({ length: 200 }, (_, i) => ({
        ...communityEvent,
        id: String(i),
      })),
    }),
  );
}

test("community drops stay separate from the shipped reader's events", () => {
  checkCommunity(parsePromotionFeed);
  assert.deepEqual(parseLegacy(mixed), feed);
  const newer = {
    ...communityEvent,
    game: event.game,
    sourcePublishedAt: feed.generatedAt,
  };
  for (const [previous, events] of [
    [null, [event, newer]],
    [{ ...feed, events: [], communityDrops: [newer] }, [event]],
  ]) {
    const result = mergePromotions(
      previous,
      events,
      { disabledIds: [], events: [] },
      new Date(feed.generatedAt),
    );
    assert.deepEqual(result, {
      ...feed,
      events: [{ ...event, id: previous ? newer.id : event.id }],
      generatedAt: new Date(feed.generatedAt).toISOString(),
    });
  }
});

test("duplicate labelled forum periods preserve later disabled IDs", () => {
  const pair = (day) =>
    "Start Time: Sep " +
    day +
    ", 2026 1AM UTC<br>End Time: Sep " +
    day +
    ", 2026 2AM UTC<br>";
  const parse = (middle) =>
    parseArticle(
      '<table><tr class="newsPost"><td><div class="content">Twitch Drops<br>Path of Exile category<br>' +
        pair(1) +
        pair(middle) +
        pair(3) +
        '</div></td></tr><tr class="newsPostInfo"><td><span class="staff"></span></td></tr></table>',
      event.sourceUrl,
    );
  const id = parse(2)[2].id;
  const repeated = parse(1);
  assert.equal(repeated[2].id, id);
  const active = mergePromotions(
    null,
    repeated,
    { events: [], disabledIds: [id] },
    new Date("2026-09-01T00:00:00Z"),
  );
  assert.deepEqual(active.events, [repeated[0]]);
});

const invalidTitles = [
  null,
  1,
  {},
  "",
  "   ",
  "title\nline",
  "title\tline",
  "title\u2028line",
  "a".repeat(201),
].map((title) => ({ ...feed, events: [{ ...event, title }] }));
const invalidGameMarkers = [null, 1, "true", {}].map((gameUnknown) => ({
  ...feed,
  events: [{ ...event, gameUnknown }],
}));
const invalidSourceMetadata = [
  ...[null, 1, "2026-02-30T00:00:00Z", "2026-09-01T09:00:00+09:00"].map(
    (sourcePublishedAt) => ({ sourcePublishedAt }),
  ),
  ...[
    null,
    1,
    "bad",
    "ggg-4000902-twitch-0123456789",
    "ggg-4000901-twitch-0123456789-poe1",
  ].map((sourceGroupId) => ({ sourceGroupId })),
  { kind: "stash-sale", sourceGroupId: "ggg-4000901-twitch-0123456789" },
].map((change) => ({ ...feed, events: [{ ...event, ...change }] }));
const invalid = [
  null,
  {},
  [],
  { ...feed, schemaVersion: 2 },
  { ...feed, generatedAt: "2026-02-30T00:00:00Z" },
  { ...feed, events: [event, event] },
  { ...feed, events: Array(201).fill(event) },
  ...[
    { id: "" },
    { id: "x".repeat(161) },
    { id: "Uppercase" },
    { kind: "unknown" },
    { game: "both" },
    { game: "poe3" },
    { precision: "guessed" },
    { startsAt: "2026-09-03T21:00:00+00:00" },
    { endsAt: "2026-02-30T21:00:00Z" },
    { endsAt: event.startsAt },
    { endsAt: "2027-09-04T21:00:00Z" },
    { sourceUrl: "https://example.com/forum/view-thread/1" },
    { sourceUrl: event.sourceUrl + "?x=1" },
  ].map((change) => ({ ...feed, events: [{ ...event, ...change }] })),
];
const valid = [
  feed,
  {
    ...feed,
    events: [
      {
        ...event,
        sourcePublishedAt: "2026-09-01T00:00:00Z",
        sourceGroupId: "ggg-4000901-twitch-0123456789",
      },
    ],
  },
  { ...feed, events: [{ ...event, title: "ExileCon 트위치 드롭스" }] },
  { ...feed, events: [{ ...event, title: "이".repeat(200) }] },
  ...[true, false].map((gameUnknown) => ({
    ...feed,
    events: [{ ...event, gameUnknown }],
  })),
  { ...feed, events: [] },
  { ...feed, events: [{ ...event, game: "poe2", precision: "manual" }] },
  {
    ...feed,
    events: [
      {
        ...event,
        kind: "stash-sale",
        game: "both",
        precision: "derived-start",
        sourceUrl: event.sourceUrl + "/filter-account-type/staff",
      },
    ],
  },
];

test("schema v1 accepts supported payloads and rejects malformed events", () => {
  for (const input of valid) assert.deepEqual(parsePromotionFeed(input), input);
  for (const input of [
    ...invalid,
    ...invalidTitles,
    ...invalidGameMarkers,
    ...invalidSourceMetadata,
  ])
    assert.throws(() => parsePromotionFeed(input));
});

test("display titles normalize spaces while old consumers and payloads keep their contract", () => {
  const input = {
    ...feed,
    events: [{ ...event, title: "  Raven's\u00a0 &   Moon  " }],
  };
  assert.equal(parsePromotionFeed(input).events[0].title, "Raven's & Moon");
  assert.deepEqual(parseLegacy(input), feed);
  assert.equal(parsePromotionFeed(feed).events[0].title, undefined);
});

test("optional watch URLs accept Twitch destinations and reject unsafe authorities without changing provenance", () => {
  for (const watchUrl of watchUrls.valid) {
    const input = { ...feed, events: [{ ...event, watchUrl }] };
    assert.deepEqual(parsePromotionFeed(input), input);
    // A shipped schema 1 consumer ignores the new field and still reads the event.
    assert.deepEqual(parseLegacy(input), feed);
  }
  for (const watchUrl of watchUrls.invalid)
    assert.throws(() =>
      parsePromotionFeed({ ...feed, events: [{ ...event, watchUrl }] }),
    );
  assert.throws(() =>
    parsePromotionFeed({
      ...feed,
      events: [{ ...event, kind: "stash-sale", watchUrl: watchUrls.valid[0] }],
    }),
  );
});

test("optional stash section round-trips the shared manual/API/failure/expiry samples", () => {
  for (const sample of Object.values(samples))
    assert.deepEqual(parsePromotionFeed(sample), sample);
});

test("the pre-extension consumer keeps reading drops from the extended feed", () => {
  for (const sample of Object.values(samples)) {
    const extended = { ...sample, events: [event] };
    assert.deepEqual(parseLegacy(extended), {
      schemaVersion: 1,
      generatedAt: sample.generatedAt,
      events: [event],
    });
  }
});

const changeStash = (change) => {
  const value = structuredClone(samples.confirmed);
  change(value.stashSales);
  return value;
};
const badStash = [
  null,
  {},
  { ...samples.manual.stashSales, version: 2 },
  ...[
    (s) => {
      s.observations = [];
    },
    (s) => {
      s.observations[0] = s.observations[1];
    },
    (s) => {
      s.observations[1].sourceUrl += "&lang=en";
    },
    (s) => {
      s.observations[1].game = "poe1";
    },
    (s) => {
      s.observations[1].status = "guessed";
    },
    (s) => {
      s.observations[1].checkedAt = "2026-02-30T00:00:00Z";
    },
    (s) => {
      delete s.observations[0].confirmedPeriod;
    },
    (s) => {
      s.observations[1].confirmedPeriod.productIds = [];
    },
    (s) => {
      s.observations[1].confirmedPeriod.productIds = [
        "CurrencyTab",
        "CurrencyTab",
      ];
    },
    (s) => {
      s.observations[1].confirmedPeriod.productIds = Array.from(
        { length: 101 },
        (_, i) => `Tab${i}`,
      );
    },
    (s) => {
      s.observations[1].confirmedPeriod.observedAt = "2026-09-11T02:00:00Z";
    },
    (s) => {
      s.observations[1].confirmedPeriod.endsAt =
        s.observations[1].confirmedPeriod.startsAt;
    },
    (s) => {
      s.anchor.sourceUrl = "https://example.com";
    },
    (s) => {
      s.anchor.origin = "manual";
    },
    (s) => {
      s.nextEstimate.intervalDays = 42;
    },
    (s) => {
      s.nextEstimate.startDate = "2026-02-30";
    },
    (s) => {
      s.nextEstimate.startDate = "2026-10-03";
    },
    (s) => {
      s.nextEstimate.timeZone = "UTC";
    },
    (s) => {
      s.nextEstimate.basisOrigin = "estimated";
    },
    (s) => {
      s.nextEstimate.basisSourceUrl = "https://example.com";
    },
  ].map((change) => changeStash(change).stashSales),
];

test("stash source scopes and precise or date-only fields fail closed", () => {
  for (const stashSales of badStash)
    assert.throws(() => parsePromotionFeed({ ...feed, stashSales }));
  for (const change of [
    (s) => {
      s.anchor.startDate = "2026-02-30";
    },
    (s) => {
      s.anchor.scope = [{ service: "kakao", game: "both" }];
    },
    (s) => {
      s.anchor.sourceUrls = ["https://example.com"];
    },
    (s) => {
      s.anchor.sourceUrls = Array.from(
        { length: 5 },
        (_, i) => `https://poe.kakaogames.com/forum/view-thread/${i}`,
      );
    },
    (s) => {
      s.anchor.sourceUrls = [
        "https://poe.kakaogames.com/forum/view-thread/3998528/filter-account-type/staff",
      ];
    },
  ]) {
    const sample = structuredClone(samples.manual);
    change(sample.stashSales);
    assert.throws(() => parsePromotionFeed(sample));
  }
});

test("producer payloads retain the actual launcher's common contract when available", async (t) => {
  const path = resolve(
    process.env.PROMOTIONS_CONSUMER_MODULE ?? "src/shared/promotions.ts",
  );
  if (!existsSync(path)) {
    if (process.env.PROMOTIONS_CONSUMER_MODULE)
      throw new Error("Explicit consumer module missing");
    t.skip(
      "Launcher feature not merged yet; pass PROMOTIONS_CONSUMER_MODULE for cross-worktree comparison",
    );
    return;
  }
  // The launcher uses bundler-style imports; keep this Node-only check dependency-free.
  const hooks = registerHooks({
    resolve(specifier, context, nextResolve) {
      if (
        context.parentURL?.endsWith(".ts") &&
        /^\.\.?\//.test(specifier) &&
        !extname(specifier)
      ) {
        return nextResolve(`${specifier}.ts`, context);
      }
      return nextResolve(specifier, context);
    },
  });
  t.after(() => hooks.deregister());
  const consumer = await import(pathToFileURL(path).href);
  if (!process.env.PROMOTIONS_CONSUMER_MODULE) {
    checkCommunity(consumer.parsePromotionFeed);
    assert.deepEqual(
      consumer.getPromotionEvents(consumer.parsePromotionFeed(mixed)),
      [event, communityEvent],
    );
  } else {
    assert.deepEqual(consumer.parsePromotionFeed(mixed).events, feed.events);
  }
  // A shipped consumer ignores optional title. New-app title preservation and
  // validation have their own app gate; this bridge proves safe staged delivery.
  const withoutDisplayMetadata = (value) => ({
    ...value,
    events: value.events.map(
      ({
        title: _title,
        gameUnknown: _gameUnknown,
        sourcePublishedAt: _published,
        sourceGroupId: _group,
        ...entry
      }) => entry,
    ),
  });
  const titleInput = {
    ...feed,
    events: [{ ...event, title: "  Raven's\u00a0 &   Moon  " }],
  };
  assert.deepEqual(
    withoutDisplayMetadata(consumer.parsePromotionFeed(titleInput)),
    withoutDisplayMetadata(parsePromotionFeed(titleInput)),
  );
  const produced = {
    schemaVersion: 1,
    generatedAt: "2026-11-06T12:00:00Z",
    events: parseArticle(
      readFileSync(
        new URL("./fixtures/exilecon-4012689.html", import.meta.url),
        "utf8",
      ),
      "https://www.pathofexile.com/forum/view-thread/4012689",
    ),
  };
  const consumed = consumer.parsePromotionFeed(
    JSON.parse(JSON.stringify(produced)),
  );
  assert.deepEqual(
    withoutDisplayMetadata(consumed),
    withoutDisplayMetadata(parsePromotionFeed(produced)),
  );
  const unknown = {
    ...produced,
    events: parseArticle(
      readFileSync(
        new URL("./fixtures/exilecon-4012689.html", import.meta.url),
        "utf8",
      ),
      "https://www.pathofexile.com/forum/view-thread/4012689",
      undefined,
      compileGameRules({ rules: [] }),
    ),
  };
  assert.deepEqual(
    unknown.events.map((event) => [event.game, event.gameUnknown]),
    [
      ["poe1", true],
      ["poe2", true],
    ],
  );
  assert.deepEqual(
    withoutDisplayMetadata(
      consumer.parsePromotionFeed(JSON.parse(JSON.stringify(unknown))),
    ),
    withoutDisplayMetadata(parsePromotionFeed(unknown)),
  );
  for (const input of [...valid, ...Object.values(samples)])
    assert.deepEqual(
      withoutDisplayMetadata(parsePromotionFeed(input)),
      withoutDisplayMetadata(consumer.parsePromotionFeed(input)),
    );
  for (const input of invalid)
    assert.throws(() => consumer.parsePromotionFeed(input));
  for (const watchUrl of watchUrls.valid) {
    const input = { ...feed, events: [{ ...event, watchUrl }] };
    assert.deepEqual(
      consumer.parsePromotionFeed(input),
      parsePromotionFeed(input),
    );
  }
  for (const watchUrl of watchUrls.invalid)
    assert.throws(() =>
      consumer.parsePromotionFeed({
        ...feed,
        events: [{ ...event, watchUrl }],
      }),
    );
  assert.throws(() =>
    consumer.parsePromotionFeed({
      ...feed,
      events: [{ ...event, kind: "stash-sale", watchUrl: watchUrls.valid[0] }],
    }),
  );
  for (const stashSales of badStash)
    assert.throws(() => consumer.parsePromotionFeed({ ...feed, stashSales }));
});
