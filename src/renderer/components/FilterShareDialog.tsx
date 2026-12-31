import { useEffect, useRef, useState } from "react";

import {
  decodeFilterShare,
  encodeFilterShare,
} from "../../shared/filter-share";
import { ACTIVE_GAMES } from "../../shared/types";
import { PanelIcon } from "./AccountPanelList";

import type {
  FilterImportPreview,
  FilterImportResult,
  FilterPanelState,
  SharedFilter,
} from "../../shared/item-filters";
import type { ActiveGame } from "../../shared/types";

import "./FilterShareDialog.css";

const labels = { POE1: "PoE", POE2: "PoE 2" };
type Subscriptions = Record<ActiveGame, string[]>;

export function FilterShareDialog({
  mode,
  ids,
  state,
  onClose,
}: {
  mode: "export" | "import";
  ids: Subscriptions;
  state: FilterPanelState;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [applying, setApplying] = useState(false);
  useEffect(() => {
    const node = dialog.current!;
    node.showModal();
    return () => node.close();
  }, []);
  function close() {
    if (applying) return;
    if (mode === "import") window.filterView.cancelPreview();
    onClose();
  }
  return (
    <dialog
      ref={dialog}
      className="fp-share"
      aria-labelledby="share-title"
      onCancel={(e) => {
        e.preventDefault();
        close();
      }}
    >
      <div className="fp-share-head">
        <h2 id="share-title">
          {mode === "export" ? "구독 내보내기" : "구독 가져오기"}
        </h2>
        <button
          className="fp-icon"
          aria-label="닫기"
          disabled={applying}
          onClick={close}
        >
          <PanelIcon name="close" />
        </button>
      </div>
      {mode === "export" ? (
        <ExportFilters ids={ids} />
      ) : (
        <ImportFilters
          state={state}
          applying={applying}
          setApplying={setApplying}
          close={close}
        />
      )}
    </dialog>
  );
}

function ExportFilters({ ids }: { ids: Subscriptions }) {
  const [selected, setSelected] = useState({ POE1: true, POE2: true });
  const [status, setStatus] = useState<{ code: string; message: string }>();
  const input = useRef<HTMLTextAreaElement>(null);
  const values = ACTIVE_GAMES.flatMap((game) =>
    selected[game] ? ids[game] : [],
  );
  const code = encodeFilterShare(values);
  async function copy() {
    if (!code) return;
    try {
      await navigator.clipboard.writeText(code);
      setStatus({ code, message: "공유 코드를 복사했습니다." });
    } catch {
      input.current?.select();
      setStatus({ code, message: "Ctrl+C로 코드를 복사해 주세요." });
    }
  }
  return (
    <>
      <div className="fp-share-body">
        <div className="fp-share-games">
          {ACTIVE_GAMES.map(
            (game) =>
              ids[game].length > 0 && (
                <label key={game}>
                  <input
                    type="checkbox"
                    checked={selected[game]}
                    onChange={(e) => {
                      setSelected({ ...selected, [game]: e.target.checked });
                      setStatus(undefined);
                    }}
                  />
                  {labels[game]} · {ids[game].length}개
                </label>
              ),
          )}
        </div>
        <textarea
          aria-label="공유 코드"
          ref={input}
          readOnly
          value={code ?? ""}
          onFocus={(e) => e.target.select()}
          rows={4}
        />
        <p role="status">
          {!code
            ? values.length
              ? "공유 코드를 만들 수 없습니다."
              : "게임을 선택해 주세요."
            : status?.code === code
              ? status.message
              : "공유 코드로 구독 목록을 전달할 수 있습니다."}
        </p>
      </div>
      <footer>
        <button disabled={!code} onClick={copy}>
          <PanelIcon name="content_copy" />
          코드 복사
        </button>
      </footer>
    </>
  );
}

function SharedList({ items }: { items: SharedFilter[] }) {
  return ACTIVE_GAMES.map((game) => {
    const rows = items.filter((row) => row.game === game);
    if (!rows.length) return null;
    return (
      <section key={game}>
        <h3>
          {labels[game]} · {rows.length}개
        </h3>
        <ul>
          {rows.map((row) => (
            <li key={row.id}>
              <strong title={row.name}>{row.name}</strong>
              <small>{row.author}</small>
            </li>
          ))}
        </ul>
      </section>
    );
  });
}

function ImportFilters({
  state,
  applying,
  setApplying,
  close,
}: {
  state: FilterPanelState;
  applying: boolean;
  setApplying: (busy: boolean) => void;
  close: () => void;
}) {
  const [code, setCode] = useState("");
  const [checking, setChecking] = useState(false);
  const [error, setError] = useState("");
  const [preview, setPreview] = useState<FilterImportPreview>();
  const [result, setResult] = useState<FilterImportResult>();
  async function check() {
    if (!decodeFilterShare(code)) {
      setError("올바른 공유 코드를 입력해 주세요.");
      return;
    }
    setError("");
    setChecking(true);
    try {
      const plan = await window.filterView.previewImport(code);
      if (!plan) throw new Error();
      setPreview(plan);
    } catch {
      setError("목록을 확인하지 못했습니다. 다시 시도해 주세요.");
    } finally {
      setChecking(false);
    }
  }
  async function apply() {
    if (!preview || applying) return;
    setApplying(true);
    try {
      const response = await window.filterView.applyImport(preview.token);
      if (!response) throw new Error();
      setResult(response);
    } catch {
      setPreview(undefined);
      setError("구독 결과를 확인하지 못했습니다. 목록을 다시 확인해 주세요.");
    } finally {
      setApplying(false);
    }
  }
  if (result)
    return (
      <>
        <div className="fp-share-body">
          <p role="status">
            {result.failed
              ? "구독 도중 중단되었습니다."
              : result.added.length
                ? "구독을 추가했습니다."
                : "새로 추가된 필터가 없습니다."}
          </p>
          <SharedList items={result.added} />
        </div>
        <footer>
          <button onClick={close}>확인</button>
        </footer>
      </>
    );
  if (preview)
    return (
      <>
        <div className="fp-share-body">
          <p>
            {preview.additions.length
              ? "기존 구독은 유지됩니다."
              : "추가할 필터가 없습니다."}
          </p>
          <SharedList items={preview.additions} />
          {preview.existing > 0 && <p>이미 구독 중 {preview.existing}개</p>}
          {preview.unavailable.length > 0 && (
            <details>
              <summary>확인 불가 {preview.unavailable.length}개</summary>
              {preview.unavailable.join(", ")}
            </details>
          )}
        </div>
        <footer>
          <button
            disabled={applying}
            onClick={() => {
              window.filterView.cancelPreview();
              setPreview(undefined);
            }}
          >
            이전
          </button>
          {preview.additions.length > 0 ? (
            <button disabled={applying || state.refreshing} onClick={apply}>
              {applying
                ? "구독 중 " +
                  (state.importProgress?.current ?? 1) +
                  "/" +
                  preview.additions.length
                : preview.additions.length + "개 구독"}
            </button>
          ) : (
            <button onClick={close}>닫기</button>
          )}
        </footer>
      </>
    );
  return (
    <>
      <div className="fp-share-body">
        <textarea
          aria-label="공유 코드"
          placeholder="공유 코드를 붙여넣으세요"
          disabled={checking}
          spellCheck={false}
          value={code}
          onChange={(e) => {
            setCode(e.target.value);
            setError("");
          }}
          rows={4}
        />
        {error ? (
          <p role="alert">{error}</p>
        ) : (
          <p>PoE와 PoE 2 필터를 함께 가져올 수 있습니다.</p>
        )}
      </div>
      <footer>
        <button
          disabled={checking || state.refreshing || !code.trim()}
          onClick={check}
        >
          {checking ? "확인 중…" : "목록 확인"}
        </button>
      </footer>
    </>
  );
}
