import type { NewsItem } from "../../../shared/types";

export function CommunityUpdatesLoading({ item }: { item: NewsItem }) {
  if (!item.id.startsWith("community:")) return null;

  return (
    <div className="community-updates-loading" role="status">
      추가 안내 확인 중…
    </div>
  );
}
