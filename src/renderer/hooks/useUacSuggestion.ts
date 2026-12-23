import { useEffect, useState } from "react";

import { CONFIG_KEYS } from "../../shared/config";

import type { AppConfig, OperationalNotification } from "../../shared/types";

export const uacSuggestion = {
  id: "kakao-starter-uac",
  level: "info",
  tone: "blue",
  action: "open-setting",
  settingId: CONFIG_KEYS.SKIP_DAUM_GAME_STARTER_UAC,
  settingLabel: "UAC",
  title: "게임 실행 때마다 관리자 권한을 묻나요?",
  message: "카카오게임즈 스타터 UAC 우회로 확인 창을 생략할 수 있습니다.",
} as const satisfies OperationalNotification;

export function useUacSuggestion(config: AppConfig, ready: boolean) {
  const eligible =
    ready &&
    config.serviceChannel === "Kakao Games" &&
    !config.showOnboarding &&
    !config.hideUacBypassSuggestion &&
    config.skipDaumGameStarterUac === false;

  const [verified, setVerified] = useState(false);
  if (!eligible && verified) setVerified(false);

  useEffect(() => {
    if (!eligible || !window.electronAPI?.canSuggestUacBypass) return;
    let revision = 0;
    const check = async () => {
      const current = ++revision;
      const available = await window.electronAPI
        .canSuggestUacBypass()
        .catch(() => false);
      if (revision === current) setVerified(available === true);
    };
    void check();
    window.addEventListener("focus", check);
    return () => {
      revision++;
      window.removeEventListener("focus", check);
    };
  }, [eligible]);

  return eligible && verified ? uacSuggestion : null;
}
