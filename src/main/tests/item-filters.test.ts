// @vitest-environment node
import { expect, it, vi } from "vitest";

import { filterLayout } from "../filter-window";
import { FilterClient, FilterSessionError } from "../kakao/item-filters";

vi.mock("electron", () => ({}));

const account =
  '<div id="statusBar"><span class="statusItem loggedInStatus"><span class="profile-link"><a href="/account/view-profile/Example-1234">Example#1234</a></span></span></div>';
const author = '<span class="profile-link"><a>Author</a></span>';
const ladderPath = "/item-filter/ladder/follower/type/PoE2";
function ladder(id: string, game = "PoE2") {
  // The Korean ladder really has an unclosed hyperlink.
  return (
    '<select id="typeFilter"><option value="' +
    game +
    '" selected></option></select>' +
    '<div class="item-filter-ladder-view"><table><tbody><tr class="entry"><td>1</td><td><a href="/item-filter/' +
    id +
    '">A &amp; B</td><td>' +
    author +
    "</td><td></td><td><strong>9,000</strong></td></tr></tbody></table></div>"
  );
}
function followed(id: string, game: number) {
  return (
    '<div class="item-filter"><h3><a href="/item-filter/' +
    id +
    '">My filter</a></h3><div class="item-filter-platform">PoE ' +
    game +
    "</div>" +
    author +
    '<form action="/item-filter/unfollow"><button class="unfollow-button"></button></form><div class="followers"><span class="number">1,234</span></div></div>'
  );
}
const mine = (rows = "") =>
  '<div class="item-filters-list-view"><div class="item-filter">Own filter</div>' +
  rows +
  "</div>";
const detail =
  '<div class="item-filter-view"><div class="item-filter-platform">PoE 2</div>' +
  author +
  '<form method="post" action="/item-filter/follow"><button type="submit" name="followId" value="892"></button></form></div>';

function fixture() {
  const request =
    vi.fn<(url: string, init: RequestInit) => Promise<Response>>();
  const client = new FilterClient("Example#1234", request);
  const reply = (html: string, header = account) =>
    request.mockResolvedValueOnce(new Response(header + html));
  return { request, client, reply };
}

it("places subscriptions first, excludes other games and refreshes membership independently of ranking", async () => {
  const { client, request, reply } = fixture();
  reply(
    ladder("A") +
      '<div class="pagination"><a href="' +
      ladderPath +
      '/page/2"></a></div>',
  );
  reply(mine(followed("Z", 2) + followed("A", 2) + followed("Old", 1)));
  reply(ladder("B"));
  const rows = await client.list("POE2");
  expect(rows.map((x) => x.id)).toEqual(["Z", "A", "B"]);
  expect(rows[2]).toMatchObject({
    subscribed: false,
    name: "A & B",
    followers: 9000,
  });
  reply(mine(followed("B", 2)));
  expect((await client.list("POE2")).map((x) => x.id)).toEqual(["B", "A"]);
  expect(request).toHaveBeenCalledTimes(4);
  reply(ladder("Old", "Normal"));
  reply(mine(followed("Old", 1)));
  expect(await client.list("POE1")).toHaveLength(1);
  expect(request.mock.calls[4][0]).toMatch(/ladder\/follower$/);
});

it("exports both games from a single profile read and looks up only unknown public IDs", async () => {
  const { client, request, reply } = fixture();
  const signal = new AbortController().signal;
  reply(ladder("Ranked"));
  reply(mine(followed("Old", 1) + followed("New", 2)));
  await client.list("POE2");
  expect(client.subscriptionIds).toEqual({ POE1: ["Old"], POE2: ["New"] });
  expect(await client.resolveShared("Ranked", signal)).toMatchObject({
    game: "POE2",
    subscribed: false,
  });
  expect(await client.resolveShared("Old", signal)).toMatchObject({
    game: "POE1",
    subscribed: true,
  });
  expect(await client.resolveShared("../bad", signal)).toBeUndefined();
  expect(request).toHaveBeenCalledTimes(2);
  const other = detail
    .replace("PoE 2", "PoE 1")
    .replace(author, '<h1 class="item-filter-title">My filter</h1>' + author);
  reply(other);
  const row = (await client.resolveShared("Extra", signal))!;
  expect(row).toMatchObject({
    game: "POE1",
    id: "Extra",
    name: "My filter",
    author: "Author",
    subscribed: false,
  });
  request.mockResolvedValueOnce(new Response("", { status: 404 }));
  expect(await client.resolveShared("Deleted", signal)).toBeUndefined();
  reply(other.replace("My filter", "Changed"));
  await expect(client.followShared(row, () => true)).rejects.toThrow(
    "identity",
  );
  reply(other);
  await expect(client.followShared(row, () => false)).rejects.toThrow(
    "selection",
  );
  expect(request.mock.calls.some(([, init]) => init.method === "POST")).toBe(
    false,
  );
  reply(other);
  request.mockResolvedValueOnce(new Response(""));
  reply(mine(followed("Extra", 1) + followed("Old", 1) + followed("New", 2)));
  expect(await client.followShared(row, () => true)).toBe(true);
  expect(client.subscriptionIds?.POE1).toEqual(["Extra", "Old"]);
  client.dispose();
  expect(client.subscriptionIds).toBeUndefined();
});

it("does not retry an uncertain POST and uses the verified server list", async () => {
  const { client, request, reply } = fixture();
  reply(ladder("A"));
  reply(mine());
  const [row] = await client.list("POE2");
  reply(detail);
  request.mockRejectedValueOnce(new Error("timeout"));
  reply(mine(followed("A", 2)));
  expect(
    (await client.change("POE2", row, true, () => true))[0].subscribed,
  ).toBe(true);
  const posts = request.mock.calls.filter(([, init]) => init.method === "POST");
  expect(posts).toHaveLength(1);
  expect(posts[0][0]).toBe("https://poe.kakaogames.com/item-filter/follow");
  expect(posts[0][1]).toMatchObject({
    body: "followId=892",
    redirect: "manual",
  });
});

it("rejects changed identity, game and foreign form targets before writing", async () => {
  const { client, request, reply } = fixture();
  reply(ladder("A"));
  reply(mine());
  const [row] = await client.list("POE2");
  reply(detail, account.replace("Example#", "Other#"));
  await expect(
    client.change("POE2", row, true, () => true),
  ).rejects.toBeInstanceOf(FilterSessionError);
  reply(detail.replace("PoE 2", "PoE 1"));
  await expect(client.change("POE2", row, true, () => true)).rejects.toThrow();
  reply(
    detail.replace(
      "/item-filter/follow",
      "https://example.org/item-filter/follow",
    ),
  );
  reply(mine());
  expect(
    (await client.change("POE2", row, true, () => true))[0].subscribed,
  ).toBe(false);
  expect(request.mock.calls.some(([, init]) => init.method === "POST")).toBe(
    false,
  );
});

it("does not cache a broken ranking or fetch an arbitrary pagination target", async () => {
  const { client, request, reply } = fixture();
  reply(
    ladder("A") +
      '<div class="pagination"><a href="//example.org/2"></a></div>',
  );
  reply(mine());
  await expect(client.list("POE2")).rejects.toThrow();
  reply(ladder("A"));
  reply(mine());
  expect(await client.list("POE2")).toHaveLength(1);
  expect(
    request.mock.calls.map(([url]) => new URL(url).hostname),
  ).not.toContain("example.org");
});

it("docks at the right edge, using an inset panel in fullscreen or when no usable space remains", () => {
  const work = { x: -1920, y: 0, width: 1920, height: 1080 };
  const main = { x: -1880, y: 21, width: 1440, height: 960 };
  expect(filterLayout(main, work, false)).toEqual({
    embedded: false,
    rect: { x: -440, y: 21, width: 380, height: 960 },
  });
  expect(filterLayout(main, work, true).embedded).toBe(true);
  expect(filterLayout({ ...main, x: -1450 }, work, false).embedded).toBe(true);
});
it("rechecks the selected game after awaiting detail and keeps a missing header distinct from logout", async () => {
  const { client, request, reply } = fixture();
  reply(ladder("A"));
  reply(mine());
  const [row] = await client.list("POE2");
  reply(detail);
  let game = "POE2";
  const change = client.change("POE2", row, true, () => game === "POE2");
  game = "POE1";
  await expect(change).rejects.toThrow("selection changed");
  expect(request).toHaveBeenCalledTimes(3);
  reply("<div>maintenance</div>", "");
  await expect(client.list("POE2")).rejects.toThrow(
    "Account header unavailable",
  );
  reply(
    '<div id="statusBar"><div class="row2 loggedOut"><a class="statusItem" href="/login">로그인</a></div></div>',
    "",
  );
  await expect(client.list("POE2")).rejects.toBeInstanceOf(FilterSessionError);
});
