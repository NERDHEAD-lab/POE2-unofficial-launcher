import { useId, useState, type FormEvent } from "react";

import { isVisibleGame } from "../../../shared/game-visibility";
import {
  ACTIVE_GAMES,
  type ActiveGame,
  type ServiceChannel,
} from "../../../shared/types";
import {
  webUrl,
  type WebShortcut,
  type ShortcutCheck,
} from "../../../shared/web-shortcuts";
import {
  buildShortcut,
  createDraft,
  draftUrl,
  siteIconPng,
  type WebDraft,
} from "../../settings/web-shortcut-editor";
import { GameScopeChecks } from "../settings/GameScopeChecks";
import { CheckInput } from "../settings/items/SettingCheck";
import { RadioOption } from "../settings/items/SettingRadio";
import { ToolDialog } from "../ui/ToolDialog";
import { WebShortcutIcon } from "../WebShortcutIcon";
import "./WebShortcutDialog.css";

interface Props {
  item?: WebShortcut;
  service: ServiceChannel;
  busy: boolean;
  error: string;
  onClose: () => void;
  onSave: (entry: WebShortcut, pin: boolean) => void;
}
const label = (game: ActiveGame) => (game === "POE1" ? "PoE 1" : "PoE 2");

export function WebShortcutDialog({
  item,
  service,
  busy,
  error,
  onClose,
  onSave,
}: Props) {
  const [initial] = useState(() => createDraft(item, service));
  const [draft, setDraft] = useState(initial.draft);
  const [checks, setChecks] = useState(initial.checks);
  const [checking, setChecking] = useState(new Set<string>());
  const [splitBefore, setSplitBefore] = useState({
    name: initial.draft.separateNames,
    url: initial.draft.separateUrls,
  });
  const [pin, setPin] = useState(false);
  const [validation, setValidation] = useState("");
  const radioName = useId();
  const games = ACTIVE_GAMES.filter((g) => isVisibleGame(draft.games, g));
  const urls = games.map((g) => draftUrl(draft, g));
  const hasIcon = urls.some((url) => url && checks.get(url)?.icon);
  const pending = urls.some((url) => url && checking.has(url));

  function change(next: Partial<WebDraft>) {
    setValidation("");
    setDraft((d) => ({ ...d, ...next }));
  }
  async function check(raw: string) {
    const url = webUrl(raw);
    if (!url) {
      setValidation("https://로 시작하는 웹 주소를 입력해 주세요.");
      return;
    }
    if (checking.has(url)) return;
    setValidation("");
    setChecking((prev) => new Set(prev).add(url));
    let result: ShortcutCheck = { reached: false };
    try {
      const reply = await window.electronAPI.checkWebShortcut(url);
      result = { reached: reply.reached };
      if (reply.icon) result.icon = await siteIconPng(reply.icon);
    } catch {
      /* Address and basic icon remain usable when icon lookup fails. */
    }
    // A late result is associated only with the URL actually checked.
    setChecks((prev) =>
      new Map(prev).set(
        url,
        result.icon ? result : { ...result, icon: prev.get(url)?.icon },
      ),
    );
    setChecking((prev) => {
      const next = new Set(prev);
      next.delete(url);
      return next;
    });
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (busy || pending) return;
    const entry = buildShortcut(draft, checks, item, initial.service);
    if (typeof entry === "string") {
      setValidation(entry);
      return;
    }
    onSave(entry, pin);
  }

  function fields(kind: "name" | "url") {
    const address = kind === "url";
    const split = address ? draft.separateUrls : draft.separateNames;
    const values = address ? draft.urls : draft.names;
    const common = address ? draft.url : draft.name;
    const title = address ? "웹 주소" : "바로가기 이름";
    function toggle(checked: boolean) {
      const filled = splitBefore[kind]
        ? values
        : { POE1: common, POE2: common };
      setSplitBefore((prev) => ({ ...prev, [kind]: true }));
      const shared = common || values.POE1 || values.POE2;
      change(
        address
          ? { separateUrls: checked, urls: filled, url: shared }
          : { separateNames: checked, names: filled, name: shared },
      );
    }
    return (
      <div className="web-fields">
        <div className="web-field-title">
          <strong>{title}</strong>
          {games.length === 2 && (
            <label className="checkbox-wrapper">
              <CheckInput
                checked={split}
                onChange={(e) => toggle(e.target.checked)}
              />
              게임별로 다른 {address ? "주소" : "이름"} 사용
            </label>
          )}
        </div>
        {(split ? games : games.slice(0, 1)).map((game) => {
          const raw = split ? values[game] : common;
          const url = address ? webUrl(raw) : undefined;
          const result = url ? checks.get(url) : undefined;
          const fetching = !!url && checking.has(url);
          const prefix = split && games.length > 1 ? label(game) + " " : "";
          return (
            <div key={game}>
              <div className="web-input-row">
                {prefix && <span>{prefix}</span>}
                <input
                  type="text"
                  className="setting-input"
                  aria-label={prefix + title}
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={address ? 4096 : 48}
                  placeholder={
                    address
                      ? "https://"
                      : game === "POE2" && split
                        ? "예: PoE2 Ninja"
                        : "예: PoE Ninja"
                  }
                  value={raw}
                  onChange={(e) => {
                    const text = e.target.value;
                    if (!split)
                      change(address ? { url: text } : { name: text });
                    else
                      change(
                        address
                          ? { urls: { ...values, [game]: text } }
                          : { names: { ...values, [game]: text } },
                      );
                  }}
                />
                {address && (
                  <button
                    type="button"
                    className="setting-btn default"
                    disabled={fetching}
                    aria-label={prefix + "주소 확인"}
                    onClick={() => void check(raw)}
                  >
                    {fetching
                      ? "확인 중…"
                      : result?.reached
                        ? "확인 완료"
                        : "주소 확인"}
                  </button>
                )}
              </div>
              {result?.reached === false && (
                <p className="web-hint" role="status">
                  사이트 응답을 확인하지 못했습니다. 주소는 저장할 수 있습니다.
                </p>
              )}
              {result?.reached && !result.icon && (
                <p className="web-hint" role="status">
                  사이트 아이콘이 없어 기본 아이콘을 사용합니다.
                </p>
              )}
            </div>
          );
        })}
      </div>
    );
  }
  return (
    <ToolDialog
      name="web-shortcut"
      title={item ? "웹 바로가기 수정" : "웹 바로가기 추가"}
      icon="language"
      initialFocus=".setting-input"
      busy={busy}
      onClose={onClose}
    >
      <form onSubmit={submit}>
        <fieldset className="web-form-body custom-scrollbar" disabled={busy}>
          <div className="web-options">
            <strong>표시할 게임</strong>
            <GameScopeChecks
              value={draft.games}
              onChange={(games) => change({ games })}
            />
          </div>
          {fields("name")}
          {fields("url")}
          <div>
            <div className="web-options">
              <strong>아이콘</strong>
              <RadioOption
                name={radioName}
                checked={!draft.siteIcon || !hasIcon}
                onChange={() => change({ siteIcon: false })}
              >
                <WebShortcutIcon />
                기본 아이콘
              </RadioOption>
              <RadioOption
                name={radioName}
                checked={draft.siteIcon && hasIcon}
                disabled={!hasIcon}
                onChange={() => change({ siteIcon: true })}
              >
                사이트 아이콘
              </RadioOption>
            </div>
            {hasIcon ? (
              <div className="web-site-icons">
                {games.map((game, i) => {
                  const url = urls[i];
                  const icon = url ? checks.get(url)?.icon : undefined;
                  return (
                    <span key={game}>
                      <WebShortcutIcon icon={icon} />
                      {label(game)}
                      {!icon ? " · 기본" : ""}
                    </span>
                  );
                })}
              </div>
            ) : (
              <p className="web-hint">
                주소를 확인하면 사이트 아이콘을 선택할 수 있습니다.
              </p>
            )}
          </div>
          {!item && (
            <label className="checkbox-wrapper">
              <CheckInput
                checked={pin}
                onChange={(e) => setPin(e.target.checked)}
              />
              메인에도 바로 추가
            </label>
          )}
          {(validation || error) && (
            <div role="alert">{validation || error}</div>
          )}
        </fieldset>
        <footer>
          <button
            type="button"
            className="setting-btn default"
            onClick={onClose}
            disabled={busy}
          >
            취소
          </button>
          <button
            className="setting-btn primary"
            type="submit"
            disabled={busy || pending}
          >
            저장
          </button>
        </footer>
      </form>
    </ToolDialog>
  );
}
