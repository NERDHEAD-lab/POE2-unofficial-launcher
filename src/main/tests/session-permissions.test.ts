import { expect, it, vi } from "vitest";

import { setupSessionSecurity } from "../security/permissions";

vi.mock("../utils/logger", () => ({ logger: { log: vi.fn() } }));

it.each([
  ["media", false],
  ["display-capture", false],
  ["storage-access", true],
] as const)(
  "applies the session permission policy for %s",
  (permission, allowed) => {
    const setPermissionRequestHandler =
      vi.fn<Electron.Session["setPermissionRequestHandler"]>();
    setupSessionSecurity({
      setPermissionRequestHandler,
    } as unknown as Electron.Session);

    const handler = setPermissionRequestHandler.mock.calls[0][0];
    const reply = vi.fn();
    handler?.({} as Electron.WebContents, permission, reply, {
      isMainFrame: true,
      requestingUrl: "https://example.test/",
    });

    expect(reply).toHaveBeenCalledExactlyOnceWith(allowed);
  },
);
