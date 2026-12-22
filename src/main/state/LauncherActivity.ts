// Count overlapping repairs, restores and reservation checks across instances.
let activePatches = 0;
let lastActivity = performance.now();

export function noteLauncherActivity() {
  lastActivity = performance.now();
}

export function beginPatchActivity() {
  activePatches++;
  return () => {
    activePatches--;
    noteLauncherActivity();
  };
}

export function hasBeenIdleFor(milliseconds: number) {
  return performance.now() - lastActivity >= milliseconds;
}

export function hasActivePatches() {
  return activePatches > 0;
}
