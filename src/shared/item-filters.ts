import type { PackDefinition } from "./filter-packs";
import type { ActiveGame } from "./types";

export interface ItemFilter {
  id: string;
  name: string;
  author: string;
  followers: number;
  subscribed: boolean;
}

export type SharedFilter = Pick<ItemFilter, "id" | "name" | "author"> & {
  game: ActiveGame;
};

export interface FilterImportPreview {
  token: number;
  additions: SharedFilter[];
  existing: number;
  unavailable: string[];
}

export interface FilterImportResult {
  added: SharedFilter[];
  failed: boolean;
}

export interface FilterPanelState {
  game: ActiveGame;
  embedded: boolean;
  items?: ItemFilter[];
  subscriptionIds?: Record<ActiveGame, string[]>;
  importProgress?: { current: number; total: number };
  packDefinitions: PackDefinition[];
  refreshing: boolean;
  changing?: string;
  packProgress?: { id: string; current: number; total: number };
  error?: "read" | "change";
}

export interface FilterPanelAPI {
  toggleFilterPanel: () => Promise<boolean>;
  onFilterPanelVisibility: (callback: (open: boolean) => void) => () => void;
}

export interface FilterViewAPI {
  close: () => void;
  refresh: () => void;
  previewImport: (code: string) => Promise<FilterImportPreview | undefined>;
  cancelPreview: () => void;
  applyImport: (token: number) => Promise<FilterImportResult | undefined>;
  setSubscription: (game: ActiveGame, id: string, subscribe: boolean) => void;
  setPackSubscription: (
    game: ActiveGame,
    id: string,
    subscribe: boolean,
    snapshot: string,
  ) => void;
  onState: (callback: (state: FilterPanelState) => void) => () => void;
}

declare global {
  interface Window {
    filterView: FilterViewAPI;
  }
}
