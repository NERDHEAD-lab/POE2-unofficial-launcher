import Store from "electron-store";

import {
  NEWS_CACHE_DEFAULTS,
  NEWS_CACHE_STORE_NAME,
} from "../../../shared/news-config";
import { logger } from "../../utils/logger";

import type { NewsServiceState } from "../../../shared/types";

type MetadataKey = Exclude<keyof NewsServiceState, "contents">;

/** NewsService is the sole writer. A Store.get() would synchronously parse the
 * entire file, including on every focus, selection and visibility change. */
export class NewsCache {
  private readonly metadata = new Store<NewsServiceState>({
    name: NEWS_CACHE_STORE_NAME,
    defaults: NEWS_CACHE_DEFAULTS,
  });
  private articles?: Store<Pick<NewsServiceState, "contents">>;
  private readonly state: NewsServiceState;

  constructor() {
    this.state = this.metadata.store;
    const legacy = this.state.contents ?? {};
    try {
      const articles = new Store<Pick<NewsServiceState, "contents">>({
        name: "news-contents",
        defaults: { contents: {} },
      });
      const contents = articles.get("contents") ?? {};
      // Either file may be newer after a partial migration or a fallback write.
      for (const [id, entry] of Object.entries(legacy)) {
        if (!contents[id] || entry.lastUpdated > contents[id].lastUpdated)
          contents[id] = entry;
      }
      this.state.contents = contents;
      this.articles = articles;
      if (Object.keys(legacy).length) {
        articles.set("contents", contents);
        this.metadata.set("contents", {});
      }
    } catch {
      logger.warn(
        "[NewsCache] 게시글 본문 분리를 다음 실행 시 다시 시도합니다.",
      );
    }
  }

  get<K extends keyof NewsServiceState>(key: K): NewsServiceState[K] {
    return this.state[key];
  }

  set<K extends MetadataKey>(
    key: K,
    value: Exclude<NewsServiceState[K], undefined>,
  ) {
    this.metadata.set(key, value);
    this.state[key] = value;
  }

  saveContents(contents: NewsServiceState["contents"]) {
    if (this.articles) {
      try {
        this.articles.set("contents", contents);
      } catch {
        // Keep a single writer for the rest of this session.
        this.articles = undefined;
      }
    }
    if (!this.articles) this.metadata.set("contents", contents);
    this.state.contents = contents;
  }
}
