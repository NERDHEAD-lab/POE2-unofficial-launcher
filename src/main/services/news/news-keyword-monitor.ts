import { FORWARDED_FORUM_POSTS } from "./news-board";
import {
  matchNewsKeywords,
  newsKeywordKey,
  type NewsKeywordPreferences,
} from "../../../shared/news-keywords";

import type { NewsItem, NewsSource } from "../../../shared/types";
import type { NewsFeedHead, NewsSelection } from "../NewsService";

export interface KeywordNewsAlert {
  source: NewsSource;
  item: NewsItem;
  matches: string[];
}

interface FeedBaseline {
  newest: number;
  keywords: Set<string>;
  identities: Set<string>;
}

export interface LandingPublicationLookup {
  source: NewsSource;
  item: NewsItem;
  matches: string[];
  notBefore: number;
  inFlight: boolean;
  missing?: boolean;
}

interface NewsObservation {
  alerts: KeywordNewsAlert[];
  lookups: LandingPublicationLookup[];
}

const MAX_SEEN_ARTICLES = 1024;
const MAX_LANDING_LOOKUPS_PER_POLL = 3;
const selectionKey = ({ game, service }: NewsSelection) =>
  JSON.stringify([game, service]);
const articleKey = (item: NewsItem) =>
  FORWARDED_FORUM_POSTS[item.id] ?? item.id;

class SelectionBaseline {
  primed = new Set<string>();
  readonly feeds = new Map<string, FeedBaseline>();
  landing?: { checkedAt: number; keywords: Set<string> };
  readonly pendingLanding = new Map<string, LandingPublicationLookup>();

  constructor(
    readonly startedAt: number,
    public token: number,
  ) {}
}

export class NewsKeywordMonitor {
  private selection = "";
  private active = false;
  private keywords = new Map<string, string>();
  private revision = 0;
  private readonly baselines = new Map<string, SelectionBaseline>();
  private current = new SelectionBaseline(0, 0);

  constructor(
    private readonly readSeen: (scope: string) => string[],
    private readonly writeSeen: (scope: string, identities: string[]) => void,
  ) {}

  update(
    selection: NewsSelection,
    preferences: NewsKeywordPreferences,
    now: number,
  ) {
    const nextSelection = selectionKey(selection);
    const active = preferences.notify && preferences.keywords.length > 0;
    const nextKeywords = new Map(
      preferences.keywords.map((word) => [newsKeywordKey(word), word]),
    );
    const added = [...nextKeywords.keys()].some(
      (key) => !this.keywords.has(key),
    );
    const termsChanged = added || nextKeywords.size !== this.keywords.size;
    if (!active) {
      this.baselines.clear();
    } else {
      if (termsChanged) {
        // A removed term must not inherit an old boundary when added again.
        for (const state of this.baselines.values()) {
          state.token = ++this.revision;
          for (const key of state.primed)
            if (!nextKeywords.has(key)) state.primed.delete(key);
          for (const baseline of [...state.feeds.values(), state.landing]) {
            if (!baseline) continue;
            for (const key of baseline.keywords)
              if (!nextKeywords.has(key)) baseline.keywords.delete(key);
          }
          for (const [id, lookup] of state.pendingLanding) {
            lookup.matches = lookup.matches.filter((label) =>
              nextKeywords.has(newsKeywordKey(label)),
            );
            if (!lookup.matches.length) state.pendingLanding.delete(id);
          }
        }
      }
      this.current =
        this.baselines.get(nextSelection) ??
        new SelectionBaseline(now, ++this.revision);
      this.baselines.set(nextSelection, this.current);
    }
    this.selection = nextSelection;
    this.active = active;
    this.keywords = nextKeywords;
  }

  get pendingBaseline(): number | undefined {
    return this.active && this.current.primed.size !== this.keywords.size
      ? this.current.token
      : undefined;
  }

  finishBaseline(token: number) {
    if (this.accepts(token))
      this.current.primed = new Set(this.keywords.keys());
  }

  get enabled(): boolean {
    return this.active;
  }

  capture(source: NewsSource): number | undefined {
    return this.active && selectionKey(source) === this.selection
      ? this.current.token
      : undefined;
  }

  accepts(token: number): boolean {
    return this.active && token === this.current.token;
  }

  boundary(token: number, source: NewsSource, feedId: string) {
    if (!this.accepts(token) || selectionKey(source) !== this.selection)
      return undefined;
    return this.current.feeds.get(JSON.stringify([source.category, feedId]));
  }

  observe(token: number, heads: NewsFeedHead[]): NewsObservation {
    if (!this.accepts(token) || !heads.length)
      return { alerts: [], lookups: [] };
    const previouslySeen = new Set(this.readSeen(this.selection));
    const newIdentities = new Set<string>();
    const alerts = new Map<string, KeywordNewsAlert>();
    const official = new Map<string, NewsItem>();
    const landingHeads: NewsFeedHead[] = [];

    for (const { source, feedId, items, checkedAt } of heads) {
      if (selectionKey(source) !== this.selection) continue;
      if (feedId === "landing:events") {
        landingHeads.push({ source, feedId, items, checkedAt });
        continue;
      }
      const key = JSON.stringify([source.category, feedId]);
      const baseline = this.current.feeds.get(key);
      const watched = baseline
        ? [...this.keywords].flatMap(([term, label]) =>
            baseline.keywords.has(term) ? [label] : [],
          )
        : [];
      let latest = baseline?.newest ?? this.current.startedAt;
      for (const item of items) {
        const date = item.publishedAt;
        if (!/^(?:forum|community):/.test(item.id)) continue;
        const id = articleKey(item);
        if (date === undefined || !Number.isFinite(date)) continue;
        newIdentities.add(id);
        official.set(id, item);
        latest = Math.max(latest, date);
        if (!baseline || date < baseline.newest || previouslySeen.has(id))
          continue;
        const matches = matchNewsKeywords(item.title, watched);
        if (!matches.length) continue;
        const prior = alerts.get(id);
        if (prior) {
          prior.matches = [...new Set([...prior.matches, ...matches])];
        } else {
          alerts.set(id, { item, source, matches });
        }
      }
      const identities = new Set(
        items.filter(({ isSticky }) => !isSticky).map(articleKey),
      );
      this.current.feeds.set(key, {
        newest: latest,
        keywords: new Set(this.keywords.keys()),
        identities,
      });
    }
    const lookups: LandingPublicationLookup[] = [];
    for (const { source, items, checkedAt } of landingHeads) {
      const previous = this.current.landing;
      const watched = [...this.keywords].flatMap(([term, label]) =>
        previous?.keywords.has(term) ? [label] : [],
      );
      this.current.landing = {
        checkedAt: Math.max(
          checkedAt,
          previous?.checkedAt ?? this.current.startedAt,
        ),
        keywords: new Set(this.keywords.keys()),
      };
      const current = new Set(items.map(articleKey));
      for (const id of this.current.pendingLanding.keys()) {
        if (!current.has(id)) this.current.pendingLanding.delete(id);
      }
      for (const item of items) {
        const id = articleKey(item);
        if (previouslySeen.has(id)) {
          this.current.pendingLanding.delete(id);
          continue;
        }
        const pending = this.current.pendingLanding.get(id);
        const matches =
          pending?.matches ?? matchNewsKeywords(item.title, watched);
        if (!previous || !matches.length) {
          newIdentities.add(id);
          continue;
        }
        const notBefore =
          pending?.notBefore ??
          Math.max(previous.checkedAt, this.current.startedAt);
        const original = official.get(id);
        if (original?.publishedAt !== undefined) {
          this.current.pendingLanding.delete(id);
          if (original.publishedAt >= notBefore && !alerts.has(id))
            alerts.set(id, { item: original, source, matches });
        } else if (!pending) {
          this.current.pendingLanding.set(id, {
            source,
            item,
            matches,
            notBefore,
            inFlight: false,
          });
        }
      }
    }
    this.saveSeen(previouslySeen, newIdentities);
    if (landingHeads.length) {
      const available =
        MAX_LANDING_LOOKUPS_PER_POLL -
        [...this.current.pendingLanding.values()].filter(
          ({ inFlight }) => inFlight,
        ).length;
      for (const [id, pending] of [...this.current.pendingLanding]) {
        if (pending.inFlight || pending.missing || lookups.length >= available)
          continue;
        pending.inFlight = true;
        lookups.push(pending);
        // Rotate failures behind the remaining candidates for the next poll.
        this.current.pendingLanding.delete(id);
        this.current.pendingLanding.set(id, pending);
      }
    }
    return { alerts: [...alerts.values()], lookups };
  }

  finishLandingLookup(
    token: number,
    lookup: LandingPublicationLookup,
    publishedAt: number | "missing" | undefined,
  ): KeywordNewsAlert | undefined {
    lookup.inFlight = false;
    const id = articleKey(lookup.item);
    if (!this.accepts(token) || this.current.pendingLanding.get(id) !== lookup)
      return undefined;
    if (publishedAt === "missing") {
      // Ignore this card only while it remains on the home page.
      lookup.missing = true;
      return undefined;
    }
    if (publishedAt === undefined || !Number.isFinite(publishedAt))
      return undefined;
    const previouslySeen = new Set(this.readSeen(this.selection));
    if (!previouslySeen.has(id)) this.saveSeen(previouslySeen, new Set([id]));
    this.current.pendingLanding.delete(id);
    if (previouslySeen.has(id)) return undefined;
    if (publishedAt < lookup.notBefore) return undefined;
    return {
      source: lookup.source,
      item: { ...lookup.item, publishedAt },
      matches: lookup.matches,
    };
  }

  private saveSeen(previous: Set<string>, current: Set<string>): void {
    if (!current.size) return;
    const history = [
      ...[...previous].filter((id) => !current.has(id)),
      ...current,
    ];
    this.writeSeen(this.selection, history.slice(-MAX_SEEN_ARTICLES));
  }
}
