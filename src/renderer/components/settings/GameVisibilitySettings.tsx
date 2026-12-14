import { useContext, useRef, useState } from "react";

import { GameScopeChecks } from "./GameScopeChecks";
import { useScrollToSetting } from "./useScrollToSetting";
import {
  gameVisibility,
  type GameVisibility,
} from "../../../shared/game-visibility";
import { GameDisplayContext } from "../../settings/game-display-context";
import GameSelector from "../GameSelector";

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
  const [preview, setPreview] = useState(display.activeGame);
  const [saving, setSaving] = useState(false);
  const ref = useRef<HTMLElement>(null);
  useScrollToSetting(ref, isHighlighted);
  async function change(next: GameVisibility) {
    setSaving(true);
    try {
      await window.electronAPI.setConfig("visibleGames", next);
      if (next !== "both") setPreview(next);
    } catch {
      onShowToast("표시할 게임을 저장하지 못했습니다.", "error");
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
      <GameScopeChecks value={visible} disabled={saving} onChange={change} />
      <div className="game-preview-title">메인 화면 미리보기</div>
      <div className="game-preview">
        <GameSelector
          {...display}
          activeGame={preview}
          onGameChange={setPreview}
        />
      </div>
    </section>
  );
}
