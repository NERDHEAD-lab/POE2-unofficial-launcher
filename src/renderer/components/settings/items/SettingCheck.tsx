import React from "react";

import { SettingCheck } from "../../../settings/types";

interface Props {
  item: SettingCheck;
  value: boolean;
  onChange: (id: string, value: boolean) => void;
}

export function CheckInput(input: React.InputHTMLAttributes<HTMLInputElement>) {
  return (
    <>
      <input {...input} type="checkbox" className="checkbox-input" />
      <span className="checkbox-visual" aria-hidden="true">
        {input.checked && (
          <span className="material-symbols-outlined">check</span>
        )}
      </span>
    </>
  );
}

export const CheckItem: React.FC<Props> = ({ item, value, onChange }) => {
  return (
    <div className="setting-control check-control">
      <label className="checkbox-wrapper">
        <CheckInput
          checked={value}
          onChange={(e) => onChange(item.id, e.target.checked)}
          disabled={item.disabled}
        />
      </label>
    </div>
  );
};
