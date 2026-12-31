import { ipcMain, session } from "electron";

import {
  definitionsFor,
  getFilterPacks,
  type PackCatalog,
} from "../shared/filter-packs";
import { decodeFilterShare } from "../shared/filter-share";
import { fetchPackCatalog } from "./filter-pack-catalog";
import { FilterWindow } from "./filter-window";
import { FilterClient, FilterSessionError } from "./kakao/item-filters";
import { KAKAO_PARTITION } from "./kakao/session";

import type {
  FilterPanelState,
  ItemFilter,
  FilterImportPreview,
  FilterImportResult,
} from "../shared/item-filters";
import type { ActiveGame } from "../shared/types";
import type { BrowserWindow, IpcMainEvent, IpcMainInvokeEvent } from "electron";

const refreshInterval = 5 * 60_000;

interface Options {
  main: () => BrowserWindow | null;
  game: () => ActiveGame | undefined;
  devUrl?: string;
  hideDebug: () => void;
}

export class FilterPanel {
  private owner?: string;
  private client?: FilterClient;
  private window?: FilterWindow;
  private cache = new Map<ActiveGame, ItemFilter[]>();
  private catalog?: PackCatalog;
  private catalogCheckedAt = 0;
  private timer?: ReturnType<typeof setInterval>;
  private plan?: FilterImportPreview;
  private previewRequest?: AbortController;
  private previewToken = 0;
  private pending?: {
    importProgress?: FilterPanelState["importProgress"];
    game: ActiveGame;
    id?: string;
    packProgress?: FilterPanelState["packProgress"];
  };
  private error?: FilterPanelState["error"];
  private game?: ActiveGame;
  private verified = false;
  private selection = 0;

  constructor(private readonly options: Options) {
    ipcMain.handle("filters:toggle", (event) => {
      const main = options.main();
      if (
        !main ||
        main.isDestroyed() ||
        event.sender !== main.webContents ||
        event.senderFrame !== event.sender.mainFrame
      )
        return false;
      if (this.window) {
        this.close();
        return false;
      }
      const game = options.game();
      if (!game || !this.client || !this.verified) return false;
      options.hideDebug();
      this.window = new FilterWindow(
        main,
        options.devUrl,
        () => this.publish(),
        () => this.close(),
      );
      const fromView = (e: IpcMainEvent | IpcMainInvokeEvent) =>
        this.window?.contents === e.sender &&
        e.senderFrame === e.sender.mainFrame;
      const ipc = this.window.contents.ipc;
      ipc.on("filters:close", (e) => {
        if (fromView(e)) this.close();
      });
      ipc.on("filters:ready", (e) => {
        if (fromView(e)) this.publish();
      });
      ipc.on("filters:refresh", (e) => {
        if (fromView(e)) void this.load(true);
      });
      ipc.handle("filters:preview-import", (e, code) => {
        if (fromView(e)) return this.previewImport(code);
      });
      ipc.on("filters:cancel-preview", (e) => {
        if (fromView(e)) this.cancelPreview();
      });
      ipc.handle("filters:apply-import", (e, token) => {
        if (fromView(e)) return this.applyImport(token);
      });
      for (const channel of ["filters:subscribe", "filters:pack"]) {
        ipc.on(channel, (e, selected, id, subscribe, snapshot) => {
          if (
            !fromView(e) ||
            selected !== this.game ||
            typeof id !== "string" ||
            typeof subscribe !== "boolean" ||
            (channel === "filters:pack" && typeof snapshot !== "string")
          )
            return;
          void this.load(false, {
            id,
            subscribe,
            packSnapshot: channel === "filters:pack" ? snapshot : undefined,
          });
        });
      }
      this.game = game;
      this.timer = setInterval(() => void this.load(), refreshInterval);
      main.webContents.send("filters:visibility", true);
      void this.load();
      return true;
    });
  }

  setAccount(id?: string) {
    this.verified = !!id;
    if (id === this.owner) return;
    this.close();
    this.owner = id;
    this.client?.dispose();
    this.cache.clear();
    this.pending = undefined;
    this.client = id
      ? new FilterClient(id, (url, init) =>
          session.fromPartition(KAKAO_PARTITION).fetch(url, init),
        )
      : undefined;
  }

  suspend() {
    this.verified = false;
    this.close();
  }

  configChanged(key: string) {
    if (key === "serviceChannel") this.setAccount();
    if (key === "activeGame" && this.window) {
      this.cancelPreview();
      ++this.selection;
      this.game = this.options.game();
      if (!this.game) {
        this.close();
        return;
      }
      this.error = undefined;
      this.publish();
      void this.load();
    }
  }

  get isOpen() {
    return !!this.window;
  }

  close() {
    this.cancelPreview();
    ++this.selection;
    const panel = this.window;
    this.window = undefined;
    this.error = undefined;
    clearInterval(this.timer);
    if (!panel) return;
    panel.destroy();
    const main = this.options.main();
    if (main && !main.isDestroyed())
      main.webContents.send("filters:visibility", false);
  }

  private publish() {
    const game = this.game;
    if (!this.window || !game || this.window.contents.isDestroyed()) return;
    this.window.contents.send("filters:state", {
      game,
      embedded: this.window.embedded,
      items: this.cache.get(game),
      subscriptionIds: this.client?.subscriptionIds,
      importProgress:
        this.pending?.game === game ? this.pending.importProgress : undefined,
      packDefinitions: definitionsFor(game, this.catalog),
      refreshing: !!this.pending,
      changing: this.pending?.game === game ? this.pending.id : undefined,
      packProgress:
        this.pending?.game === game ? this.pending.packProgress : undefined,
      error: this.error,
    } satisfies FilterPanelState);
  }

  // All panel requests share the session, in-flight lock and cancellation checks.
  private async run<T>(
    operation: (
      client: FilterClient,
      game: ActiveGame,
      isCurrent: () => boolean,
      pending: NonNullable<FilterPanel["pending"]>,
    ) => Promise<T>,
    report?: FilterPanelState["error"],
  ): Promise<T | undefined> {
    const { client, game, selection } = this;
    if (
      !client ||
      !this.verified ||
      !game ||
      !this.window ||
      this.options.game() !== game ||
      this.pending
    )
      return;
    const isCurrent = () =>
      this.selection === selection &&
      this.client === client &&
      this.verified &&
      this.options.game() === game;
    this.pending = { game };
    try {
      return await operation(client, game, isCurrent, this.pending);
    } catch (error) {
      if (this.client !== client) return;
      if (error instanceof FilterSessionError) {
        this.setAccount();
        const main = this.options.main();
        if (main && !main.isDestroyed())
          main.webContents.send("account:updated", { loginRequired: true });
        return;
      }
      if (isCurrent() && report) this.error = report;
    } finally {
      if (this.client === client) {
        this.pending = undefined;
        if (this.selection !== selection && this.window) void this.load();
        else this.publish();
      }
    }
  }

  private cancelPreview() {
    this.plan = undefined;
    this.previewRequest?.abort();
    this.previewRequest = undefined;
  }

  private previewImport(code: unknown) {
    this.cancelPreview();
    const ids = decodeFilterShare(code);
    if (!ids) return;
    return this.run(async (client, _game, isCurrent, pending) => {
      const request = new AbortController();
      this.previewRequest = request;
      const plan: FilterImportPreview = {
        token: ++this.previewToken,
        additions: [],
        existing: 0,
        unavailable: [],
      };
      for (const [i, id] of ids.entries()) {
        if (!isCurrent() || request.signal.aborted) return;
        pending.importProgress = { current: i + 1, total: ids.length };
        if (i === 0) this.publish();
        const row = await client.resolveShared(id, request.signal);
        if (!row) plan.unavailable.push(id);
        else if (row.subscribed) plan.existing++;
        else
          plan.additions.push({
            id,
            game: row.game,
            name: row.name,
            author: row.author,
          });
      }
      if (!isCurrent() || request.signal.aborted) return;
      this.previewRequest = undefined;
      this.plan = plan;
      return plan;
    });
  }

  private applyImport(token: unknown) {
    const plan = this.plan;
    if (!plan || token !== plan.token || !plan.additions.length || this.pending)
      return;
    this.plan = undefined;
    return this.run(async (client, _game, isCurrent, pending) => {
      const result: FilterImportResult = { added: [], failed: false };
      for (const [i, item] of plan.additions.entries()) {
        if (!isCurrent()) return;
        pending.importProgress = {
          current: i + 1,
          total: plan.additions.length,
        };
        this.publish();
        try {
          const added = await client.followShared(item, isCurrent);
          if (added) result.added.push(item);
        } catch (error) {
          if (error instanceof FilterSessionError) throw error;
          result.failed = true;
          break;
        } finally {
          if (client === this.client) {
            const rows = client.cachedList(item.game);
            if (rows) this.cache.set(item.game, rows);
          }
        }
      }
      return result;
    });
  }

  private load(
    force = false,
    change?: { id: string; subscribe: boolean; packSnapshot?: string },
  ) {
    const game = this.game;
    if (!game) return;
    const rows = this.cache.get(game) ?? [];
    let targets: ItemFilter[] = [];
    if (change) {
      // Pack membership is always derived in the main process.
      if (change.packSnapshot !== undefined) {
        const pack = getFilterPacks(
          game,
          rows,
          false,
          definitionsFor(game, this.catalog),
        ).find((p) => p.id === change.id);
        if (!pack || pack.snapshot !== change.packSnapshot) return;
        const full = pack.subscribed === pack.members.length;
        if (change.subscribe === full) return;
        targets = pack.members.filter(
          (row) => row.subscribed !== change.subscribe,
        );
      } else {
        targets = rows.filter(
          (row) => row.id === change.id && row.subscribed !== change.subscribe,
        );
      }
      if (!targets.length) return;
    }
    return this.run(
      async (client, _game, isCurrent, pending) => {
        this.error = undefined;
        if (!change) {
          this.publish();
          const now = Date.now();
          const checkPacks =
            force || now - this.catalogCheckedAt >= refreshInterval;
          const [items, catalog] = await Promise.all([
            client.list(game, force),
            checkPacks ? fetchPackCatalog() : undefined,
          ]);
          if (this.client !== client) return;
          this.cache.set(game, items);
          if (checkPacks) this.catalogCheckedAt = now;
          if (catalog) this.catalog = catalog;
          return;
        }
        for (const [index, target] of targets.entries()) {
          if (!isCurrent()) return;
          const item = this.cache
            .get(game)
            ?.find((row) => row.id === target.id);
          if (!item && !change.subscribe) continue;
          if (
            !item ||
            item.author !== target.author ||
            item.name !== target.name
          )
            throw new Error("Filter selection changed");
          if (item.subscribed === change.subscribe) continue;
          pending.id = item.id;
          if (change.packSnapshot !== undefined)
            pending.packProgress = {
              id: change.id,
              current: index + 1,
              total: targets.length,
            };
          this.publish();
          const items = await client.change(
            game,
            item,
            change.subscribe,
            isCurrent,
          );
          if (this.client !== client) return;
          this.cache.set(game, items);
          if (
            items.some((row) => row.id === item.id && row.subscribed) !==
            change.subscribe
          )
            throw new Error("Subscription not confirmed");
        }
      },
      change ? "change" : "read",
    );
  }
}
