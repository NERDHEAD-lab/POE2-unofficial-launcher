import { useEffect, useState } from "react";

const STORAGE_KEY = "poe-launcher:read-notifications";
const MAX_READ_IDS = 500;

// Errors and promotions reset on restart. Only the named tip stays read.
export function useReadNotifications(persistentId: string) {
  const persistentKey = STORAGE_KEY + ":" + persistentId;
  const [readIds, setReadIds] = useState<Set<string>>(() => {
    const ids = new Set<string>();
    try {
      const stored: unknown = JSON.parse(
        window.sessionStorage.getItem(STORAGE_KEY) ?? "[]",
      );
      if (Array.isArray(stored)) {
        for (const id of stored.slice(-MAX_READ_IDS)) {
          if (typeof id === "string") ids.add(id);
        }
      }
    } catch {
      // The persistent read marker is independent of this session.
    }
    try {
      if (window.localStorage.getItem(persistentKey) === "1")
        ids.add(persistentId);
    } catch {
      // Keep any session reads even if persistent storage is unavailable.
    }
    return ids;
  });

  useEffect(() => {
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify([...readIds]));
    } catch {
      // Reading an alert still works when browser storage is unavailable.
    }
  }, [readIds]);

  const markRead = (id: string) => {
    if (id === persistentId) {
      try {
        window.localStorage.setItem(persistentKey, "1");
      } catch {
        // Session storage still works when persistence is unavailable.
      }
    }
    setReadIds((prev) =>
      prev.has(id) ? prev : new Set([...prev, id].slice(-MAX_READ_IDS)),
    );
  };

  return { readIds, markRead };
}
