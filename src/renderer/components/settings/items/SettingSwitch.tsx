import React from "react";

import { SettingSwitch } from "../../../settings/types";

interface Props {
  item: SettingSwitch;
  value: boolean;
  onChange: (id: string, value: boolean) => void;
}

export function SwitchInput(
  input: React.InputHTMLAttributes<HTMLInputElement>,
) {
  return (
    <>
      <input {...input} type="checkbox" className="toggle-switch-input" />
      <span className="toggle-switch-track" aria-hidden="true">
        <span className="toggle-switch-thumb" />
      </span>
    </>
  );
}

export const SwitchItem: React.FC<Props> = ({ item, value, onChange }) => {
  return (
    <div className="setting-control switch-control">
      <label className="toggle-switch-wrapper">
        <SwitchInput
          aria-label={item.label}
          checked={value}
          onChange={(e) => onChange(item.id, e.target.checked)}
          disabled={item.disabled}
        />
      </label>
    </div>
  );
};
