import { parse } from "node-html-parser";

import { validFilterId } from "../../shared/filter-share";
import { KAKAO_BASE_URLS } from "../../shared/kakao-url-policy";
import { filterUrl } from "../../shared/web-shortcuts";
import { KAKAO_ACCOUNT_VALIDATION_SELECTORS } from "./account-validation-dom";

import type { ItemFilter, SharedFilter } from "../../shared/item-filters";
import type { ActiveGame } from "../../shared/types";
import type { HTMLElement } from "node-html-parser";

const origin = KAKAO_BASE_URLS.POE1;
const publicId = /^\/item-filter\/([\w-]+)$/;
const rankingLifetime = 5 * 60 * 1000;

export class FilterSessionError extends Error {}
class MissingFilterError extends Error {}

function required(value?: string) {
  if (!value?.trim()) throw new Error("Incomplete filter page");
  return value.trim();
}

function followers(node?: HTMLElement | null) {
  const number = required(node?.text).replaceAll(",", "");
  if (!/^\d+$/.test(number)) throw new Error("Missing follower count");
  return Number(number);
}

function filterLink(anchor?: HTMLElement | null) {
  return {
    id: required(publicId.exec(anchor?.getAttribute("href") ?? "")?.[1]),
    name: required(anchor?.text),
  };
}

function readGame(node: HTMLElement): ActiveGame {
  const label = node.querySelector(".item-filter-platform")?.text ?? "";
  const game = /\bPoE\s*([12])\b/i.exec(label)?.[1];
  if (!game) throw new Error("Unknown filter game");
  return game === "2" ? "POE2" : "POE1";
}

function readSubscriptions(page: HTMLElement) {
  const lists = page.querySelectorAll(".item-filters-list-view");
  if (!lists.length || page.querySelector(".pagination"))
    throw new Error("Missing subscription list");
  const rows = page.querySelectorAll(".item-filters-list-view .item-filter");
  const results: Record<ActiveGame, ItemFilter[]> = { POE1: [], POE2: [] };
  for (const row of rows) {
    // This page also contains filters authored by the user.
    if (
      !row.querySelector(
        'form[action="/item-filter/unfollow"] .unfollow-button',
      )
    )
      continue;
    results[readGame(row)].push({
      ...filterLink(row.querySelector("h3 a")),
      author: required(row.querySelector(".profile-link a")?.text),
      followers: followers(row.querySelector(".followers .number")),
      subscribed: true,
    });
  }
  if (
    page.querySelectorAll('form[action="/item-filter/unfollow"]').length !==
    rows.filter((row) => row.querySelector(".unfollow-button")).length
  )
    throw new Error("Unknown subscription layout");
  return results;
}

function readRanking(page: HTMLElement, game: ActiveGame) {
  const type = page
    .querySelector("#typeFilter option[selected]")
    ?.getAttribute("value");
  const rows = page.querySelectorAll(".item-filter-ladder-view tbody tr.entry");
  if (type !== (game === "POE2" ? "PoE2" : "Normal") || !rows.length)
    throw new Error("Missing filter ladder");
  return rows.map((row) => {
    const cells = row.querySelectorAll("td");
    return {
      ...filterLink(cells[1]?.querySelector("a")),
      author: required(cells[2]?.querySelector(".profile-link a")?.text),
      followers: followers(cells[4]?.querySelector("strong")),
      subscribed: false,
    };
  });
}

export function mergeFilters(
  mine: ItemFilter[],
  ranking: ItemFilter[],
  owner: string,
) {
  const byId = new Map(mine.map((row) => [row.id, row]));
  for (const row of ranking)
    if (row.author !== owner && !byId.has(row.id)) byId.set(row.id, row);
  return [...byId.values()];
}

// One instance per authenticated session. No HTML, account or subscription
// data is written to disk. An identity change invalidates the entire instance.
export class FilterClient {
  private readonly controller = new AbortController();
  private readonly rankings = new Map<
    ActiveGame,
    { time: number; rows: ItemFilter[] }
  >();
  private profile?: string;
  private subscriptions?: Record<ActiveGame, ItemFilter[]>;

  get subscriptionIds() {
    if (!this.subscriptions) return;
    return {
      POE1: this.subscriptions.POE1.map((row) => row.id),
      POE2: this.subscriptions.POE2.map((row) => row.id),
    };
  }

  constructor(
    private readonly owner: string,
    private readonly request: (
      url: string,
      init: RequestInit,
    ) => Promise<Response>,
  ) {}

  dispose() {
    this.controller.abort();
    this.rankings.clear();
    this.subscriptions = undefined;
  }

  private async page(path: string, signal?: AbortSignal) {
    const response = await this.request(origin + path, {
      credentials: "include",
      cache: "no-store",
      redirect: "manual",
      signal: AbortSignal.any([
        ...(signal ? [signal] : []),
        this.controller.signal,
        AbortSignal.timeout(15000),
      ]),
    });
    if (response.status === 401) throw new FilterSessionError();
    if (response.status === 404 || response.status === 410)
      throw new MissingFilterError();
    if (!response.ok) throw new Error("Failed to read filter page");
    // The official ladder omits </a> inside name cells. Repair only these
    // plain-text cells before parsing so rows remain separate.
    const html = await response.text();
    const page = parse(
      html.replace(/(<td>\s*<a\b[^>]+>[^<>]+)(<\/td>)/gi, "$1</a>$2"),
    );
    const account = page.querySelector(
      KAKAO_ACCOUNT_VALIDATION_SELECTORS.STATUS_NICKNAME,
    );
    const profile = account?.getAttribute("href");
    if (!account?.text.trim()) {
      const login = page
        .querySelectorAll(KAKAO_ACCOUNT_VALIDATION_SELECTORS.STATUS_LOGIN_BTN)
        .some(
          (link) =>
            link.getAttribute("href") === "/login" &&
            link.text.trim() === "로그인",
        );
      if (login) throw new FilterSessionError();
      throw new Error("Account header unavailable");
    }
    if (!profile || !/^\/account\/view-profile\/[^/?#\\]+$/.test(profile))
      throw new Error("Missing profile link");
    if (
      account.text.trim() !== this.owner ||
      (this.profile && profile !== this.profile)
    )
      throw new FilterSessionError();
    this.profile = profile;
    return page;
  }

  async mine(game: ActiveGame) {
    if (!this.profile) throw new FilterSessionError();
    const page = await this.page(this.profile + "/item-filters");
    this.subscriptions = readSubscriptions(page);
    return this.subscriptions[game];
  }

  cachedList(game: ActiveGame) {
    const ranking = this.rankings.get(game);
    if (this.subscriptions && ranking)
      return mergeFilters(this.subscriptions[game], ranking.rows, this.owner);
  }

  async resolveShared(
    id: string,
    signal: AbortSignal,
  ): Promise<(SharedFilter & { subscribed: boolean }) | undefined> {
    if (!validFilterId(id) || !this.subscriptions) return;
    for (const game of ["POE1", "POE2"] as const) {
      const row =
        this.subscriptions[game].find((item) => item.id === id) ??
        this.rankings.get(game)?.rows.find((item) => item.id === id);
      if (row) {
        if (row.author === this.owner) return;
        return {
          game,
          id,
          author: row.author,
          name: row.name,
          subscribed: row.subscribed,
        };
      }
    }
    try {
      const detail = (
        await this.page("/item-filter/" + id, signal)
      ).querySelector(".item-filter-view");
      if (!detail) return;
      const name = detail.querySelector("h1.item-filter-title")?.text.trim();
      const author = detail.querySelector(".profile-link a")?.text.trim();
      if (!name || !author || author === this.owner) return;
      const subscribed = !!formValue(detail, "unfollow");
      if (!subscribed && !formValue(detail, "follow")) return;
      return { id, game: readGame(detail), name, author, subscribed };
    } catch (error) {
      if (error instanceof MissingFilterError) return;
      throw error;
    }
  }

  async list(game: ActiveGame, force = false) {
    const cached = this.rankings.get(game);
    if (!force && cached && Date.now() - cached.time < rankingLifetime)
      return mergeFilters(await this.mine(game), cached.rows, this.owner);
    const path = new URL(filterUrl(game, "Kakao Games")).pathname;
    const first = await this.page(path);
    const rows = readRanking(first, game);
    const mine = await this.mine(game);
    const pages = first.querySelectorAll(".pagination a").map((a) => {
      const href = required(a.getAttribute("href"));
      const number = href.slice((path + "/page/").length);
      if (!href.startsWith(path + "/page/") || !/^\d+$/.test(number))
        throw new Error("Unexpected ladder link");
      return Number(number);
    });
    const count = Math.max(1, ...pages);
    if (count > 25) throw new Error("Unexpected page count");
    for (let n = 2; n <= count; n++) {
      rows.push(...readRanking(await this.page(path + "/page/" + n), game));
    }
    this.rankings.set(game, { time: Date.now(), rows });
    return mergeFilters(mine, rows, this.owner);
  }

  async change(
    game: ActiveGame,
    item: ItemFilter,
    subscribe: boolean,
    isCurrent: () => boolean,
  ) {
    await this.submit(game, item, subscribe, isCurrent);
    const mine = await this.mine(game);
    const ranking = this.rankings.get(game)?.rows ?? [];
    return mergeFilters(mine, ranking, this.owner);
  }

  async followShared(item: SharedFilter, isCurrent: () => boolean) {
    const sent = await this.submit(
      item.game,
      { ...item, subscribed: false },
      true,
      isCurrent,
      true,
    );
    const mine = await this.mine(item.game);
    if (!mine.some((row) => row.id === item.id && row.author === item.author))
      throw new Error("Subscription not confirmed");
    return sent;
  }

  private async submit(
    game: ActiveGame,
    item: Omit<ItemFilter, "followers">,
    subscribe: boolean,
    isCurrent: () => boolean,
    verifyName = false,
  ) {
    if (!/^[\w-]+$/.test(item.id) || item.subscribed === subscribe)
      throw new Error("Invalid selection");
    const path = "/item-filter/" + item.id;
    const detail = (await this.page(path)).querySelector(".item-filter-view");
    if (
      !detail ||
      readGame(detail) !== game ||
      (verifyName &&
        detail.querySelector("h1.item-filter-title")?.text.trim() !==
          item.name) ||
      detail.querySelector(".profile-link a")?.text.trim() !== item.author
    )
      throw new Error("Filter identity changed");
    const action = subscribe ? "follow" : "unfollow";
    const target = "/item-filter/" + action;
    const field = action + "Id";
    const value = formValue(detail, action);
    if (value) {
      this.controller.signal.throwIfAborted();
      if (!isCurrent()) throw new Error("Filter selection changed");
      // Never retry a POST, even on a timeout. The server may have applied it.
      await this.request(origin + target, {
        method: "POST",
        credentials: "include",
        cache: "no-store",
        redirect: "manual",
        headers: {
          "Content-Type": "application/x-www-form-urlencoded",
          Origin: origin,
          Referer: origin + path,
        },
        body: new URLSearchParams({ [field]: value }).toString(),
        signal: AbortSignal.any([
          this.controller.signal,
          AbortSignal.timeout(15000),
        ]),
      }).catch(() => undefined);
      return true;
    }
    return false;
  }
}

function formValue(detail: HTMLElement, action: "follow" | "unfollow") {
  const value = detail
    .querySelector(
      `form[method="post"][action="/item-filter/${action}"] button[type="submit"][name="${action}Id"]`,
    )
    ?.getAttribute("value");
  return value && /^\d+$/.test(value) ? value : undefined;
}
