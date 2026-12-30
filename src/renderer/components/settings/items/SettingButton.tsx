import React from "react";

import { SettingButton } from "../../../settings/types";

interface Props {
  item: SettingButton;
  onClick: (opener: HTMLButtonElement) => void;
}

export const ButtonItem: React.FC<Props> = ({ item, onClick }) => {
  return (
    <div className="setting-control">
      <button
        className={`setting-btn ${item.variant || "default"}`}
        type="button"
        onClick={(event) => onClick(event.currentTarget)}
        disabled={item.disabled}
        aria-busy={item.busyWhenDisabled && item.disabled}
      >
        {item.buttonText}
      </button>
    </div>
  );
};
