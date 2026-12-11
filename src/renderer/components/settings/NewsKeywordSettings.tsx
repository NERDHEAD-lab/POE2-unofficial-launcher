import { useEffect, useId, useRef, useState } from "react";

import { RadioOption } from "./items/SettingRadio";
import { SwitchInput } from "./items/SettingSwitch";
import { useScrollToSetting } from "./useScrollToSetting";
import {
  NEWS_KEYWORD_CONFIG_KEY,
  cleanNewsKeyword,
  matchNewsKeywords,
  newsKeywordKey,
  normalizeNewsKeywordPreferences,
} from "../../../shared/news-keywords";
import NewsItem from "../news/NewsItem";
import "./NewsKeywordSettings.css";

import type {
  NewsHighlightMode,
  NewsKeywordPreferences,
} from "../../../shared/news-keywords";
import type { SettingChangeContext } from "../../settings/types";

const modes: {
  value: NewsHighlightMode;
  label: string;
  starCaption?: string;
}[] = [
  { value: "star", label: "별 표시", starCaption: "표시" },
  { value: "border", label: "테두리 강조" },
  {
    value: "both",
    label: "별 표시 + 테두리 강조",
    starCaption: "표시 + 테두리 강조",
  },
];

const previewTitle = "트위치 드롭스 이벤트 안내";
const previewSource = {
  game: "POE2",
  service: "Kakao Games",
  category: "events",
} as const;
const previewSamples = [
  { title: previewTitle, board: "이벤트" },
  { title: "0.4.0 핫픽스 안내", board: "패치노트" },
  { title: "보관함 할인 이벤트 안내", board: "이벤트" },
];

export function NewsKeywordSettings({
  onShowToast,
  isHighlighted = false,
}: {
  onShowToast: SettingChangeContext["showToast"];
  isHighlighted?: boolean;
}) {
  const inputId = useId();
  const modeId = useId();
  const notificationsHelpId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const saving = useRef(false);
  const draftRevision = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [preferences, setPreferences] = useState(() =>
    normalizeNewsKeywordPreferences(undefined),
  );
  const [draft, setDraft] = useState("");
  const [feedback, setFeedback] = useState("");
  const [retryKeyword, setRetryKeyword] = useState<string>();

  useScrollToSetting(inputRef, isHighlighted);
  useEffect(() => {
    const input = inputRef.current;
    if (
      isHighlighted &&
      loaded &&
      !input?.closest(".settings-modal")?.contains(document.activeElement)
    ) {
      input?.focus({ preventScroll: true });
    }
  }, [isHighlighted, loaded]);

  useEffect(() => {
    const api = window.electronAPI;
    if (!api) return;
    let disposed = false;
    let receivedUpdate = false;
    const update = (value: unknown) => {
      setPreferences(normalizeNewsKeywordPreferences(value));
      setLoaded(true);
    };
    const unsubscribe = api.onConfigChange((key, value) => {
      if (disposed || key !== NEWS_KEYWORD_CONFIG_KEY) return;
      receivedUpdate = true;
      update(value);
    });
    void api.getConfig(NEWS_KEYWORD_CONFIG_KEY).then(
      (value) => {
        if (!disposed && !receivedUpdate) update(value);
      },
      () => {
        if (!disposed)
          onShowToast("키워드 설정을 불러오지 못했습니다.", "error");
      },
    );
    return () => {
      disposed = true;
      unsubscribe();
    };
  }, [onShowToast]);

  function save(
    next: NewsKeywordPreferences,
    onSaved?: () => void,
    onFailed?: () => void,
  ): boolean {
    if (!loaded || saving.current) return false;
    saving.current = true;
    setIsSaving(true);
    setPreferences(next);
    void window.electronAPI
      .setConfig(NEWS_KEYWORD_CONFIG_KEY, next)
      .then(onSaved)
      .catch(() => {
        setPreferences((current) => (current === next ? preferences : current));
        onFailed?.();
        onShowToast("키워드 설정을 저장하지 못했습니다.", "error");
      })
      .finally(() => {
        saving.current = false;
        setIsSaving(false);
      });
    return true;
  }

  function addKeyword(raw = draft) {
    if (composing.current || saving.current) return;
    const keyword = cleanNewsKeyword(raw);
    const key = newsKeywordKey(keyword);
    if (!key) {
      setFeedback("키워드를 입력해 주세요.");
      return;
    }
    if (preferences.keywords.some((value) => newsKeywordKey(value) === key)) {
      setFeedback("이미 등록한 키워드입니다.");
      return;
    }
    const revision = draftRevision.current;
    const submittedDraft = draft === raw;
    if (
      !save(
        { ...preferences, keywords: [...preferences.keywords, keyword] },
        () => {
          if (submittedDraft && draftRevision.current === revision)
            setDraft("");
          setRetryKeyword((failed) =>
            failed === keyword ? undefined : failed,
          );
        },
        () => setRetryKeyword(keyword),
      )
    )
      return;
    setFeedback("");
    inputRef.current?.focus();
  }

  const sampleKey = preferences.keywords[0];
  const sample = sampleKey
    ? (previewSamples.find(
        ({ title }) => matchNewsKeywords(title, [sampleKey]).length,
      ) ?? { title: sampleKey + " 관련 새 소식", board: "공지사항" })
    : null;

  return (
    <section
      className={`news-keyword-settings setting-item${isHighlighted ? " highlighted" : ""}`}
      aria-labelledby={inputId + "-title"}
    >
      <label
        id={inputId + "-title"}
        htmlFor={inputId}
        className="setting-label"
      >
        관심 키워드
      </label>
      <p className="setting-description news-keyword-help">
        등록한 키워드가 제목에 포함되면 해당 글을 목록에서 강조합니다.
      </p>
      <form
        className="news-keyword-form"
        onSubmit={(event) => {
          event.preventDefault();
          addKeyword();
        }}
      >
        <input
          id={inputId}
          className="setting-input"
          ref={inputRef}
          value={draft}
          disabled={!loaded}
          placeholder="예: 드롭스, 보관함"
          onChange={(event) => {
            draftRevision.current++;
            setDraft(event.currentTarget.value);
            setFeedback("");
          }}
          onCompositionStart={() => {
            composing.current = true;
          }}
          onCompositionEnd={() => {
            composing.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            if (!event.nativeEvent.isComposing && event.keyCode !== 229)
              addKeyword();
          }}
        />
        <button
          className="setting-btn primary"
          type="submit"
          disabled={!loaded || isSaving}
        >
          {isSaving ? "저장 중…" : "추가"}
        </button>
      </form>
      {feedback && (
        <p className="news-keyword-feedback" role="status">
          {feedback}
        </p>
      )}
      {retryKeyword && (
        <div className="news-keyword-form">
          <p className="news-keyword-feedback" role="status">
            저장하지 못한 키워드 · {retryKeyword}
          </p>
          <button
            type="button"
            className="setting-btn default"
            disabled={isSaving}
            onClick={() => addKeyword(retryKeyword)}
          >
            다시 시도
          </button>
        </div>
      )}
      {preferences.keywords.length > 0 && (
        <ul className="news-keyword-tags" aria-label="등록된 키워드">
          {preferences.keywords.map((keyword) => (
            <li key={newsKeywordKey(keyword)}>
              <span>{keyword}</span>
              <button
                type="button"
                disabled={isSaving}
                aria-label={keyword + " 삭제"}
                onClick={() => {
                  save({
                    ...preferences,
                    keywords: preferences.keywords.filter(
                      (value) => value !== keyword,
                    ),
                  });
                  setFeedback("");
                }}
              >
                ×
              </button>
            </li>
          ))}
        </ul>
      )}
      <fieldset className="news-keyword-modes" disabled={!loaded || isSaving}>
        <legend className="setting-label">강조 방식</legend>
        <div className="news-keyword-mode-options">
          {modes.map(({ value, label, starCaption }) => (
            <RadioOption
              key={value}
              name={modeId}
              value={value}
              aria-label={label}
              checked={preferences.highlightMode === value}
              onChange={() => save({ ...preferences, highlightMode: value })}
            >
              {starCaption ? `★ ${starCaption}` : label}
            </RadioOption>
          ))}
        </div>
      </fieldset>
      <figure
        className="news-keyword-preview"
        aria-label={[
          "미리보기",
          previewTitle,
          modes.find(({ value }) => value === preferences.highlightMode)?.label,
        ].join(" · ")}
      >
        <figcaption>미리보기</figcaption>
        <div inert>
          <NewsItem
            item={{
              id: "keyword-preview",
              title: previewTitle,
              date: "12. 11.",
              link: "",
              type: "events",
            }}
            source={previewSource}
            openMode="modal"
            highlight={{ mode: preferences.highlightMode, matches: ["드롭스"] }}
            onRead={() => {}}
            onShowModal={() => {}}
          />
        </div>
      </figure>
      <div className="news-keyword-os">
        <label className="news-keyword-os-label setting-label">
          새 글을 Windows 알림으로 받기
          <span className="toggle-switch-wrapper">
            <SwitchInput
              role="switch"
              checked={preferences.notify}
              disabled={!loaded || isSaving}
              aria-describedby={notificationsHelpId}
              onChange={() =>
                save({ ...preferences, notify: !preferences.notify })
              }
            />
          </span>
        </label>
        <p
          className="setting-description news-keyword-help"
          id={notificationsHelpId}
        >
          키워드를 등록하면 런처를 트레이에 둔 상태에서도 선택한 게임·서비스의
          공지, 패치노트, 이벤트를 30분마다 확인합니다.
        </p>
        {preferences.notify &&
          (sample ? (
            <figure className="news-keyword-toast-preview">
              <figcaption>Windows 알림 예시</figcaption>
              <div>
                <span>PoE 2 · 카카오게임즈 · {sample.board}</span>
                <strong>{sample.title}</strong>
                <span>일치한 키워드 · {sampleKey}</span>
              </div>
            </figure>
          ) : (
            <p className="news-keyword-feedback" role="status">
              키워드를 추가하면 새 게시글 확인을 시작합니다.
            </p>
          ))}
      </div>
    </section>
  );
}
