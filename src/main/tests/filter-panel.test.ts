import { EventEmitter } from "node:events";

import { afterEach, expect, it, vi } from "vitest";

import { getFilterPacks } from "../../shared/filter-packs";
import { encodeFilterShare } from "../../shared/filter-share";
import { FilterPanel } from "../filter-panel";

import type { FilterPanelState } from "../../shared/item-filters";
import type { ActiveGame } from "../../shared/types";
import type { BrowserWindow } from "electron";

const mocks = vi.hoisted(() => ({
  handle: vi.fn(),
  list: vi.fn(),
  dispose: vi.fn(),
  windows: vi.fn(),
  change: vi.fn(),
  catalog: vi.fn(),
  resolveShared: vi.fn(),
  followShared: vi.fn(),
}));
vi.mock("../filter-pack-catalog", () => ({ fetchPackCatalog: mocks.catalog }));
vi.mock("electron", () => ({ ipcMain: { handle: mocks.handle } }));
vi.mock("../filter-window", () => ({
  FilterWindow: class {
    contents = {
      ipc: Object.assign(new EventEmitter(), { handle: vi.fn() }),
      mainFrame: {},
      send: vi.fn(),
      isDestroyed: () => false,
    };
    destroy = vi.fn();
    constructor() {
      mocks.windows(this.contents);
    }
  },
}));
vi.mock("../kakao/item-filters", () => ({
  FilterSessionError: class extends Error {},
  FilterClient: class {
    list = mocks.list;
    dispose = mocks.dispose;
    change = mocks.change;
    resolveShared = mocks.resolveShared;
    followShared = mocks.followShared;
    cachedList = () => undefined;
  },
}));

function setup() {
  const main = {
    webContents: { send: vi.fn(), mainFrame: {} },
    isDestroyed: () => false,
  };
  let game: ActiveGame = "POE2";
  const panel = new FilterPanel({
    main: () => main as unknown as BrowserWindow,
    game: () => game,
    hideDebug: vi.fn(),
  });
  const invoke = mocks.handle.mock.calls[0][1];
  const toggle = () =>
    invoke({
      sender: main.webContents,
      senderFrame: main.webContents.mainFrame,
    });
  const view = () => mocks.windows.mock.calls.at(-1)![0];
  const state = (): FilterPanelState => view().send.mock.calls.at(-1)[1];
  const select = (next: ActiveGame) => {
    game = next;
    panel.configChanged("activeGame");
  };
  return { panel, toggle, view, state, select };
}

afterEach(() => vi.clearAllMocks());

async function sharing() {
  const context = setup();
  context.panel.setAccount("first");
  mocks.list.mockResolvedValue([]);
  context.toggle();
  await vi.waitFor(() => expect(context.state().refreshing).toBe(false));
  const sender = context.view();
  const invoke = (
    channel: string,
    arg: unknown,
    senderFrame = sender.mainFrame,
  ) => {
    const [, fn] = sender.ipc.handle.mock.calls.find(
      ([name]: string[]) => name === channel,
    );
    return fn({ sender, senderFrame }, arg);
  };
  mocks.resolveShared.mockImplementation(async (id: string) =>
    id === "Deleted1"
      ? undefined
      : {
          game: id.endsWith("1") ? "POE1" : "POE2",
          id,
          name: id,
          author: "Author",
          subscribed: id === "Existing",
        },
  );
  const code = encodeFilterShare([
    "Deleted1",
    "Existing",
    "Filter01",
    "Filter02",
  ]);
  return {
    ...context,
    code,
    preview: (value: unknown = code, frame?: object) =>
      invoke("filters:preview-import", value, frame),
    apply: (token: unknown, frame?: object) =>
      invoke("filters:apply-import", token, frame),
  };
}

it.each(["POE1", "POE2"] as const)(
  "imports the confirmed mixed list once while viewing %s",
  async (game) => {
    const { panel, select, preview, apply, state } = await sharing();
    try {
      select(game);
      await vi.waitFor(() => expect(state().refreshing).toBe(false));
      await preview("bad");
      await preview(undefined, {});
      expect(mocks.resolveShared).not.toHaveBeenCalled();
      const plan = await preview();
      expect(plan).toMatchObject({
        existing: 1,
        unavailable: ["Deleted1"],
        additions: [
          { id: "Filter01", game: "POE1" },
          { id: "Filter02", game: "POE2" },
        ],
      });
      await apply(plan.token, {});
      await apply(plan.token + 1);
      expect(mocks.followShared).not.toHaveBeenCalled();
      mocks.followShared
        .mockResolvedValueOnce(true)
        .mockResolvedValueOnce(false);
      const result = await apply(plan.token);
      expect(result).toMatchObject({
        failed: false,
        added: [{ id: "Filter01", game: "POE1" }],
      });
      await apply(plan.token);
      expect(mocks.followShared).toHaveBeenCalledTimes(2);
      expect(mocks.change).not.toHaveBeenCalled();
    } finally {
      panel.setAccount();
    }
  },
);

it("invalidates stale import plans and preserves only confirmed additions after a failure", async () => {
  const { panel, preview, apply, select, state } = await sharing();
  try {
    const first = await preview();
    select("POE1");
    await vi.waitFor(() => expect(state().refreshing).toBe(false));
    await apply(first.token);
    const next = await preview();
    mocks.followShared
      .mockResolvedValueOnce(true)
      .mockRejectedValueOnce(new Error("timeout"));
    expect(await apply(next.token)).toMatchObject({
      failed: true,
      added: [{ id: "Filter01" }],
    });
    const last = await preview();
    panel.setAccount("another");
    await apply(last.token);
    expect(mocks.followShared).toHaveBeenCalledTimes(2);
  } finally {
    panel.setAccount();
  }
});

it("keeps cached rows through a transient failure but never shows them to another account", async () => {
  const { panel, toggle, state } = setup();
  try {
    expect(toggle()).toBe(false);
    panel.setAccount("first");
    mocks.list.mockResolvedValueOnce([{ id: "A" }]);
    toggle();
    await vi.waitFor(() => expect(state().items?.[0].id).toBe("A"));
    panel.suspend();
    expect(toggle()).toBe(false);
    panel.setAccount("first");
    mocks.list.mockRejectedValueOnce(new Error("maintenance"));
    toggle();
    expect(state()).toMatchObject({ refreshing: true, items: [{ id: "A" }] });
    await vi.waitFor(() => expect(state().error).toBe("read"));
    expect(state().items?.[0].id).toBe("A");
    panel.setAccount("second");
    mocks.list.mockResolvedValueOnce([]);
    toggle();
    expect(state().items).toBeUndefined();
    expect(mocks.dispose).toHaveBeenCalledTimes(1);
  } finally {
    panel.setAccount();
  }
});

it("rejects an untrusted sender, duplicate clicks and a pending write after switching games", async () => {
  const { panel, toggle, view, select, state } = setup();
  try {
    panel.setAccount("first");
    mocks.list
      .mockResolvedValueOnce([{ id: "A", subscribed: false }])
      .mockResolvedValueOnce([]);
    toggle();
    await vi.waitFor(() => expect(state().refreshing).toBe(false));
    const sender = view();
    const change = (senderFrame: object) =>
      sender.ipc.emit(
        "filters:subscribe",
        { sender, senderFrame },
        "POE2",
        "A",
        true,
      );
    change({});
    expect(mocks.change).not.toHaveBeenCalled();
    const pending = Promise.withResolvers<never[]>();
    mocks.change.mockReturnValueOnce(pending.promise);
    change(sender.mainFrame);
    change(sender.mainFrame);
    expect(mocks.change).toHaveBeenCalledTimes(1);
    const active = mocks.change.mock.calls[0][3];
    expect(active()).toBe(true);
    select("POE1");
    expect(active()).toBe(false);
    pending.resolve([]);
    await vi.waitFor(() =>
      expect(state()).toMatchObject({
        refreshing: false,
        game: "POE1",
        items: [],
      }),
    );
  } finally {
    panel.setAccount();
  }
});

const packRows = [
  "Early Mapping",
  "Endgame Mapping",
  "Uber-Strict Filter",
  "Fubgun Bow Campaign",
].map((name, i) => ({
  id: "id" + i,
  name,
  author: "fubgun#1755",
  followers: 100 - i,
  subscribed: false,
}));

async function openPack() {
  const app = setup();
  app.panel.setAccount("first");
  mocks.list.mockResolvedValueOnce(packRows);
  app.toggle();
  await vi.waitFor(() => expect(app.state().refreshing).toBe(false));
  const sender = app.view();
  const pack = (
    subscribe = true,
    id = "fubgun",
    senderFrame = sender.mainFrame,
    snapshot = getFilterPacks("POE2", app.state().items!)[0].snapshot,
  ) =>
    sender.ipc.emit(
      "filters:pack",
      { sender, senderFrame },
      "POE2",
      id,
      subscribe,
      snapshot,
    );
  return { ...app, pack };
}

it("only accepts valid, current pack actions and resumes with missing items after a failed readback", async () => {
  const { panel, pack, state } = await openPack();
  try {
    pack(true, "fubgun", {});
    pack(true, "unknown");
    pack(false);
    expect(mocks.change).not.toHaveBeenCalled();
    const first = Promise.withResolvers<typeof packRows>();
    const partial = packRows.map((r, i) => ({ ...r, subscribed: i === 0 }));
    mocks.change
      .mockReturnValueOnce(first.promise)
      .mockResolvedValueOnce(partial);
    pack();
    pack();
    expect(state().packProgress).toEqual({
      id: "fubgun",
      current: 1,
      total: 3,
    });
    expect(mocks.change).toHaveBeenCalledTimes(1);
    first.resolve(partial);
    await vi.waitFor(() => expect(state().error).toBe("change"));
    expect(state().items).toEqual(partial);
    expect(mocks.change).toHaveBeenCalledTimes(2);
    const full = packRows.map((r, i) => ({ ...r, subscribed: i < 3 }));
    mocks.change.mockResolvedValueOnce(full);
    pack();
    await vi.waitFor(() => expect(state().refreshing).toBe(false));
    expect(state().error).toBeUndefined();
    // A concurrent subscription appeared in the readback. Do not write it twice.
    expect(mocks.change.mock.calls.map((c) => c[1].id)).toEqual([
      "id0",
      "id1",
      "id1",
    ]);
    const stale = getFilterPacks("POE2", full.slice(0, 2))[0].snapshot;
    pack(false, "fubgun", undefined, stale);
    expect(mocks.change).toHaveBeenCalledTimes(3);
    mocks.change.mockResolvedValueOnce(packRows);
    pack(false);
    await vi.waitFor(() => expect(state().refreshing).toBe(false));
    expect(mocks.change.mock.calls.at(-1)?.[2]).toBe(false);
    expect(mocks.change).toHaveBeenCalledTimes(4);
  } finally {
    panel.setAccount();
  }
});

it("uses the last validated pack membership for display and mutations after a forced refresh", async () => {
  const { panel, view, state, pack } = await openPack();
  try {
    const sender = view();
    const refresh = async () => {
      mocks.list.mockResolvedValueOnce(packRows);
      sender.ipc.emit("filters:refresh", {
        sender,
        senderFrame: sender.mainFrame,
      });
      await vi.waitFor(() => expect(state().refreshing).toBe(false));
    };
    const remote = [
      {
        id: "fubgun",
        name: "지도용",
        author: "fubgun#1755",
        filters: ["Early Mapping"],
      },
    ];
    mocks.catalog.mockResolvedValueOnce({
      schemaVersion: 1,
      poe1: [],
      poe2: remote,
    });
    const stale = getFilterPacks("POE2", packRows)[0].snapshot;
    await refresh();
    expect(state().packDefinitions).toEqual(remote);
    await refresh();
    expect(state().packDefinitions).toEqual(remote);
    pack(true, "fubgun", undefined, stale);
    expect(mocks.change).not.toHaveBeenCalled();
    mocks.change.mockResolvedValueOnce(
      packRows.map((r, i) => ({ ...r, subscribed: i === 0 })),
    );
    pack(
      true,
      "fubgun",
      undefined,
      getFilterPacks("POE2", packRows, false, remote)[0].snapshot,
    );
    await vi.waitFor(() => expect(state().refreshing).toBe(false));
    expect(mocks.change).toHaveBeenCalledTimes(1);
    expect(mocks.change.mock.calls[0][1].name).toBe("Early Mapping");
  } finally {
    panel.setAccount();
  }
});

it.each(["close", "account", "game"])(
  "stops the pack when the panel changes (%s)",
  async (reason) => {
    const { panel, pack, select } = await openPack();
    try {
      const first = Promise.withResolvers<typeof packRows>();
      mocks.change.mockReturnValueOnce(first.promise);
      pack();
      const current = mocks.change.mock.calls[0][3];
      if (reason === "close") panel.close();
      if (reason === "account") panel.setAccount("other");
      if (reason === "game") {
        mocks.list.mockResolvedValueOnce([]);
        select("POE1");
      }
      expect(current()).toBe(false);
      first.resolve(packRows.map((r, i) => ({ ...r, subscribed: i === 0 })));
      await first.promise;
      expect(mocks.change).toHaveBeenCalledTimes(1);
    } finally {
      panel.setAccount();
    }
  },
);
