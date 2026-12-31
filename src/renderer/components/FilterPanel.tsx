import { useEffect, useRef, useState } from "react";

import { getFilterPacks } from "../../shared/filter-packs";
import { useFilterPanelPreferences } from "../hooks/useFilterPanelPreferences";
import {
  PanelSections,
  PanelGroup,
  PanelIcon as Icon,
} from "./AccountPanelList";
import { FilterShareDialog } from "./FilterShareDialog";
import { SwitchInput } from "./settings/items/SettingSwitch";
import { SinDance } from "./SinDance";

import type { FilterPanelState, ItemFilter } from "../../shared/item-filters";

import "./FilterPanel.css";

const names = new Intl.Collator("ko", { numeric: true, sensitivity: "base" });

function compare(byName: boolean) {
  return (
    a: Pick<ItemFilter, "name" | "followers">,
    b: Pick<ItemFilter, "name" | "followers">,
  ) => (!byName && b.followers - a.followers) || names.compare(a.name, b.name);
}

export function FilterPanel() {
  const [state, setState] = useState<FilterPanelState>();
  useEffect(() => window.filterView.onState(setState), []);
  if (!state) return null;
  return <FilterContents key={state.game} state={state} />;
}

function FilterContents({ state }: { state: FilterPanelState }) {
  const [query, setQuery] = useState("");
  const { filters, update, group } = useFilterPanelPreferences(state.game);
  const { groupByAuthor, subscriptions } = filters;
  const mineByName = subscriptions.sort === "name";
  const list = useRef<HTMLDivElement>(null);
  const [confirm, setConfirm] = useState<string>();
  const [sharing, setSharing] = useState<"export" | "import">();
  const ids = state.subscriptionIds;
  const canExport = !!ids && ids.POE1.length + ids.POE2.length > 0;
  const { items, refreshing, changing, error, game } = state;
  const needle = query.trim().toLowerCase();
  const matches = (row: ItemFilter) =>
    !needle ||
    row.name.toLowerCase().includes(needle) ||
    row.author.toLowerCase().includes(needle);
  const visible = (items ?? []).filter(matches);
  const packs = getFilterPacks(
    game,
    items ?? [],
    filters.packs.sort === "name",
    state.packDefinitions,
  );
  const matchingPacks = packs.filter(
    (pack) =>
      pack.name.toLowerCase().includes(needle) || pack.members.some(matches),
  );
  const mine = visible
    .filter((row) => row.subscribed)
    .sort(compare(mineByName));
  const groups = groupByAuthor
    ? Array.from(
        Map.groupBy(mine, (row) => row.author),
        ([name, rows]) => ({
          name,
          rows,
          followers: rows.reduce((sum, row) => sum + row.followers, 0),
        }),
      ).sort(compare(mineByName))
    : undefined;
  visible.sort(compare(filters.list.sort === "name"));
  const close = (
    <button
      className="fp-icon"
      aria-label="계정 패널 닫기"
      onClick={window.filterView.close}
    >
      <Icon name="close" />
    </button>
  );

  function renderRow(row: ItemFilter, section: string) {
    const { id, name, author, followers, subscribed } = row;
    const rowKey = section + ":" + id;
    const confirming = subscribed && confirm === rowKey;
    const change = () => {
      setConfirm(undefined);
      window.filterView.setSubscription(game, id, !subscribed);
    };
    return (
      <li key={rowKey}>
        <div className="fp-details">
          <strong title={name}>{name}</strong>
          <small title={author}>
            {section === "mine" && groupByAuthor ? null : author + " · "}
            구독자 {followers.toLocaleString("ko-KR")}명
          </small>
        </div>
        {confirming ? (
          <div className="fp-actions">
            <button onClick={() => setConfirm(undefined)}>취소</button>
            <button
              className="fp-remove"
              aria-label={name + " 구독 해지 확인"}
              disabled={refreshing}
              onClick={change}
            >
              해지
            </button>
          </div>
        ) : (
          <button
            className={subscribed ? "" : "fp-add"}
            disabled={refreshing}
            aria-label={name + (subscribed ? " 구독 해지" : " 구독")}
            onClick={() => (subscribed ? setConfirm(rowKey) : change())}
          >
            {changing === id ? (
              "처리 중…"
            ) : subscribed ? (
              "구독 해지"
            ) : (
              <>
                <Icon name="add" />
                구독
              </>
            )}
          </button>
        )}
      </li>
    );
  }
  function renderPack(pack: (typeof packs)[number]) {
    const { id, name, members, followers, subscribed } = pack;
    const full = subscribed === members.length;
    const label = full ? "구독 해제" : subscribed ? "업데이트" : "전체 구독";
    const progress =
      state.packProgress?.id === id ? state.packProgress : undefined;
    const key = "pack:" + id;
    const confirmKey = "bulk:" + id + ":" + pack.snapshot;
    const change = () => {
      setConfirm(undefined);
      window.filterView.setPackSubscription(game, id, !full, pack.snapshot);
    };
    return (
      <PanelGroup
        key={id}
        title={name}
        {...group("openPacks", id)}
        items={members}
        renderItem={(row) => renderRow(row, key)}
        summary={
          <>
            구독 {subscribed}/{members.length} · 총{" "}
            {followers.toLocaleString("ko-KR")}건
          </>
        }
        actions={
          full && confirm === confirmKey ? (
            <>
              <button onClick={() => setConfirm(undefined)}>취소</button>
              <button
                className="fp-remove"
                aria-label={name + " 전체 해제 확인"}
                disabled={refreshing}
                onClick={change}
              >
                {members.length}개 해제
              </button>
            </>
          ) : (
            <button
              className={full ? "" : "fp-add"}
              aria-label={name + " " + label}
              title={
                subscribed && !full
                  ? "구독하지 않은 필터만 추가합니다"
                  : undefined
              }
              disabled={refreshing}
              onClick={() => (full ? setConfirm(confirmKey) : change())}
            >
              {progress
                ? progress.current + " / " + progress.total + " 처리 중"
                : label}
            </button>
          )
        }
      />
    );
  }

  return (
    <section
      className="filter-panel"
      aria-label="계정 패널"
      onKeyDown={(event) => {
        if (sharing) return;
        if (event.key === "Escape" && !event.nativeEvent.isComposing) {
          if (confirm) setConfirm(undefined);
          else if (!query) window.filterView.close();
        }
      }}
    >
      <header>
        <Icon name="right_panel_open" />
        계정 패널
        <span className="fp-game">
          <Icon name="sports_esports" />
          {game === "POE2" ? "PoE 2" : "PoE"}
        </span>
        {close}
      </header>
      <div className="fp-tabs">
        <h1>
          <Icon name="filter_alt" />
          아이템 필터
        </h1>
        <button
          className="fp-icon"
          title={canExport ? "구독 내보내기" : "내보낼 구독이 없습니다"}
          aria-label="구독 내보내기"
          disabled={!canExport || !!changing}
          onClick={() => {
            setConfirm(undefined);
            setSharing("export");
          }}
        >
          <Icon name="upload" />
        </button>
        <button
          className="fp-icon"
          title="구독 가져오기"
          aria-label="구독 가져오기"
          disabled={!ids || refreshing}
          onClick={() => {
            setConfirm(undefined);
            setSharing("import");
          }}
        >
          <Icon name="download" />
        </button>
        <button
          className={"fp-icon" + (items && refreshing ? " fp-spin" : "")}
          disabled={refreshing}
          onClick={window.filterView.refresh}
          aria-label="필터 새로고침"
          title="새로고침"
        >
          <Icon name="refresh" />
        </button>
      </div>
      {sharing && ids && (
        <FilterShareDialog
          mode={sharing}
          ids={ids}
          state={state}
          onClose={() => setSharing(undefined)}
        />
      )}
      <label className="fp-search">
        <Icon name="search" />
        <input
          type="search"
          aria-label="필터 이름 또는 작성자 검색"
          placeholder="필터 이름 또는 작성자 검색"
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            list.current?.scrollTo(0, 0);
            setConfirm(undefined);
          }}
        />
      </label>
      {error && (
        <div className="fp-error" role="alert">
          {error === "read"
            ? "필터 목록을 갱신하지 못했습니다."
            : "구독 변경을 확인하지 못했습니다."}
          <button onClick={window.filterView.refresh}>다시 확인</button>
        </div>
      )}
      {!items && !error && (
        <div className="fp-loading" role="status">
          <SinDance />
          <span>
            로딩 중
            <span className="fp-dots" aria-hidden="true">
              ...
            </span>
          </span>
        </div>
      )}
      {items && (
        <div
          className="fp-list"
          ref={list}
          aria-busy={refreshing}
          onClickCapture={(e) => {
            if ((e.target as Element).closest("h2, .fp-group-toggle"))
              setConfirm(undefined);
          }}
        >
          <PanelSections
            sections={[
              {
                title: "구독 중",
                count: mine.length,
                view: subscriptions,
                onChange: (subscriptions) => update({ subscriptions }),
                controls: (
                  <label className="fp-grouping">
                    작성자로 그룹화
                    <span className="toggle-switch-wrapper">
                      <SwitchInput
                        role="switch"
                        checked={groupByAuthor}
                        onChange={(event) => {
                          update({ groupByAuthor: event.target.checked });
                          list.current?.scrollTo(0, 0);
                        }}
                      />
                    </span>
                  </label>
                ),
                content: !mine.length ? (
                  <p>
                    {needle
                      ? "검색 결과가 없습니다."
                      : "구독 중인 필터가 없습니다."}
                  </p>
                ) : groups ? (
                  groups.map(({ name, rows }) => (
                    <PanelGroup
                      key={name}
                      title={name}
                      {...group("collapsedAuthors", name)}
                      count={rows.length}
                      items={rows}
                      renderItem={(row) => renderRow(row, "mine")}
                    />
                  ))
                ) : (
                  <ul aria-label="구독 중">
                    {mine.map((row) => renderRow(row, "mine"))}
                  </ul>
                ),
              },
              packs.length > 0 && {
                title: "추천 필터 팩",
                count: matchingPacks.length,
                view: filters.packs,
                onChange: (packs) => update({ packs }),
                content: matchingPacks.length ? (
                  matchingPacks.map(renderPack)
                ) : (
                  <p>검색 결과가 없습니다.</p>
                ),
              },
              {
                title: "필터 목록",
                count: visible.length,
                view: filters.list,
                onChange: (list) => update({ list }),
                content: visible.length ? (
                  <ul aria-label="필터 목록">
                    {visible.map((row) => renderRow(row, "all"))}
                  </ul>
                ) : (
                  <p>
                    {needle
                      ? "검색 결과가 없습니다."
                      : "표시할 필터가 없습니다."}
                  </p>
                ),
              },
            ]}
          />
        </div>
      )}
    </section>
  );
}
