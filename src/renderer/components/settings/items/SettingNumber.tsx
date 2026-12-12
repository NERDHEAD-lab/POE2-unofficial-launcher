import React from "react";

import { SettingNumber } from "../../../settings/types";

interface Props {
  item: SettingNumber;
  value: number;
  onChange: (id: string, value: number) => void;
}

export function NumberInput(
  input: React.InputHTMLAttributes<HTMLInputElement>,
) {
  return <input {...input} type="number" className="setting-number" />;
}

export const NumberItem: React.FC<Props> = ({ item, value, onChange }) => {
  return (
    <div className="setting-control">
      <NumberInput
        min={item.min}
        max={item.max}
        step={item.step}
        value={value}
        onChange={({ currentTarget }) => {
          const value = currentTarget.valueAsNumber;
          if (currentTarget.validity.valid && Number.isFinite(value))
            onChange(item.id, value);
        }}
        disabled={item.disabled}
      />
      {item.suffix && (
        <span style={{ marginLeft: "8px", color: "#888", fontSize: "13px" }}>
          {item.suffix}
        </span>
      )}
    </div>
  );
};
