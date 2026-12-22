import { useRef, useState, type ReactNode } from "react";

import { visibleSelection } from "../../../shared/game-visibility";
import { DEFAULT_QUICK_TOOLS } from "../../../shared/quick-tools";
import {
  defaultWebShortcuts,
  shortcutNames,
  shortcutTarget,
  type WebShortcut,
} from "../../../shared/web-shortcuts";
import {
  settingsTree,
  type QuickTool,
  type SettingsTarget,
} from "../../settings/quick-tools";
import { ToolDialog } from "../ui/ToolDialog";
import { useCoveredDialogFocus } from "../ui/useCoveredDialogFocus";
import { WebShortcutIcon } from "../WebShortcutIcon";
import { WebShortcutDialog } from "./WebShortcutDialog";

import type { ServiceChannel, ActiveGame } from "../../../shared/types";
import "./QuickToolsModal.css";

interface Props {
  tools: QuickTool[];
  shortcuts?: WebShortcut[];
  service?: ServiceChannel;
  game?: ActiveGame;
  onSave: (ids: string[], entries?: WebShortcut[]) => Promise<void>;
  onClose: () => void;
}

const glyph = (name: string) => (
  <span className="material-symbols-outlined" aria-hidden="true">
    {name}
  </span>
);

type Target = Pick<SettingsTarget, "id" | "label">;
type Child =
  { mode: "edit"; item?: WebShortcut } | { mode: "delete"; item: WebShortcut };
const defaults = defaultWebShortcuts();
export function QuickToolsModal({
  tools,
  shortcuts = defaults,
  service = "Kakao Games",
  game = "POE1",
  onSave,
  onClose,
}: Props) {
  const [child, setChild] = useState<Child>();
  const focus = useCoveredDialogFocus(true, !!child);
  const missing = defaults.filter(
    (x) => !shortcuts.some((item) => item.id === x.id),
  );
  const [expanded, setExpanded] = useState(() => new Set<string>());
  const [selection, setSelection] = useState<string | undefined>(tools[0]?.id);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const ids = tools.map((tool) => tool.id);
  const selected = selection && ids.includes(selection) ? selection : ids[0];
  const index = ids.indexOf(selected);
  const selectedWeb = shortcuts.find((item) => item.id === selected);
  const edit = (item?: WebShortcut) => {
    if (!pending.current) {
      setNotice("");
      setChild({ mode: "edit", item });
    }
  };
  const exitChild = () => {
    if (!pending.current) {
      setNotice("");
      setChild(undefined);
    }
  };

  async function save(
    next: string[],
    nextSelection: string | undefined,
    message: string,
    entries?: WebShortcut[],
  ) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setNotice("");
    try {
      if (entries) await onSave(next, entries);
      else await onSave(next);
      setChild(undefined);
      setSelection(nextSelection);
      setNotice(message);
    } catch {
      setNotice("목록을 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  function saveShortcut(item: WebShortcut, pinNow: boolean) {
    const exists = shortcuts.some((x) => x.id === item.id);
    const entries = exists
      ? shortcuts.map((x) => (x.id === item.id ? item : x))
      : [...shortcuts, item];
    const next = pinNow && !ids.includes(item.id) ? [...ids, item.id] : ids;
    void save(
      next,
      next.includes(item.id) ? item.id : selected,
      "웹 바로가기를 저장했습니다.",
      entries,
    );
  }
  function toggle(target: Target) {
    const at = ids.indexOf(target.id);
    if (at === -1)
      return void save(
        [...ids, target.id],
        target.id,
        target.label + " 추가됨",
      );
    const next = ids.filter((id) => id !== target.id);
    void save(
      next,
      selected === target.id ? next[Math.min(at, next.length - 1)] : selected,
      target.label + " 제거됨",
    );
  }
  function move(delta: number) {
    const to = index + delta;
    if (index < 0 || to < 0 || to >= ids.length) return;
    const next = [...ids];
    [next[index], next[to]] = [next[to], next[index]];
    void save(next, selected, `${tools[index].label} · ${to + 1}번째`);
  }
  function pin(target: Target) {
    const pinned = ids.includes(target.id);
    const web = target.id.startsWith("web:");
    const label =
      target.label +
      (web
        ? pinned
          ? " 메인에서 빼기"
          : " 메인에 추가"
        : pinned
          ? " 고정 해제"
          : " 고정");
    return (
      <button
        className="quick-tools-pin"
        type="button"
        title={label}
        aria-label={label}
        aria-pressed={pinned}
        aria-disabled={saving}
        onClick={() => toggle(target)}
      >
        {glyph(pinned ? (web ? "remove" : "check") : "add")}
      </button>
    );
  }

  function branch(target: SettingsTarget, children: () => ReactNode) {
    const open = expanded.has(target.id);
    return (
      <li key={target.id}>
        <div className="quick-tools-tree-row">
          <button
            type="button"
            className="quick-tools-branch"
            aria-expanded={open}
            onClick={() =>
              setExpanded((current) => {
                const next = new Set(current);
                if (next.has(target.id)) next.delete(target.id);
                else next.add(target.id);
                return next;
              })
            }
          >
            {glyph(open ? "expand_more" : "chevron_right")}
            {target.label}
          </button>
          {pin(target)}
        </div>
        {open && <ul aria-label={target.label}>{children()}</ul>}
      </li>
    );
  }

  return (
    <>
      <div {...focus} hidden={!!child} inert={!!child}>
        <ToolDialog
          name="quick-tools"
          title="빠른 도구 목록 편집"
          icon="edit_note"
          initialFocus=".quick-tools-branch"
          busy={saving}
          onClose={() => {
            if (!pending.current) onClose();
          }}
        >
          <div className="quick-tools-columns">
            <section
              className="quick-tools-source"
              aria-labelledby="quick-tools-catalog-title"
            >
              <h3 id="quick-tools-catalog-title">설정 목차</h3>
              <ul
                className="quick-tools-tree custom-scrollbar"
                aria-labelledby="quick-tools-catalog-title"
              >
                {settingsTree.map(({ target, sections }) =>
                  branch(target, () =>
                    sections.map(({ target: section, options }) =>
                      branch(section, () =>
                        options.map((option) => (
                          <li className="quick-tools-option" key={option.id}>
                            <span>{option.label}</span>
                            {pin(option)}
                          </li>
                        )),
                      ),
                    ),
                  ),
                )}
              </ul>
              <div className="quick-tools-order-header web-catalog-header">
                <h3>
                  웹 바로가기 <span>{shortcuts.length}개</span>
                </h3>
                <button
                  type="button"
                  className="setting-btn default"
                  onClick={() => edit()}
                  disabled={saving}
                >
                  {glyph("add")}새로 만들기
                </button>
              </div>
              <ul
                className="web-catalog custom-scrollbar"
                aria-label="웹 바로가기"
              >
                {shortcuts.map((item) => {
                  const name = shortcutNames(item);
                  const target = shortcutTarget(
                    item,
                    visibleSelection(item.games, game),
                    service,
                  );
                  return (
                    <li key={item.id}>
                      <button
                        type="button"
                        className="web-catalog-name"
                        onClick={() => edit(item)}
                        disabled={saving}
                      >
                        <WebShortcutIcon
                          icon={item.siteIcon ? target.icon : undefined}
                        />
                        <span>
                          {name}
                          <small>
                            {item.games === "both"
                              ? "PoE 1 · PoE 2"
                              : item.games === "POE1"
                                ? "PoE 1"
                                : "PoE 2"}
                          </small>
                        </span>
                      </button>
                      <button
                        type="button"
                        className="quick-tools-pin"
                        title="수정"
                        aria-label={name + " 수정"}
                        onClick={() => edit(item)}
                        disabled={saving}
                      >
                        {glyph("edit")}
                      </button>
                      <button
                        type="button"
                        className="quick-tools-pin web-delete"
                        title="삭제"
                        aria-label={name + " 삭제"}
                        onClick={() => {
                          setNotice("");
                          setChild({ mode: "delete", item });
                        }}
                        disabled={saving}
                      >
                        {glyph("delete")}
                      </button>
                      {pin({ id: item.id, label: name })}
                    </li>
                  );
                })}
                {missing.length > 0 && (
                  <li>
                    <button
                      type="button"
                      className="web-restore"
                      disabled={saving}
                      onClick={() =>
                        void save(
                          ids,
                          selected,
                          "기본 바로가기를 복원했습니다.",
                          [...shortcuts, ...missing],
                        )
                      }
                    >
                      {glyph("restart_alt")}삭제한 기본 바로가기 복원
                    </button>
                  </li>
                )}
              </ul>
            </section>
            <section
              className="quick-tools-order"
              aria-labelledby="quick-tools-order-title"
            >
              <div className="quick-tools-order-header">
                <h3 id="quick-tools-order-title">메인에 표시할 도구</h3>
                <span>{tools.length}개</span>
              </div>
              <ol className="quick-tools-list custom-scrollbar">
                {tools.map((tool) => (
                  <li key={tool.id}>
                    <button
                      type="button"
                      aria-pressed={selected === tool.id}
                      onClick={() => setSelection(tool.id)}
                    >
                      {tool.kind === "web" ? (
                        <WebShortcutIcon icon={tool.siteIcon} />
                      ) : (
                        glyph(tool.icon)
                      )}
                      <span>
                        <strong>
                          {tool.menuLabel}
                          {tool.kind === "web" && (
                            <span className="web-games-label">
                              {tool.games}
                            </span>
                          )}
                        </strong>
                        <small>{tool.path}</small>
                      </span>
                    </button>
                  </li>
                ))}
              </ol>
              {!tools.length && (
                <p className="quick-tools-empty">
                  왼쪽에서 바로가기를 추가하세요.
                </p>
              )}
              <div className="quick-tools-order-actions">
                <button
                  className="setting-btn default"
                  type="button"
                  aria-label="선택한 도구 위로 이동"
                  title="위로 이동"
                  aria-disabled={saving || index <= 0}
                  onClick={() => move(-1)}
                >
                  {glyph("arrow_upward")}
                </button>
                <button
                  className="setting-btn default"
                  type="button"
                  aria-label="선택한 도구 아래로 이동"
                  title="아래로 이동"
                  aria-disabled={
                    saving || index < 0 || index === ids.length - 1
                  }
                  onClick={() => move(1)}
                >
                  {glyph("arrow_downward")}
                </button>
                {selectedWeb && (
                  <button
                    type="button"
                    className="setting-btn default"
                    disabled={saving}
                    onClick={() => edit(selectedWeb)}
                  >
                    {glyph("edit")}수정
                  </button>
                )}
                <button
                  className="setting-btn default"
                  type="button"
                  aria-disabled={saving || index < 0}
                  onClick={() => {
                    if (index >= 0) toggle(tools[index]);
                  }}
                >
                  {glyph("remove")}
                  {selectedWeb ? "메인에서 빼기" : "제거"}
                </button>
              </div>
            </section>
          </div>
          <footer className="quick-tools-footer">
            <button
              className="setting-btn default"
              type="button"
              aria-disabled={saving}
              onClick={() =>
                void save(
                  [...DEFAULT_QUICK_TOOLS],
                  DEFAULT_QUICK_TOOLS[0],
                  "기본 목록을 복원했습니다.",
                )
              }
            >
              {glyph("restart_alt")}기본 목록 복원
            </button>
            <span role="status" aria-live="polite">
              {saving
                ? "저장 중…"
                : notice || "기본 목록을 복원해도 웹 바로가기는 남습니다."}
            </span>
          </footer>
        </ToolDialog>
      </div>
      {child?.mode === "edit" && (
        <WebShortcutDialog
          item={child.item}
          service={service}
          onSave={saveShortcut}
          onClose={exitChild}
          busy={saving}
          error={notice}
        />
      )}
      {child?.mode === "delete" && (
        <ToolDialog
          name="remove-shortcut"
          icon="delete"
          title="웹 바로가기 삭제"
          busy={saving}
          initialFocus=".setting-btn.default"
          onClose={exitChild}
        >
          <div className="web-delete-info">
            <p>‘{shortcutNames(child.item)}’ 바로가기를 삭제할까요?</p>
            {ids.includes(child.item.id) && (
              <p>웹 바로가기 목록과 메인 화면에서 모두 사라집니다.</p>
            )}
            {notice && <p role="alert">{notice}</p>}
          </div>
          <footer className="quick-tools-footer">
            <button
              className="setting-btn default"
              type="button"
              disabled={saving}
              onClick={exitChild}
            >
              취소
            </button>
            <button
              className="setting-btn danger"
              type="button"
              disabled={saving}
              onClick={() =>
                void save(
                  ids.filter((id) => id !== child.item.id),
                  selected,
                  "웹 바로가기를 삭제했습니다.",
                  shortcuts.filter((x) => x.id !== child.item.id),
                )
              }
            >
              삭제
            </button>
          </footer>
        </ToolDialog>
      )}
    </>
  );
}
