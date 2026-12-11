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

export class NewsKeywordMonitor {
  private selection = "";
  private active = false;
  private startedAt = 0;
  private keywords = new Map<string, string>();
  private revision = 0;
  private feeds = new Map<string, FeedBaseline>();
  private landing?: { checkedAt: number; keywords: Set<string> };
  private pendingLanding = new Map<string, LandingPublicationLookup>();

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
    const termsChanged =
      nextKeywords.size !== this.keywords.size ||
      [...nextKeywords.keys()].some((key) => !this.keywords.has(key));
    const needsBaseline =
      active &&
      (nextSelection !== this.selection ||
        !this.active ||
        [...nextKeywords.keys()].some((key) => !this.keywords.has(key)));
    if (nextSelection !== this.selection || active !== this.active) {
      this.feeds.clear();
      this.landing = undefined;
      this.pendingLanding.clear();
      this.startedAt = now;
      this.revision++;
    } else if (termsChanged) {
      this.revision++;
      // Only newly registered terms need another silent observation.
      for (const baseline of this.feeds.values()) {
        baseline.keywords = new Set(
          [...baseline.keywords].filter((key) => nextKeywords.has(key)),
        );
      }
      if (this.landing) {
        this.landing.keywords = new Set(
          [...this.landing.keywords].filter((key) => nextKeywords.has(key)),
        );
      }
      for (const [id, lookup] of this.pendingLanding) {
        lookup.matches = lookup.matches.filter((label) =>
          nextKeywords.has(newsKeywordKey(label)),
        );
        if (!lookup.matches.length) this.pendingLanding.delete(id);
      }
    }
    this.selection = nextSelection;
    this.active = active;
    this.keywords = nextKeywords;
    return needsBaseline;
  }

  get enabled(): boolean {
    return this.active;
  }

  capture(source: NewsSource): number | undefined {
    return this.active && selectionKey(source) === this.selection
      ? this.revision
      : undefined;
  }

  accepts(token: number): boolean {
    return this.active && token === this.revision;
  }

  boundary(token: number, source: NewsSource, feedId: string) {
    if (!this.accepts(token) || selectionKey(source) !== this.selection)
      return undefined;
    return this.feeds.get(JSON.stringify([source.category, feedId]));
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
      const baseline = this.feeds.get(key);
      const watched = baseline
        ? [...this.keywords].flatMap(([term, label]) =>
            baseline.keywords.has(term) ? [label] : [],
          )
        : [];
      let latest = baseline?.newest ?? this.startedAt;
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
      this.feeds.set(key, {
        newest: latest,
        keywords: new Set(this.keywords.keys()),
        identities,
      });
    }
    const lookups: LandingPublicationLookup[] = [];
    for (const { source, items, checkedAt } of landingHeads) {
      const previous = this.landing;
      const watched = [...this.keywords].flatMap(([term, label]) =>
        previous?.keywords.has(term) ? [label] : [],
      );
      this.landing = {
        checkedAt: Math.max(checkedAt, previous?.checkedAt ?? this.startedAt),
        keywords: new Set(this.keywords.keys()),
      };
      const current = new Set(items.map(articleKey));
      for (const id of this.pendingLanding.keys()) {
        if (!current.has(id)) this.pendingLanding.delete(id);
      }
      for (const item of items) {
        const id = articleKey(item);
        if (previouslySeen.has(id)) {
          this.pendingLanding.delete(id);
          continue;
        }
        const pending = this.pendingLanding.get(id);
        const matches =
          pending?.matches ?? matchNewsKeywords(item.title, watched);
        if (!previous || !matches.length) {
          newIdentities.add(id);
          continue;
        }
        const notBefore =
          pending?.notBefore ?? Math.max(previous.checkedAt, this.startedAt);
        const original = official.get(id);
        if (original?.publishedAt !== undefined) {
          this.pendingLanding.delete(id);
          if (original.publishedAt >= notBefore && !alerts.has(id))
            alerts.set(id, { item: original, source, matches });
        } else if (!pending) {
          this.pendingLanding.set(id, {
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
        [...this.pendingLanding.values()].filter(({ inFlight }) => inFlight)
          .length;
      for (const [id, pending] of [...this.pendingLanding]) {
        if (pending.inFlight || lookups.length >= available) continue;
        pending.inFlight = true;
        lookups.push(pending);
        // Rotate failures behind the remaining candidates for the next poll.
        this.pendingLanding.delete(id);
        this.pendingLanding.set(id, pending);
      }
    }
    return { alerts: [...alerts.values()], lookups };
  }

  finishLandingLookup(
    token: number,
    lookup: LandingPublicationLookup,
    publishedAt: number | undefined,
  ): KeywordNewsAlert | undefined {
    lookup.inFlight = false;
    const id = articleKey(lookup.item);
    if (
      !this.accepts(token) ||
      this.pendingLanding.get(id) !== lookup ||
      publishedAt === undefined ||
      !Number.isFinite(publishedAt)
    )
      return undefined;
    const previouslySeen = new Set(this.readSeen(this.selection));
    if (!previouslySeen.has(id)) this.saveSeen(previouslySeen, new Set([id]));
    this.pendingLanding.delete(id);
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
