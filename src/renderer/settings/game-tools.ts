import { createContext } from "react";

import { GAME_TOOL_IDS } from "../../shared/quick-tools";

import type { SettingButton } from "./types";

function tool<const Id extends string>(
  id: Id,
  label: string,
  icon: string,
  buttonText: string,
  description: string,
) {
  return {
    id,
    type: "button",
    label,
    icon,
    buttonText,
    description,
    variant: "primary",
    defaultValue: false,
    actionId: id,
  } as const satisfies SettingButton;
}

export const GAME_TOOLS = {
  events: tool(
    GAME_TOOL_IDS.events,
    "이벤트 알림 관리",
    "notifications_active",
    "알림 관리",
    "알림을 받을 게임 이벤트를 선택합니다.",
  ),
  reservation: tool(
    GAME_TOOL_IDS.reservation,
    "게임 패치 예약",
    "schedule",
    "예약 관리",
    "게임 패치 일정을 등록하거나 관리합니다.",
  ),
  font: tool(
    GAME_TOOL_IDS.font,
    "커스텀 폰트 관리",
    "font_download",
    "열기",
    "게임 내 폰트를 교체하거나 원본으로 복구합니다.",
  ),
  repair: tool(
    GAME_TOOL_IDS.repair,
    "실행 파일 강제 복구",
    "build",
    "복구 대상 확인",
    "선택한 게임의 버전을 확인하고 실행 파일을 복구합니다.",
  ),
};

export type GameToolSettingId =
  (typeof GAME_TOOLS)[keyof typeof GAME_TOOLS]["id"];

export const QUICK_TOOL_EDITOR_ID = "openQuickToolEditorBtn";
export const ONBOARDING_REPLAY_ID = "replayOnboarding";

export interface SettingAction {
  run: (opener: HTMLButtonElement) => void | Promise<void>;
  disabled?: boolean;
  label?: string;
}

export const SettingActionsContext = createContext<
  Readonly<Partial<Record<string, SettingAction>>>
>({});
