import { useRef, useState } from "react";

import { DEFAULT_QUICK_TOOLS } from "../../../shared/quick-tools";
import {
  settingsTree,
  type QuickTool,
  type SettingsTarget,
} from "../../settings/quick-tools";
import { ToolDialog } from "../ui/ToolDialog";
import "./QuickToolsModal.css";

interface Props {
  tools: QuickTool[];
  onSave: (ids: string[]) => Promise<void>;
  onClose: () => void;
}

const glyph = (name: string) => (
  <span className="material-symbols-outlined" aria-hidden="true">
    {name}
  </span>
);

export function QuickToolsModal({ tools, onSave, onClose }: Props) {
  const [pageId, setPageId] = useState(settingsTree[0].target.id);
  const [expanded, setExpanded] = useState(
    () =>
      new Set(
        settingsTree.flatMap(({ sections }) =>
          sections.slice(0, 1).map(({ target }) => target.id),
        ),
      ),
  );
  const [selection, setSelection] = useState<string | undefined>(tools[0]?.id);
  const [notice, setNotice] = useState("");
  const [saving, setSaving] = useState(false);
  const pending = useRef(false);
  const page = settingsTree.find((p) => p.target.id === pageId)!;
  const ids = tools.map((tool) => tool.id);
  const selected = selection && ids.includes(selection) ? selection : ids[0];
  const index = ids.indexOf(selected);

  async function save(
    next: string[],
    nextSelection: string | undefined,
    message: string,
  ) {
    if (pending.current) return;
    pending.current = true;
    setSaving(true);
    setNotice("");
    try {
      await onSave(next);
      setSelection(nextSelection);
      setNotice(message);
    } catch {
      setNotice("목록을 저장하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      pending.current = false;
      setSaving(false);
    }
  }
  function toggle(target: SettingsTarget) {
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
  function pin(target: SettingsTarget) {
    const pinned = ids.includes(target.id);
    const label = target.label + (pinned ? " 고정 해제" : " 고정");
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
        {glyph(pinned ? "keep" : "add")}
      </button>
    );
  }

  return (
    <ToolDialog
      name="quick-tools"
      title="빠른 도구 목록 편집"
      icon="edit_note"
      initialFocus="select"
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
          <div className="quick-tools-page">
            <select
              className="custom-select-header"
              aria-label="설정 목차"
              value={pageId}
              onChange={(e) => setPageId(e.target.value)}
            >
              {settingsTree.map((p) => (
                <option key={p.target.id} value={p.target.id}>
                  {p.target.label}
                </option>
              ))}
            </select>
            {pin(page.target)}
          </div>
          <div className="quick-tools-tree custom-scrollbar">
            {page.sections.map(({ target, options }) => {
              const open = expanded.has(target.id);
              return (
                <div className="quick-tools-group" key={target.id}>
                  <div className="quick-tools-tree-row">
                    <button
                      type="button"
                      className="quick-tools-branch"
                      aria-expanded={open}
                      onClick={() =>
                        setExpanded((current) => {
                          const next = new Set(current);
                          if (open) next.delete(target.id);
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
                  {open && (
                    <ul>
                      {options.map((option) => (
                        <li key={option.id}>
                          <span>{option.label}</span>
                          {pin(option)}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              );
            })}
          </div>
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
                  {glyph(tool.icon)}
                  <span>
                    <strong>{tool.menuLabel}</strong>
                    <small>{tool.path}</small>
                  </span>
                </button>
              </li>
            ))}
          </ol>
          {!tools.length && (
            <p className="quick-tools-empty">왼쪽에서 바로가기를 추가하세요.</p>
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
              aria-disabled={saving || index < 0 || index === ids.length - 1}
              onClick={() => move(1)}
            >
              {glyph("arrow_downward")}
            </button>
            <button
              className="setting-btn default"
              type="button"
              aria-disabled={saving || index < 0}
              onClick={() => {
                if (index >= 0) toggle(tools[index]);
              }}
            >
              {glyph("close")}제거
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
          {saving ? "저장 중…" : notice}
        </span>
      </footer>
    </ToolDialog>
  );
}
