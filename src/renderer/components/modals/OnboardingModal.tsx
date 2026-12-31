import React, { useState, useEffect } from "react";

import "./OnboardingModal.css";
import "../ui/ToolDialog.css";
import { DEFAULT_CONFIG } from "../../../shared/config";
import { KAKAO_GAMES_STARTER_DOWNLOAD_URL } from "../../../shared/urls";
import imgUacTooltip from "../../assets/settings/uac-tooltip.png";
import { BoardTooltip } from "../news/BoardTooltip";
import { useCoveredDialogFocus } from "../ui/useCoveredDialogFocus";
import {
  finishStep,
  hasNewGuidesSinceLegacy,
  onboardingSteps,
  readOption,
  saveOption,
  type GuideChoice,
  type OnboardingFlow,
  type OnboardingValues,
  type OptionKey,
} from "./onboarding-steps";
import {
  ChannelChoices,
  GameChoices,
  LauncherActionChoices,
  RewardCheckChoices,
} from "./OnboardingChoices";

import type { ActiveGame, ServiceChannel } from "../../../shared/types";

interface Props {
  flow?: OnboardingFlow;
  initialChannel?: ServiceChannel;
  replay?: boolean;
  pathDialogOpen?: boolean;
  onOpenGamePath?: (channel: ServiceChannel, game: ActiveGame) => void;
  onOpenGameSettings?: () => void;
  onFinish: (choice: GuideChoice) => void | Promise<void>;
}

export const OnboardingModal: React.FC<Props> = ({
  flow = onboardingSteps,
  initialChannel = DEFAULT_CONFIG.serviceChannel,
  replay,
  pathDialogOpen = false,
  onOpenGamePath,
  onFinish,
  onOpenGameSettings,
}) => {
  const [index, setIndex] = useState(0);
  const [channel, setChannel] = useState(initialChannel);
  const choosing = flow === "choose";
  const hasNewGuides = choosing && hasNewGuidesSinceLegacy();
  const fullGuide = !choosing && flow.length === onboardingSteps.length;
  const steps = choosing
    ? []
    : flow.filter(
        ({ id }) =>
          id !== "finish" && (id !== "starter" || channel === "Kakao Games"),
      );
  // A short flow still ends with confirmation, without counting it as a new guide.
  const step = steps[index] ?? finishStep;
  const lastStep = !choosing && step.id === "finish";
  const stepCount = steps.length + (fullGuide ? 1 : 0);
  const { ref: dialog, onFocusCapture } = useCoveredDialogFocus(
    true,
    pathDialogOpen,
    'input[name="serviceChannel"]:enabled:checked',
  );
  const nextButton = React.useRef<HTMLButtonElement>(null);
  const restoreChoice = React.useRef<HTMLElement | null>(null);
  const [values, setValues] = useState<OnboardingValues>({});
  const [beforeEdits, setBeforeEdits] = useState<OnboardingValues>({});
  const [saving, setSaving] = useState(false);
  const [applyingKey, setApplyingKey] = useState<OptionKey | null>(null);
  const [failed, setFailed] = useState(false);
  const [progressFailed, setProgressFailed] = useState(false);

  const options = React.useMemo(
    () =>
      step?.settings?.filter(
        ({ key }) =>
          key !== "twitchRewardCheckMode" || values.twitchRewardCheckEnabled,
      ) ?? [],
    [step, values.twitchRewardCheckEnabled],
  );

  useEffect(() => {
    const unread = options.filter(({ key }) => values[key] === undefined);
    if (!unread?.length) return;
    let disposed = false;
    void Promise.all(
      unread.map(
        async ({ key }) =>
          [key, await readOption(key).catch(() => null)] as const,
      ),
    ).then((entries) => {
      if (!disposed)
        setValues((prev) => ({ ...prev, ...Object.fromEntries(entries) }));
    });
    return () => {
      disposed = true;
    };
  }, [options, values]);

  const hasEdits = options.some(({ key }) => beforeEdits[key] !== undefined);
  const loading = options.some(({ key }) => values[key] === undefined);
  const missing = options.filter(({ key }) => values[key] === null);
  const unreadable = missing.length > 0;
  const pending = (step?.recommended ?? []).filter(
    (key) => values[key] !== (key === "closeAction" ? "minimize" : true),
  );

  // Disabling the focused button would otherwise send keyboard input behind the modal.
  React.useLayoutEffect(() => {
    if (pathDialogOpen) return;
    if (saving || loading) {
      dialog.current?.focus({ preventScroll: true });
    } else if (
      document.activeElement === dialog.current ||
      document.activeElement === document.body
    ) {
      const choice = restoreChoice.current?.querySelector<HTMLInputElement>(
        'input:enabled:checked, input[type="checkbox"]:enabled',
      );
      restoreChoice.current = null;
      (choice ?? nextButton.current)?.focus({ preventScroll: true });
    }
  }, [dialog, index, loading, saving, pathDialogOpen]);

  const finish = async (
    choice: GuideChoice = "complete",
    afterFinish?: () => void,
  ) => {
    setProgressFailed(false);
    setSaving(true);
    try {
      await onFinish(choice);
      afterFinish?.();
    } catch {
      setProgressFailed(true);
    } finally {
      setSaving(false);
    }
  };

  const move = (direction: 1 | -1) => {
    if (direction === 1 && lastStep) return finish();
    setFailed(false);
    setProgressFailed(false);
    setIndex(index + direction);
  };

  const save = async (task: () => Promise<void>) => {
    restoreChoice.current =
      document.activeElement?.closest<HTMLElement>(
        ".checkbox-wrapper, fieldset",
      ) ?? null;
    setSaving(true);
    setFailed(false);
    try {
      await task();
    } catch {
      setFailed(true);
    } finally {
      setApplyingKey(null);
      setSaving(false);
    }
  };

  const apply = (
    keys: OptionKey[],
    action: "recommend" | "toggle" | "reload",
  ) =>
    save(async () => {
      for (const key of keys) {
        setApplyingKey(key);
        const saved =
          action === "reload"
            ? await readOption(key)
            : await saveOption(key, values, action === "recommend");
        const original = beforeEdits[key] ?? values[key];
        setBeforeEdits((prev) => ({
          ...prev,
          [key]:
            action === "toggle" && saved !== original ? original : undefined,
        }));
        setValues((prev) => ({ ...prev, [key]: saved }));
      }
      if (action === "recommend") {
        // The user also accepted options that already matched the recommendation.
        setBeforeEdits((prev) => {
          const next = { ...prev };
          for (const { key } of options) delete next[key];
          return next;
        });
        await move(1);
      }
    });

  const handleNext = () => {
    if (unreadable)
      return apply(
        missing.map(({ key }) => key),
        "reload",
      );
    if (pending.length) return apply(pending, "recommend");
    move(1);
  };

  const checking =
    loading || (applyingKey !== null && values[applyingKey] === null);
  const progressLabel = checking
    ? "확인 중..."
    : saving
      ? "적용 중..."
      : undefined;

  const actionLabel = () => {
    if (progressLabel) return progressLabel;
    if (unreadable) return "다시 확인";
    if (pending.length) return "권장 설정으로 계속";
    if (lastStep) return "완료";
    return "다음 단계";
  };

  const handleKey = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === "Escape") {
      event.preventDefault();
      event.stopPropagation();
      if (replay && !saving) void finish();
    } else if (event.key === "Enter" && event.repeat) {
      event.preventDefault();
    } else if (event.key === "Tab") {
      const buttons = event.currentTarget.querySelectorAll<HTMLElement>(
        'button:enabled, input:enabled:checked, input[type="checkbox"]:enabled',
      );
      const first = buttons[0];
      const last = buttons[buttons.length - 1];
      if (
        event.target === event.currentTarget ||
        event.target === (event.shiftKey ? first : last)
      ) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }
  };

  return (
    <div
      ref={dialog}
      className="onboarding-modal-overlay"
      role="dialog"
      inert={pathDialogOpen}
      aria-hidden={pathDialogOpen || undefined}
      aria-modal={pathDialogOpen ? undefined : true}
      onFocusCapture={onFocusCapture}
      aria-labelledby="onboarding-title"
      tabIndex={-1}
      onKeyDown={handleKey}
    >
      <div className="onboarding-modal-content">
        <div className="onboarding-header">
          <div className="icon" aria-hidden="true">
            <span className="material-symbols-outlined">
              {choosing ? "menu_book" : step.icon}
            </span>
            {choosing && <span className="onboarding-new-badge">N</span>}
          </div>
          <div className="header-text">
            {!choosing && (!lastStep || fullGuide) && (
              <div className="step-indicator">
                단계 {index + 1} / {stepCount}
              </div>
            )}
            <h2 id="onboarding-title">
              {choosing ? "온보딩 가이드가 새로워졌습니다" : step.title}
            </h2>
          </div>
          {!choosing && !lastStep && (
            <BoardTooltip
              className="onboarding-skip-all"
              trigger={(id) => (
                <button
                  type="button"
                  className="tool-dialog-close"
                  aria-label="모든 가이드 건너뛰기"
                  aria-describedby={id}
                  disabled={saving}
                  onClick={() => finish()}
                >
                  <span
                    className="material-symbols-outlined"
                    aria-hidden="true"
                  >
                    skip_next
                  </span>
                </button>
              )}
            >
              건너뛰기
            </BoardTooltip>
          )}
        </div>

        {choosing ? (
          <div className="onboarding-body onboarding-choice">
            <p>
              {hasNewGuides && "새 가이드가 추가되어 "}
              <strong>처음부터</strong> 다시 보시길 권장합니다.
            </p>
            <p>설정의 고급 기능에서 언제든 다시 볼 수 있습니다.</p>
          </div>
        ) : (
          <div className="onboarding-body" key={step.id}>
            {step.id === "intro" && (
              <div className="step-content">
                <section className="notice-section">
                  <h3>📊 서비스 수집 및 안내</h3>
                  <p>
                    앱의 서비스 개선 및 통계 분석을 위해 MAU 등의 익명 데이터가
                    수집될 수 있습니다. 또한, 안정적인 서비스 유지를 위해 추후
                    앱 우측 영역에 소정의 광고가 포함될 수 있음을 안내드립니다.
                  </p>
                </section>

                <section className="notice-section">
                  <h3>🔏 디지털 서명 관련 안내</h3>
                  <p>
                    현재 프로그램의 <strong>디지털 서명(코드 서명)</strong>{" "}
                    인증서가 발급되지 않은 상태입니다. 이로 인해 다음과 같은
                    현상이 발생할 수 있습니다:
                  </p>
                  <ul className="sub-text" style={{ paddingLeft: "20px" }}>
                    <li>
                      <strong>자동 업데이트 제한</strong>: 윈도우 보안 정책에
                      의해 디펜더 알림이 발생하며, 백그라운드 자동 업데이트가
                      불가능할 수 있습니다.
                    </li>
                    <li>
                      <strong>
                        <span className="alert-text">백신 오탐지</span>
                      </strong>
                      : 일부 백신 프로그램의 기계적 패턴 검사(Heuristic)에서
                      디지털 서명이 없는 파일을 의심으로 검출할 수 있으나
                      실질적인 위험은 없습니다.
                    </li>
                  </ul>
                  <p className="sub-text">
                    인증서 발급에는 상당한 유지 비용이 발생하며, 사용자 기반이
                    확보되는 대로 발급을 진행하여 더욱 편리한 환경을 제공할
                    예정입니다.
                  </p>
                </section>

                <section className="notice-section highlight">
                  <h3>⚠️ 기존 사용자 주의사항</h3>
                  <p>
                    기존에 <strong>'POE2 Kakao Patch Butler'</strong>를
                    사용하셨다면, 충돌 방지를 위해 해당 툴의 모든 옵션을
                    비활성화하고 삭제한 뒤 본 런처를 이용해 주시기 바랍니다.
                  </p>
                </section>
              </div>
            )}

            {(step.settings ||
              step.id === "channel" ||
              step.id === "games") && (
              <div className="step-content onboarding-settings">
                {step.id === "drops" && (
                  <div className="notice-section">
                    <p>
                      트위치에서 받은 드롭스는 홈페이지의{" "}
                      <strong>‘보상 보기’</strong>를 눌러야 게임에 반영됩니다.
                      <br />
                      자동 확인을 켜면 런처가 이 단계를 대신합니다.
                    </p>
                  </div>
                )}
                {step.id === "channel" && (
                  <ChannelChoices
                    value={channel}
                    onOpenGamePath={onOpenGamePath}
                    disabled={saving}
                    onChange={(selected) =>
                      save(async () => {
                        await window.electronAPI.setConfig(
                          "serviceChannel",
                          selected,
                        );
                        setChannel(selected);
                      })
                    }
                  />
                )}
                {step.id === "games" && (
                  <GameChoices
                    disabled={saving}
                    onChange={(selected) =>
                      save(() =>
                        window.electronAPI.setConfig("visibleGames", selected),
                      )
                    }
                    onButtonNameChange={(enabled) =>
                      save(() =>
                        window.electronAPI.setConfig(
                          "showGameNameOnButton",
                          enabled,
                        ),
                      )
                    }
                  />
                )}
                {options.map((option) => {
                  if (option.key === "twitchRewardCheckMode") {
                    return (
                      <RewardCheckChoices
                        key={option.key}
                        value={values.twitchRewardCheckMode}
                        disabled={loading || saving}
                        onChange={() => apply([option.key], "toggle")}
                      />
                    );
                  }
                  if (
                    option.key === "closeAction" ||
                    option.key === "quitOnGameStart"
                  ) {
                    return (
                      <LauncherActionChoices
                        key={option.key}
                        name={option.key}
                        values={values}
                        disabled={loading || saving}
                        onChange={() => apply([option.key], "toggle")}
                      />
                    );
                  }
                  const { key, dependsOn, label, icon, description } = option;
                  const enabled = !dependsOn || values[dependsOn] === true;
                  const known = values[key] != null;
                  const active = values[key] === true;
                  const progress =
                    values[key] === undefined || applyingKey === key
                      ? progressLabel
                      : undefined;
                  return (
                    <button
                      type="button"
                      role={known ? "switch" : undefined}
                      key={key}
                      aria-checked={known ? active : undefined}
                      aria-busy={!!progress}
                      aria-description={progress}
                      className={`uac-card${active ? " active" : ""}${dependsOn ? " is-dependent" : ""}${enabled ? "" : " disabled"}`}
                      disabled={
                        !enabled || loading || saving || values[key] === null
                      }
                      onClick={() => apply([key], "toggle")}
                    >
                      <span className="uac-card-info">
                        <span
                          className="material-symbols-outlined"
                          aria-hidden="true"
                        >
                          {icon}
                        </span>
                        <span className="uac-card-text">
                          <span className="uac-card-title">
                            {label}
                            {step.recommended?.includes(key) && (
                              <span className="onboarding-recommended">
                                권장 설정
                              </span>
                            )}
                          </span>
                          <span className="uac-card-desc">{description}</span>
                          {key === "aggressivePatchMode" && active && (
                            <span className="uac-card-desc onboarding-warning">
                              {channel === "Kakao Games"
                                ? "UAC 우회를 끄면 강제 종료 시 관리자 권한을 요청할 수 있습니다."
                                : "강제 종료 시 관리자 권한을 요청할 수 있습니다."}
                            </span>
                          )}
                        </span>
                      </span>
                      <span
                        className="onboarding-switch-control"
                        aria-hidden="true"
                      >
                        {progress && (
                          <span className="onboarding-switch-spinner" />
                        )}
                        {known && (
                          <span
                            className={`uac-toggle ${active ? "is-active" : ""}`}
                          >
                            <span className="toggle-knob" />
                          </span>
                        )}
                        {!known && !progress && <span>—</span>}
                        {progress && (
                          <span className="onboarding-switch-tip">
                            {progress}
                          </span>
                        )}
                      </span>
                    </button>
                  );
                })}
                {!checking && (failed || unreadable) && (
                  <div role="alert" className="notice-section highlight">
                    {unreadable ? (
                      "현재 설정을 확인하지 못했습니다."
                    ) : step.id === "starter" ? (
                      <>
                        스타터 권한 설정을 확인하지 못했습니다.{" "}
                        <button
                          type="button"
                          className="starter-install"
                          onClick={() =>
                            window.open(
                              KAKAO_GAMES_STARTER_DOWNLOAD_URL,
                              "_blank",
                            )
                          }
                        >
                          스타터 설치
                        </button>
                      </>
                    ) : (
                      "설정을 저장하지 못했습니다. 다시 시도해 주세요."
                    )}
                  </div>
                )}
                {step.id === "starter" && (
                  <div className="uac-preview-container">
                    <img
                      src={imgUacTooltip}
                      alt="게임 실행 시 표시되는 관리자 권한 확인 창 예시"
                      className="uac-preview-img"
                    />
                  </div>
                )}
              </div>
            )}

            {lastStep && (
              <div className="step-content final-step">
                <div className="welcome-box">
                  <span className="onboarding-dance" aria-hidden="true" />
                  <h3>런처 기본 설정을 마쳤습니다.</h3>
                  <p>즐거운 모험 되세요, 유배자님!</p>
                </div>

                {onOpenGameSettings && (
                  <div className="automation-guide-box">
                    <span
                      className="material-symbols-outlined"
                      aria-hidden="true"
                    >
                      settings_suggest
                    </span>
                    <p>
                      게임 편의 기능은 <strong>설정 → 게임</strong>에서 확인할
                      수 있습니다.
                    </p>
                    <button
                      type="button"
                      disabled={saving}
                      onClick={() => finish("complete", onOpenGameSettings)}
                    >
                      설정 바로가기
                      <span
                        className="material-symbols-outlined"
                        aria-hidden="true"
                      >
                        shortcut
                      </span>
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
        {progressFailed && (
          <div className="onboarding-save-error" role="alert">
            안내 기록을 저장하지 못했습니다. 다시 시도해 주세요.
          </div>
        )}
        {choosing ? (
          <div className="onboarding-footer onboarding-choices">
            <button
              className="btn-skip"
              disabled={saving}
              onClick={() => finish()}
            >
              건너뛰기
            </button>
            {hasNewGuides && (
              <button
                className="btn-prev"
                disabled={saving}
                onClick={() => finish("new")}
              >
                새로운 가이드만
              </button>
            )}
            <button
              ref={nextButton}
              className="btn-next"
              disabled={saving}
              onClick={() => finish("all")}
            >
              처음부터
            </button>
          </div>
        ) : (
          <div className="onboarding-footer">
            {index > 0 && (
              <button
                className="btn-prev"
                disabled={saving}
                onClick={() => move(-1)}
              >
                이전
              </button>
            )}
            {(pending.length > 0 || unreadable) && (
              <button
                className="btn-skip"
                disabled={saving}
                onClick={() => move(1)}
              >
                {hasEdits ? "현재 설정으로 계속" : "건너뛰기"}
              </button>
            )}
            <button
              ref={nextButton}
              autoFocus={replay}
              className="btn-next"
              disabled={saving || loading}
              onClick={handleNext}
            >
              {actionLabel()}
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
