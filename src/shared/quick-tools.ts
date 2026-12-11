export const GAME_TOOL_IDS = {
  events: "openEventNotificationsBtn",
  reservation: "openPatchReservationBtn",
  font: "openFontManagerBtn",
  repair: "openForcedRepairBtn",
} as const;

export const DEFAULT_QUICK_TOOLS = Object.values(GAME_TOOL_IDS);
