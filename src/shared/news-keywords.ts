export const NEWS_KEYWORD_CONFIG_KEY = "newsKeywordPreferences";

export type NewsHighlightMode = "star" | "border" | "both";

export interface NewsKeywordPreferences {
  keywords: string[];
  highlightMode: NewsHighlightMode;
  pinEnabled: boolean;
  pinDays: number;
  notify: boolean;
}

export function cleanNewsKeyword(value: string): string {
  return value.replace(/[\p{White_Space}\uFEFF]+/gu, " ").trim();
}

export function newsKeywordKey(value: string): string {
  return cleanNewsKeyword(value.normalize("NFKC")).toLowerCase();
}

export function normalizeNewsKeywordPreferences(
  value: unknown,
): NewsKeywordPreferences {
  const input =
    value && typeof value === "object"
      ? (value as Partial<NewsKeywordPreferences>)
      : {};
  const keywords = new Map<string, string>();
  if (Array.isArray(input.keywords)) {
    for (const raw of input.keywords) {
      if (typeof raw !== "string") continue;
      const key = newsKeywordKey(raw);
      if (key && !keywords.has(key)) keywords.set(key, cleanNewsKeyword(raw));
    }
  }
  return {
    keywords: [...keywords.values()],
    highlightMode:
      input.highlightMode === "star" || input.highlightMode === "border"
        ? input.highlightMode
        : "both",
    pinEnabled: input.pinEnabled === true,
    pinDays:
      typeof input.pinDays === "number" &&
      Number.isSafeInteger(input.pinDays) &&
      input.pinDays >= 0
        ? input.pinDays
        : 7,
    notify: input.notify === true,
  };
}

export function matchNewsKeywords(
  title: string,
  keywords: readonly string[],
): string[] {
  const normalizedTitle = newsKeywordKey(title);
  return keywords.filter((keyword) => {
    const key = newsKeywordKey(keyword);
    return key.length > 0 && normalizedTitle.includes(key);
  });
}
