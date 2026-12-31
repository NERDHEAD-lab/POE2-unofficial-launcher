import { useContext } from "react";

import gameSwitchGuide from "../../assets/settings/how-to-use-tooltip.gif";
import { GameDisplayContext } from "../../settings/game-display-context";
import { GameStartButtonPreview } from "../GameStartButton";
import { CheckInput } from "./items/SettingCheck";
import "./GameScopeChecks.css";
import "./GameDisplayGuide.css";

export function GameDisplayGuide({
  disabled,
  onButtonNameChange,
}: {
  disabled: boolean;
  onButtonNameChange: (enabled: boolean) => void;
}) {
  const { showGameNameOnButton } = useContext(GameDisplayContext);
  return (
    <>
      <figure className="game-switch-guide">
        <img
          src={gameSwitchGuide}
          width="330"
          height="220"
          draggable={false}
          alt="왼쪽 위 로고를 클릭하거나 드래그하면 선택한 게임에 따라 런처 제목이 PoE 또는 PoE 2로 바뀝니다."
        />
        <figcaption>
          왼쪽 위 게임 로고를 <strong>클릭하거나 드래그</strong>해 게임을 전환할
          수 있습니다.
          <br />
          선택한 게임은 런처 제목에서 확인할 수 있습니다.
        </figcaption>
      </figure>
      <div className="game-scope-checks game-button-name">
        <label className="checkbox-wrapper">
          <CheckInput
            name="showGameNameOnButton"
            checked={showGameNameOnButton}
            disabled={disabled}
            onChange={(event) => onButtonNameChange(event.target.checked)}
          />
          게임 시작 버튼에 게임명 표시
        </label>
        <figure className="game-button-example">
          <figcaption>예시</figcaption>
          <GameStartButtonPreview />
        </figure>
      </div>
    </>
  );
}
