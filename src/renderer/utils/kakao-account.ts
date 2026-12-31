import type { AccountUpdateData } from "../../shared/types";

export const kakaoLogoutConfirmation = {
  title: "로그아웃 확인",
  message:
    "카카오게임즈에서 로그아웃할까요? 이 PC에 저장된 로그인 정보는 유지됩니다.",
  confirmText: "로그아웃",
  variant: "danger",
} as const;

export function kakaoAccountAction(data: AccountUpdateData) {
  if (data.status === "logging-in") return "진행 중...";
  if (data.status === "logging-out") return "로그아웃 중...";
  if (data.status === "checking") return "확인 중...";
  if (data.id) return "로그아웃";
  return data.loginRequired ? "로그인" : "다시 확인";
}
