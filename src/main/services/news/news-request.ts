export const NEWS_LIST_TIMEOUT_MS = 30_000;

const RETRYABLE_HTTP = new Set([408, 429, 500, 502, 503, 504]);
const RETRYABLE_NETWORK = new Set([
  "ERR_CONNECTION_CLOSED",
  "ERR_CONNECTION_RESET",
  "ERR_CONNECTION_REFUSED",
  "ERR_CONNECTION_FAILED",
  "ERR_INTERNET_DISCONNECTED",
  "ERR_NETWORK_CHANGED",
  "ERR_NAME_NOT_RESOLVED",
  "ERR_ADDRESS_UNREACHABLE",
  "ERR_EMPTY_RESPONSE",
  "ERR_HTTP2_PROTOCOL_ERROR",
  "ECONNRESET",
  "ECONNREFUSED",
  "EAI_AGAIN",
]);

/** Both fields are safe for logs. Never forward a browser error or request URL. */
export class NewsFetchError extends Error {
  constructor(
    message: string,
    readonly retryable = false,
    readonly diagnostic = message,
  ) {
    super(message);
  }
}

export class NewsNotFoundError extends NewsFetchError {}

export function newsHttpError(
  status: number,
  detail = "",
  target: "resource" | "maintenance" = "resource",
) {
  const reason =
    status === 403 ? "접근이 거부되었습니다" : "요청이 실패했습니다";
  const Failure =
    target === "resource" && (status === 404 || status === 410)
      ? NewsNotFoundError
      : NewsFetchError;
  return new Failure(
    reason + " (HTTP " + status + ")",
    RETRYABLE_HTTP.has(status),
    "HTTP " + status + detail,
  );
}

export function newsRequestError(error: unknown, community: boolean) {
  if (error instanceof NewsFetchError) return error;
  const code =
    error instanceof Error && "code" in error ? error.code : undefined;
  if (
    (error instanceof Error && error.name === "TimeoutError") ||
    code === "ERR_TIMED_OUT" ||
    code === "ERR_CONNECTION_TIMED_OUT" ||
    code === "ETIMEDOUT"
  ) {
    return new NewsFetchError("요청 시간이 초과되었습니다.", true, "timeout");
  }
  const known = typeof code === "string" && RETRYABLE_NETWORK.has(code);
  if (!community || known) {
    return new NewsFetchError(
      "네트워크 연결에 실패했습니다.",
      true,
      known ? code : "network",
    );
  }
  return new NewsFetchError(
    "공식 커뮤니티 게시판을 불러오지 못했습니다.",
    false,
    "community read failed",
  );
}
