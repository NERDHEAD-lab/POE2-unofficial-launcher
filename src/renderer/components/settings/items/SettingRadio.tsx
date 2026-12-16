import React from "react";

import { SettingRadio } from "../../../settings/types";

interface Props {
  item: SettingRadio;
  value: string;
  onChange: (id: string, value: string) => void;
}

export function RadioOption({
  children,
  description,
  ...input
}: React.InputHTMLAttributes<HTMLInputElement> & { description?: string }) {
  return (
    <label className="radio-option">
      <input {...input} type="radio" />
      <span className="radio-content">
        <span className="radio-label">{children}</span>
        {description && (
          <span className="radio-description">{description}</span>
        )}
      </span>
    </label>
  );
}

export const RadioItem: React.FC<Props> = ({ item, value, onChange }) => {
  return (
    <div className="setting-control select-control-group">
      {item.options.map((option) => (
        <RadioOption
          key={option.value}
          name={item.id}
          value={option.value}
          checked={value === option.value}
          onChange={() => onChange(item.id, option.value)}
          disabled={item.disabled}
          description={option.description}
        >
          {option.label}
        </RadioOption>
      ))}
    </div>
  );
};
