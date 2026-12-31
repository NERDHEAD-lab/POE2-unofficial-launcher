import { useContext, useEffect, useId, useState } from "react";

import {
  gameVisibility,
  type GameVisibility,
} from "../../../shared/game-visibility";
import { getGameName } from "../../../shared/naming";
import {
  ACTIVE_GAMES,
  SERVICE_CHANNELS,
  type ActiveGame,
  type GameInstallationStatus,
  type ServiceChannel,
} from "../../../shared/types";
import channelSwitchGuide from "../../assets/settings/service-channel-switch.gif";
import { useGameState } from "../../contexts/GameStateContext";
import { GameDisplayContext } from "../../settings/game-display-context";
import { SERVICE_CHANNEL_ASSETS } from "../../utils/service-channel-assets";
import { SingleGameLogo } from "../GameSelector";
import { GameDisplayGuide } from "../settings/GameDisplayGuide";

import type { OnboardingValues } from "./onboarding-steps";

interface ChoiceProps<T> {
  value: T | null | undefined;
  disabled: boolean;
  onChange: (value: T) => void;
}

const installationLabels = {
  loading: "확인 중",
  installed: "설치됨",
  uninstalled: "미설치",
  unknown: "확인 필요",
};

function useInstallationStatus(channel: ServiceChannel, game: ActiveGame) {
  const { getActiveGameState } = useGameState();
  const current = getActiveGameState(game, channel).installPathHealth
    ?.installationStatus;
  const [snapshot, setSnapshot] = useState<GameInstallationStatus>();

  useEffect(() => {
    // Startup checks can finish before the renderer subscribes. A late snapshot
    // must never overwrite a more recent status in the shared game state.
    if (current) return;
    let disposed = false;
    // A cache entry without health is still pending. Keep listening even if
    // the initial check stalls and we have to show a provisional warning.
    const timeout = window.setTimeout(() => setSnapshot("unknown"), 15_000);
    void window.electronAPI
      .getGameStatus(game, channel)
      .then((state) => {
        const status = state.installPathHealth?.installationStatus;
        if (disposed || !status) return;
        window.clearTimeout(timeout);
        setSnapshot(status);
      })
      .catch(() => {
        window.clearTimeout(timeout);
        if (!disposed) setSnapshot("unknown");
      });
    return () => {
      disposed = true;
      window.clearTimeout(timeout);
    };
  }, [game, channel, current]);

  return current ?? snapshot ?? "loading";
}

function useChannelInstallations(channel: ServiceChannel) {
  return {
    POE1: useInstallationStatus(channel, "POE1"),
    POE2: useInstallationStatus(channel, "POE2"),
  } as const;
}

function InstallationRow({
  game,
  status,
}: {
  game: ActiveGame;
  status: keyof typeof installationLabels;
}) {
  return (
    <span className="onboarding-install-row">
      <span>{getGameName(game)}</span>
      <span
        className={`onboarding-install-status ${status}`}
        aria-busy={status === "loading"}
      >
        {installationLabels[status]}
      </span>
    </span>
  );
}

export function ChannelChoices({
  value,
  disabled,
  onChange,
  onOpenGamePath,
}: ChoiceProps<ServiceChannel> & {
  onOpenGamePath?: (channel: ServiceChannel, game: ActiveGame) => void;
}) {
  const id = useId();
  const { activeGame } = useContext(GameDisplayContext);
  const installations = {
    "Kakao Games": useChannelInstallations("Kakao Games"),
    GGG: useChannelInstallations("GGG"),
  };
  const needsPath = (game: ActiveGame) => {
    const status = value && installations[value][game];
    return status === "uninstalled" || status === "unknown";
  };
  const target = needsPath(activeGame)
    ? activeGame
    : ACTIVE_GAMES.find(needsPath);
  return (
    <fieldset className="onboarding-options" disabled={disabled}>
      <legend>게임을 이용하는 서비스 채널을 선택해 주세요.</legend>
      <div className="onboarding-options-row">
        {SERVICE_CHANNELS.map((channel, index) => (
          <label key={channel} className="onboarding-channel">
            <input
              type="radio"
              name="serviceChannel"
              value={channel}
              aria-labelledby={`${id}-channel-${index}`}
              aria-describedby={`${id}-games-${index}`}
              checked={value === channel}
              onChange={() => onChange(channel)}
            />
            <img src={SERVICE_CHANNEL_ASSETS[channel].logo} alt="" />
            <span id={`${id}-channel-${index}`}>
              {channel === "Kakao Games" ? "카카오게임즈" : "GGG"}
            </span>
            <span
              className="onboarding-install-list"
              id={`${id}-games-${index}`}
            >
              {ACTIVE_GAMES.map((game) => (
                <InstallationRow
                  key={game}
                  game={game}
                  status={installations[channel][game]}
                />
              ))}
            </span>
          </label>
        ))}
      </div>
      {value && target && onOpenGamePath && (
        <div className="onboarding-path-help">
          이미 설치하셨나요?
          <button
            type="button"
            aria-haspopup="dialog"
            onClick={() => onOpenGamePath(value, target)}
          >
            게임 경로 확인
            <span className="material-symbols-outlined" aria-hidden="true">
              shortcut
            </span>
          </button>
        </div>
      )}
      <figure className="onboarding-preview onboarding-channel-guide">
        <img
          src={channelSwitchGuide}
          width="352"
          height="217"
          alt="서비스 채널 메뉴에서 카카오게임즈와 GGG를 전환하는 모습"
        />
        <figcaption>
          <strong>게임 시작</strong> 버튼 위에서 언제든지 서비스 채널을 바꿀 수
          있습니다.
        </figcaption>
      </figure>
    </fieldset>
  );
}

export function GameChoices({
  disabled,
  onChange,
  onButtonNameChange,
}: Pick<ChoiceProps<GameVisibility>, "disabled" | "onChange"> & {
  onButtonNameChange: (enabled: boolean) => void;
}) {
  const display = useContext(GameDisplayContext);
  const visible = gameVisibility(display.visibleGames);
  const both = visible === "both";
  return (
    <fieldset className="onboarding-options" disabled={disabled}>
      <legend>런처에 표시할 게임을 선택해 주세요.</legend>
      <div className="onboarding-options-row">
        {(["both", "single"] as const).map((mode) => (
          <label className="onboarding-channel" key={mode}>
            <input
              type="radio"
              name="gameDisplay"
              value={mode}
              checked={mode === "both" ? both : !both}
              onChange={() =>
                onChange(mode === "both" ? "both" : display.activeGame)
              }
            />
            <span className="onboarding-game-icons" aria-hidden="true">
              <span className="material-symbols-outlined">sports_esports</span>
              {mode === "both" && (
                <span className="material-symbols-outlined">
                  sports_esports
                </span>
              )}
            </span>
            {mode === "both" ? "둘 다 표시" : "플레이하는 게임만 표시"}
          </label>
        ))}
      </div>
      <div className="onboarding-preview onboarding-game-guide">
        {both ? (
          <GameDisplayGuide
            disabled={disabled}
            onButtonNameChange={onButtonNameChange}
          />
        ) : (
          <>
            <div className="onboarding-game-logo">
              <SingleGameLogo {...display} game={visible} />
            </div>
            <fieldset
              className="onboarding-options onboarding-options-row"
              aria-label="표시할 게임"
            >
              {ACTIVE_GAMES.map((game) => (
                <label key={game}>
                  <input
                    type="radio"
                    name="visibleGames"
                    value={game}
                    checked={visible === game}
                    onChange={() => onChange(game)}
                  />
                  {getGameName(game)}
                </label>
              ))}
            </fieldset>
          </>
        )}
      </div>
    </fieldset>
  );
}

export function RewardCheckChoices({
  value,
  disabled,
  onChange,
}: ChoiceProps<NonNullable<OnboardingValues["twitchRewardCheckMode"]>>) {
  return (
    <fieldset className="onboarding-options" disabled={disabled || !value}>
      <legend>보상 확인 시점</legend>
      <div className="onboarding-options-row">
        <label>
          <input
            type="radio"
            name="twitchRewardCheckMode"
            value="periodic"
            checked={value === "periodic"}
            onChange={() => onChange("periodic")}
          />
          30분마다 확인
          <span className="onboarding-recommended">권장 설정</span>
        </label>
        <label>
          <input
            type="radio"
            name="twitchRewardCheckMode"
            value="game-start"
            checked={value === "game-start"}
            onChange={() => onChange("game-start")}
          />
          카카오게임즈로 게임 실행 시
        </label>
      </div>
    </fieldset>
  );
}

const closeLabels = { minimize: "트레이로 최소화", close: "런처 종료" };

export function LauncherActionChoices({
  name,
  values,
  disabled,
  onChange,
}: {
  name: "closeAction" | "quitOnGameStart";
  values: OnboardingValues;
  disabled: boolean;
  onChange: () => void;
}) {
  const { closeAction, quitOnGameStart } = values;
  const closing = name === "closeAction";
  const actions = closing
    ? [
        {
          value: "minimize",
          label: closeLabels.minimize,
          checked: closeAction === "minimize",
          recommended: true,
        },
        {
          value: "close",
          label: closeLabels.close,
          checked: closeAction === "close",
          recommended: false,
        },
      ]
    : [
        {
          value: "keep",
          label: "창 유지",
          checked: quitOnGameStart === false,
          recommended: false,
        },
        {
          value: "follow",
          label: closeAction ? closeLabels[closeAction] : "닫기 설정 따름",
          checked: quitOnGameStart === true,
          recommended: closeAction === "minimize",
        },
      ];
  return (
    <fieldset
      className="onboarding-options"
      disabled={disabled || !closeAction || values[name] == null}
    >
      <legend>{closing ? "창 닫기(×) 동작" : "게임 실행 후 런처 동작"}</legend>
      <div className="onboarding-options-row">
        {actions.map(({ value, label, checked, recommended }) => (
          <label key={value}>
            <input
              type="radio"
              name={name}
              value={value}
              checked={checked}
              onChange={onChange}
            />
            {label}
            {recommended && (
              <span className="onboarding-recommended">권장 설정</span>
            )}
          </label>
        ))}
      </div>
    </fieldset>
  );
}
