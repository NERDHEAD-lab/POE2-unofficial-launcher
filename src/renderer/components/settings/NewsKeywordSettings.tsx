import { useEffect, useId, useRef, useState } from "react";

import { CheckInput } from "./items/SettingCheck";
import { NumberInput } from "./items/SettingNumber";
import { RadioOption } from "./items/SettingRadio";
import { SwitchInput } from "./items/SettingSwitch";
import KeywordPreview from "./KeywordPreview";
import { useScrollToSetting } from "./useScrollToSetting";
import {
  NEWS_KEYWORD_CONFIG_KEY,
  cleanNewsKeyword,
  newsKeywordKey,
  normalizeNewsKeywordPreferences,
} from "../../../shared/news-keywords";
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

export function NewsKeywordSettings({
  onShowToast,
  isHighlighted = false,
}: {
  onShowToast: SettingChangeContext["showToast"];
  isHighlighted?: boolean;
}) {
  const inputId = useId();
  const modeId = useId();
  const periodId = useId();
  const notificationsHelpId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const saving = useRef(false);
  const queuedDays = useRef<number | undefined>(undefined);
  const draftRevision = useRef(0);
  const [loaded, setLoaded] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [preferences, setPreferences] = useState(() =>
    normalizeNewsKeywordPreferences(undefined),
  );
  const [draft, setDraft] = useState("");
  const [daysDraft, setDaysDraft] = useState<string>();
  const [invalidDays, setInvalidDays] = useState(false);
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
    const persist = async () => {
      let previous = preferences;
      let current = next;
      try {
        // A second digit can arrive before the first write has completed.
        while (true) {
          setPreferences(current);
          await window.electronAPI.setConfig(NEWS_KEYWORD_CONFIG_KEY, current);
          if (current === next) onSaved?.();
          const days = queuedDays.current;
          queuedDays.current = undefined;
          if (days === undefined || days === current.pinDays) break;
          previous = current;
          current = { ...current, pinDays: days };
        }
      } catch {
        queuedDays.current = undefined;
        setDaysDraft(undefined);
        setPreferences((latest) => (latest === current ? previous : latest));
        if (current === next) onFailed?.();
        onShowToast("키워드 설정을 저장하지 못했습니다.", "error");
      } finally {
        saving.current = false;
        setIsSaving(false);
      }
    };
    void persist();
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
      <div className="news-keyword-pin">
        <label className="checkbox-wrapper setting-label">
          <CheckInput
            checked={preferences.pinEnabled}
            disabled={!loaded || isSaving}
            aria-controls={preferences.pinEnabled ? periodId : undefined}
            onChange={({ currentTarget }) =>
              save({ ...preferences, pinEnabled: currentTarget.checked })
            }
          />
          관심 키워드 글 상단 고정
        </label>
        {preferences.pinEnabled && (
          <div className="news-keyword-period" id={periodId}>
            <div className="news-keyword-days">
              <label htmlFor={periodId + "-input"}>고정 기간</label>
              <NumberInput
                id={periodId + "-input"}
                min={0}
                step={1}
                required
                inputMode="numeric"
                value={daysDraft ?? preferences.pinDays}
                aria-describedby={periodId + "-help"}
                aria-invalid={invalidDays}
                onChange={({ currentTarget }) => {
                  const days = currentTarget.valueAsNumber;
                  const valid =
                    currentTarget.validity.valid && Number.isSafeInteger(days);
                  setDaysDraft(currentTarget.value);
                  setInvalidDays(
                    !valid &&
                      (currentTarget.value !== "" ||
                        currentTarget.validity.badInput),
                  );
                  if (!valid) return;
                  if (saving.current) queuedDays.current = days;
                  else if (days !== preferences.pinDays)
                    save({ ...preferences, pinDays: days });
                }}
                onBlur={() => {
                  setDaysDraft(undefined);
                  setInvalidDays(false);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") event.currentTarget.blur();
                }}
              />
              <span>일</span>
            </div>
            <p
              id={periodId + "-help"}
              className="setting-description news-keyword-help"
            >
              0일로 설정하면 처음 불러온 글에 한해 기간 제한 없이 고정합니다.
            </p>
            {invalidDays && (
              <p role="alert" className="news-keyword-feedback">
                0 이상의 정수를 입력해 주세요.
              </p>
            )}
          </div>
        )}
      </div>
      <KeywordPreview
        preferences={preferences}
        modeLabel={
          modes.find(({ value }) => value === preferences.highlightMode)?.label
        }
      />
      <div className="news-keyword-os">
        <label className="news-keyword-os-label setting-label">
          Windows 알림 받기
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
          관심 키워드가 제목에 포함된 새 게시글을 Windows 알림으로 알려줍니다.
        </p>
      </div>
    </section>
  );
}
