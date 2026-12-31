import { contextBridge, ipcRenderer } from "electron";

import type { FilterViewAPI, FilterPanelState } from "../shared/item-filters";

// The auxiliary view does not need the launcher's general-purpose bridge.
const bridge: FilterViewAPI = {
  close: () => ipcRenderer.send("filters:close"),
  refresh: () => ipcRenderer.send("filters:refresh"),
  previewImport: (code) => ipcRenderer.invoke("filters:preview-import", code),
  cancelPreview: () => ipcRenderer.send("filters:cancel-preview"),
  applyImport: (token) => ipcRenderer.invoke("filters:apply-import", token),
  setSubscription: (game, id, subscribe) =>
    ipcRenderer.send("filters:subscribe", game, id, subscribe),
  setPackSubscription: (game, id, subscribe, snapshot) =>
    ipcRenderer.send("filters:pack", game, id, subscribe, snapshot),
  onState(callback) {
    const listener = (
      _event: Electron.IpcRendererEvent,
      state: FilterPanelState,
    ) => callback(state);
    ipcRenderer.on("filters:state", listener);
    ipcRenderer.send("filters:ready");
    return () => ipcRenderer.off("filters:state", listener);
  },
};
contextBridge.exposeInMainWorld("filterView", bridge);
