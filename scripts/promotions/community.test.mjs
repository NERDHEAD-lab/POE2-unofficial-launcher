import assert from "node:assert/strict";
import test from "node:test";
import { collect } from "./collect.mjs";
import { parseCommunityArticle, compileGameRules } from "./collector.mjs";
import { communityUrl, readCommunity } from "./community.mjs";

const text = (text) => ({ type: "text", text });
const time = (date) => ({ type: "datetime", attrs: { date } });
const br = { type: "hardBreak" };
const heading = (title, level = 2) => ({
  type: "heading",
  attrs: { level },
  content: [br, text(title)],
});
const p = (...content) => ({ type: "paragraph", content });
const start = "Sun, 01 Mar 2026 18:00:00 GMT";
const end = "2026-03-02T00:00:00.000Z";
const next = "2026-03-03T00:00:00.000Z";
const period = (from, to) =>
  p(text("Start Time: "), time(from), br, text("End Time: "), time(to));
const post = (id, content) => ({
  id,
  type: "announcement",
  identityTheme: "staff",
  locale: "en_US",
  tags: [{ id: "announcement" }],
  title: "Festival news",
  createTime: "2026-02-27T00:42:04+00:00",
  content: { type: "doc", content },
});
const multi = post(47, [
  p(text("Festival Twitch "), text("Drops")),
  heading("First reward"),
  p(text("Start Time: "), time(start)),
  p(text("End Time: "), time(end)),
  p(
    text(
      "Accumulate watch time on any channel in the Path of Exile 2 category.",
    ),
  ),
  heading("Second reward"),
  p(
    text("Watch the next show. Start: "),
    time(end),
    text(" End: "),
    time(next),
  ),
  heading("Support a Streamer"),
  period(start, next),
  p(text("Purchase a subscription while watching.")),
  heading("Discord Quest"),
  period(start, next),
  heading("FAQ"),
  heading("Will Twitch Drops return?", 3),
  period(start, next),
]);
const single = {
  ...post(81, [
    heading("How to receive a reward"),
    p(
      text("Tune in to "),
      {
        ...text("Our show"),
        marks: [
          { type: "link", attrs: { href: "https://www.twitch.tv/our_show" } },
        ],
      },
      text(" at "),
      time(start),
      br,
      br,
      ...period(start, end).content,
      br,
      text("Watch for 30 minutes. Available in Path of Exile 1 later."),
    ),
  ]),
  title: "An Independent Show — Twitch Drops",
};
async function parse(article, rules, url = communityUrl(article.id)) {
  const data = await readCommunity(url, async () =>
    JSON.stringify({ data: article }),
  );
  return parseCommunityArticle(data, url, rules);
}

test("unnamed campaigns use the article and viewing section, not event-specific names or dates", async () => {
  const events = await parse(multi);
  assert.deepEqual(
    events.map((e) => [e.game, e.title, e.startsAt, e.endsAt]),
    [
      ["poe2", "First reward 트위치 드롭스", "2026-03-01T18:00:00.000Z", end],
      ["poe2", "Second reward 트위치 드롭스", end, next],
    ],
  );
  assert.notEqual(events[0].id, events[1].id);
  const [show] = await parse(single);
  assert.equal(show.watchUrl, "https://www.twitch.tv/our_show");
  assert.equal(show.title, single.title);
  assert.equal(show.game, "poe2");
  assert.equal(show.sourcePublishedAt, "2026-02-27T00:42:04.000Z");
  for (const games of [
    { poe1: true, poe2: true },
    { poe1: false, poe2: false },
  ]) {
    const rules = compileGameRules({
      rules: [{ type: "keyword", value: "Our show", games }],
    });
    assert.deepEqual(
      (await parse(single, rules)).map((e) => e.game),
      games.poe1 ? ["poe1", "poe2"] : [],
    );
  }
});

test("intro and parent evidence cover child time slots without leaking into siblings", async () => {
  const intro = {
    ...post(95, [
      p(text("Watch this show. No subscription required.")),
      period(start, end),
    ]),
    leadIn: "Twitch Drops are available",
  };
  assert.equal((await parse(intro)).length, 1);
  const parent = post(96, [
    heading("Twitch Drops"),
    p(text("Watch the Path of Exile category.")),
    heading("Opening", 3),
    period(start, end),
    heading("Finals", 3),
    period(end, next),
    heading("Other dates"),
    period(start, next),
    heading("Developer Q&A"),
    p(text("Watch the interview.")),
    period(start, next),
    heading("Bonus stream"),
    p(text("Watch the show. No Twitch Drops will be available.")),
    period(start, next),
    heading("Twitch Drops", 3),
    period(start, next),
    heading("Support a Streamer"),
    heading("Twitch Drops", 3),
    period(start, next),
  ]);
  const events = await parse(parent);
  assert.deepEqual(
    await parse({ ...parent, leadIn: "Twitch Drops are available" }),
    events,
  );
  assert.deepEqual(
    events.map((e) => e.game),
    ["poe1", "poe1"],
  );
  assert.deepEqual(
    events.map((e) => e.endsAt),
    [end, next],
  );
});

test("prose, repeated headings and literal rich text cannot inject new sections", async () => {
  const article = post(306, [
    heading("Twitch Drops"),
    period(start, end),
    period("2026-03-01T02:00:00Z", start),
    p(
      text("Drops will be enabled from "),
      time(start),
      text(" until "),
      time(end),
    ),
    p(
      text("Drops will be enabled from "),
      time(end),
      text(" until "),
      time(next),
    ),
    heading("Twitch Drops"),
    p(
      text("Drops will be enabled from "),
      time(next),
      text(" until "),
      time("2026-03-04T00:00:00Z"),
    ),
    p(
      text(
        '<h2>Support a Streamer</h2><a href="https://www.twitch.tv/other">Watch</a>',
      ),
    ),
  ]);
  const events = await parse(article);
  assert.equal(events.length, 4);
  assert.equal(new Set(events.map((e) => e.id)).size, 4);
  assert.equal(events[0].endsAt, end);
  assert.ok(events.every((e) => !e.watchUrl));
});

test("rejects untrusted, paid-only and incomplete schedules before replacing known data", async () => {
  for (const changes of [
    { id: 52 },
    { identityTheme: "player" },
    { type: "discussion" },
    { locale: "fr_FR" },
    { tags: [] },
    { createTime: "2026-02-31T00:00:00Z" },
  ])
    await assert.rejects(
      parse({ ...multi, ...changes }, undefined, communityUrl(multi.id)),
    );
  for (const content of [
    [heading("Twitch Drops"), period(start, "2026-03-03T00:00:00")],
    [heading("Twitch Drops"), period(end, start)],
    [
      heading("Twitch Drops"),
      period(start, end),
      heading("Extra Twitch Drops"),
      p(text("Start: "), time(end)),
    ],
    [
      heading("Twitch Drops"),
      period(start, end),
      p(text("Gift a subscription for a reward.")),
    ],
    [{ type: "blockquote", content: multi.content.content }],
  ])
    await assert.rejects(parse(post(830, content)));
});

const page = (data, total = data.length) =>
  JSON.stringify({ data, meta: { pagination: { total, count: data.length } } });
const options = {
  now: new Date("2026-03-01T20:00:00Z"),
  pause: async () => {},
  overrides: { events: [], disabledIds: [] },
};
test("bounded offset discovery isolates outages and rechecks active and disabled posts beyond the list", async () => {
  const calls = [];
  let readable = true;
  const fetchText = async (url) => {
    const u = new URL(url);
    if (!u.pathname.includes("/community/posts"))
      throw new Error("other service offline");
    calls.push(u);
    if (u.search) {
      if (!readable) return page([]);
      if (!u.searchParams.has("offset")) throw new Error("missing offset");
      const offset = Number(u.searchParams.get("offset"));
      return page(
        [
          offset === 1
            ? multi
            : { ...single, id: offset + 3, identityTheme: "player" },
        ],
        100,
      );
    }
    if (!readable) throw new Error("post unavailable");
    return JSON.stringify({ data: multi });
  };
  const { feed, summary } = await collect({ ...options, fetchText });
  assert.deepEqual(
    calls
      .filter((u) => u.search)
      .map((u) => [u.searchParams.get("tags[]"), u.searchParams.get("offset")]),
    [
      ["announcement", "0"],
      ["announcement", "1"],
      ["announcement", "2"],
    ],
  );
  assert.equal(calls.length, 4);
  assert.equal(feed.communityDrops.length, 2);
  assert.match(summary, /Twitch drops: 2/);
  assert.deepEqual(feed.events, []);
  const overrides = { events: [], disabledIds: [feed.communityDrops[0].id] };
  const disabled = await collect({
    ...options,
    fetchText,
    overrides,
    previous: feed,
  });
  assert.deepEqual(disabled.feed.communityDrops, feed.communityDrops.slice(1));
  readable = false;
  const stale = await collect({
    ...options,
    fetchText,
    previous: feed,
    now: new Date(end),
  });
  assert.deepEqual(stale.feed.communityDrops, feed.communityDrops.slice(1));
  assert.ok(stale.warnings.some((x) => x.includes("post unavailable")));
  const recheck = await collect({ ...options, fetchText, overrides });
  assert.ok(recheck.warnings.some((x) => x.includes("disabled source")));
  const expired = await collect({
    ...options,
    fetchText,
    previous: feed,
    now: new Date(next),
  });
  assert.equal(expired.feed.communityDrops, undefined);
});
