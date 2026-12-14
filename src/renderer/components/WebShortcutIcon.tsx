import { useState } from "react";

import { safeSiteIcon } from "../../shared/web-shortcuts";

export function WebShortcutIcon({ icon }: { icon?: string }) {
  const [failed, setFailed] = useState<string>();
  if (safeSiteIcon(icon) && failed !== icon)
    return (
      <img
        className="support-link-icon web-shortcut-icon"
        src={icon}
        width={18}
        height={18}
        alt=""
        onError={() => setFailed(icon)}
      />
    );
  return (
    <span
      className="material-symbols-outlined support-link-icon web-shortcut-icon"
      aria-hidden="true"
    >
      language
    </span>
  );
}
