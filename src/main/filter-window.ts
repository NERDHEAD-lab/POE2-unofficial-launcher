import path from "node:path";

import { BaseWindow, screen, WebContentsView } from "electron";

import type { BrowserWindow, Rectangle } from "electron";

export function filterLayout(
  bounds: Rectangle,
  work: Rectangle,
  full: boolean,
) {
  const room = work.x + work.width - bounds.x - bounds.width;
  const embedded = full || room < 320;
  if (!embedded)
    return {
      embedded,
      rect: {
        x: bounds.x + bounds.width,
        y: bounds.y,
        width: Math.min(380, room),
        height: bounds.height,
      },
    };
  const scale = Math.min(bounds.width / 1440, bounds.height / 960);
  const width = Math.min(400, Math.floor(bounds.width * 0.44));
  const y = Math.round(90 * scale);
  return {
    embedded,
    rect: {
      x: bounds.width - width - 12,
      y,
      width,
      height: bounds.height - y - Math.round(44 * scale),
    },
  };
}

// A single renderer travels between the attached window and the fullscreen
// content view, preserving the search string, focus and scroll position.
export class FilterWindow {
  private readonly view = new WebContentsView({
    webPreferences: {
      preload: path.join(__dirname, "filter-preload.js"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  private dock?: BaseWindow;
  private placed?: boolean;
  private original?: Rectangle;
  private shiftedX?: number;
  private ready = false;
  private readonly events = [
    "move",
    "resize",
    "maximize",
    "unmaximize",
    "enter-full-screen",
    "leave-full-screen",
    "show",
    "hide",
    "restore",
    "minimize",
  ] as const;

  constructor(
    private readonly main: BrowserWindow,
    devUrl: string | undefined,
    private readonly changed: () => void,
    private readonly close: () => void,
  ) {
    const wc = this.contents;
    wc.setWindowOpenHandler(() => ({ action: "deny" }));
    wc.on("will-navigate", (event) => event.preventDefault());
    wc.once("render-process-gone", close);
    this.view.setBackgroundColor("#151516");
    // Make room once on open when a centered normal window can fit both.
    const b = main.getBounds();
    const area = screen.getDisplayMatching(b).workArea;
    if (
      !main.isMaximized() &&
      !main.isFullScreen() &&
      b.width + 380 <= area.width &&
      b.x + b.width + 320 > area.x + area.width
    ) {
      this.original = b;
      this.shiftedX = area.x + area.width - b.width - 380;
      main.setPosition(this.shiftedX, b.y);
    }
    for (const event of this.events)
      (main as NodeJS.EventEmitter).on(event, this.layout);
    const load = devUrl
      ? wc.loadURL(devUrl + "#account-filters")
      : wc.loadFile(path.join(__dirname, "../dist/index.html"), {
          hash: "account-filters",
        });
    void load
      .then(() => {
        if (wc.isDestroyed()) return;
        this.ready = true;
        this.layout();
      })
      .catch(() => {
        if (!wc.isDestroyed()) close();
      });
  }

  readonly contents = this.view.webContents;
  get embedded() {
    return this.placed === true;
  }

  private layout = () => {
    if (!this.ready || this.main.isDestroyed() || this.contents.isDestroyed())
      return;
    const b = this.main.getBounds();
    const { embedded, rect } = filterLayout(
      b,
      screen.getDisplayMatching(b).workArea,
      this.main.isMaximized() || this.main.isFullScreen(),
    );
    const changed = this.placed !== embedded;
    if (changed) {
      if (embedded) {
        this.dock?.hide();
        this.main.contentView.addChildView(this.view);
      } else {
        if (!this.dock) {
          this.dock = new BaseWindow({
            ...rect,
            show: false,
            frame: false,
            resizable: false,
            movable: false,
            skipTaskbar: true,
            parent: this.main,
            autoHideMenuBar: true,
            title: "계정 패널",
          });
          this.dock.on("close", (event) => {
            event.preventDefault();
            this.close();
          });
        }
        this.dock.contentView.addChildView(this.view);
      }
      this.placed = embedded;
    }
    if (embedded) {
      this.view.setBounds(rect);
    } else if (this.dock) {
      this.dock.setBounds(rect);
      this.view.setBounds({ ...rect, x: 0, y: 0 });
      if (!this.main.isVisible() || this.main.isMinimized()) this.dock.hide();
      else if (!this.dock.isVisible()) this.dock.showInactive();
    }
    if (changed) this.changed();
  };

  destroy() {
    this.ready = false;
    if (!this.main.isDestroyed()) {
      for (const event of this.events)
        (this.main as NodeJS.EventEmitter).off(event, this.layout);
      if (this.embedded) this.main.contentView.removeChildView(this.view);
      const b = this.main.getBounds();
      const prev = this.original;
      if (
        prev &&
        !this.main.isMaximized() &&
        !this.main.isFullScreen() &&
        b.x === this.shiftedX &&
        b.y === prev.y &&
        b.width === prev.width &&
        b.height === prev.height
      )
        this.main.setPosition(prev.x, prev.y);
    }
    if (this.dock && !this.dock.isDestroyed()) this.dock.destroy();
    if (!this.contents.isDestroyed()) this.contents.close();
  }
}
