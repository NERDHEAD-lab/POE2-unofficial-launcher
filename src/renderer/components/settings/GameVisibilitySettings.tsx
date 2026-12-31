import { useContext, useLayoutEffect, useRef, useState } from "react";

import { gameVisibility } from "../../../shared/game-visibility";
import { GameDisplayContext } from "../../settings/game-display-context";
import { SingleGameLogo } from "../GameSelector";
import { GameDisplayGuide } from "./GameDisplayGuide";
import { GameScopeChecks } from "./GameScopeChecks";
import { useScrollToSetting } from "./useScrollToSetting";

import "./GameVisibilitySettings.css";
import type { SettingChangeContext } from "../../settings/types";

export function GameVisibilitySettings({
  onShowToast,
  isHighlighted,
}: {
  onShowToast: SettingChangeContext["showToast"];
  isHighlighted: boolean;
}) {
  const display = useContext(GameDisplayContext);
  const visible = gameVisibility(display.visibleGames);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLElement>(null);
  const restoreFocus = useRef<HTMLInputElement | null>(null);
  useScrollToSetting(ref, isHighlighted);

  useLayoutEffect(() => {
    if (saving) return;
    if (document.activeElement === document.body) {
      restoreFocus.current?.focus({ preventScroll: true });
    }
    restoreFocus.current = null;
  }, [saving]);

  async function save(task: () => Promise<void>) {
    const focused = document.activeElement;
    restoreFocus.current =
      focused instanceof HTMLInputElement && ref.current?.contains(focused)
        ? focused
        : null;
    setSaving(true);
    try {
      await task();
    } catch {
      onShowToast("게임 표시 설정을 저장하지 못했습니다.", "error");
    } finally {
      setSaving(false);
    }
  }
  return (
    <section
      ref={ref}
      className={
        "setting-item game-visibility" + (isHighlighted ? " highlighted" : "")
      }
      aria-labelledby="visible-games-title"
    >
      <div className="setting-label" id="visible-games-title">
        메인에 표시할 게임
      </div>
      <p className="setting-description">
        게임을 하나 이상 선택해 주세요. 선택한 게임만 표시됩니다.
      </p>
      <GameScopeChecks
        value={visible}
        disabled={saving}
        onChange={(next) =>
          save(() => window.electronAPI.setConfig("visibleGames", next))
        }
      />
      {visible === "both" ? (
        <GameDisplayGuide
          disabled={saving}
          onButtonNameChange={(enabled) =>
            save(() =>
              window.electronAPI.setConfig("showGameNameOnButton", enabled),
            )
          }
        />
      ) : (
        <div className="game-preview">
          <SingleGameLogo {...display} game={visible} />
        </div>
      )}
    </section>
  );
}
