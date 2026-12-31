import motions from "./motions.json";

export const clips = { ...motions.clips, ...motions.armed.clips };
const inputWindow = 160;
const lightOnInterval = 2100,
  lightOffInterval = 127.5;
const shortHop = 150;
const landDelay = 70,
  diveLandDelay = 100;
type Command = "KeyC" | "KeyX" | "CX" | "backstep";
const blinkTravel = 105;
const blinkWindup = 65,
  backDistance = 49;
// 창을 거둔 뒤 한 박자 쉬고, 돌진 당시의 경로를 따라 후속타가 번진다.
const blastAt = clips.blink.duration - blinkWindup + 160;
export const blastSweep = 250,
  blastLife = 280;
type Point = { x: number; ground: number };
type Wake = { start: number; end: number; ground: number; age: number };
const strides = { hit1: 8, hit2: 9, hit3: 12, kick: 6 };
const spearStrides = { hit1: 16, hit2: 18, hit3: 26 };
export const fallTravel = 210,
  fallImpact = 140;
type FallingSpear = {
  startX: number;
  startY: number;
  endX: number;
  ground: number;
  age: number;
};

export type Motion = keyof typeof clips | "entry" | "standUp";
export const clamp = (n: number, a = 0, b = 1) => Math.min(b, Math.max(a, n));
export const bindings = [
  "ArrowLeft",
  "ArrowUp",
  "ArrowDown",
  "ArrowRight",
  "KeyX",
  "KeyZ",
  "KeyC",
];

// 화면의 세로 좌표 중 바닥 위 깊이와 점프 높이는 별도로 계산한다.
export function createActor(
  width: number,
  height: number,
  scale: number,
  reduced: boolean,
  random = Math.random,
) {
  let mode: Motion = reduced ? "idle" : "entry",
    elapsed = 0,
    dir = 1,
    x = 0,
    depth = 0.93,
    jumpV = 0,
    airY = 0;
  const bound = Math.max(0, width * 0.5 - Math.min(width * 0.34, scale * 40));
  const floorY = () => Math.round(depth * height);
  // 첫 착지 지점을 비워 두고, 이동 가능한 바닥 양쪽에서 시작한다.
  let spear: Point | null = {
    x: (random() < 0.5 ? -1 : 1) * bound * (0.32 + 0.62 * random()),
    ground: Math.round(height * (0.74 + 0.19 * random())),
  };
  let crouching = false;
  const wakes: Wake[] = [];
  const falls: FallingSpear[] = [];
  const impactX = () =>
    clamp(x + dir * 58 * scale, -width / 2 + 5 * scale, width / 2 - 5 * scale);
  let backStart = 0;
  let lights = 0,
    secondLift = 0,
    secondPeak = 0;
  const clearance = () =>
    Math.max(22, Math.round(depth * height) - 52 * scale - 254);
  let diveHeight = 0,
    diveDuration = 0,
    diveStartX = 0;
  function elevation() {
    if (mode === "backstep") {
      const flight = (elapsed / clips.backstep.duration - 0.1) / 0.72;
      return flight > 0 && flight < 1
        ? Math.sin(Math.PI * flight) * 11 * scale
        : 0;
    }
    if (mode === "dive") return diveHeight * (1 - plungeProgress());
    if (mode === "doubleJump" || mode === "runDoubleJump") {
      // 2단 점프는 현재 높이에서 다시 솟은 뒤 지면까지 하나의 포물선을 그린다.
      const t = clamp(elapsed / clips[mode].duration);
      const distance =
        Math.sqrt(secondPeak - secondLift) * (1 - t) -
        Math.sqrt(secondPeak) * t;
      return Math.max(
        0,
        Math.min(clearance(), secondPeak - distance * distance),
      );
    }
    if (mode !== "jump" && mode !== "runJump") return 0;
    const flight = clamp((elapsed - 90) / (clips[mode].duration - 90));
    const peak = (mode === "runJump" ? 79 : 62) * scale;
    return 4 * flight * (1 - flight) * Math.min(peak, clearance());
  }
  // 수그리는 몇 프레임 뒤 발을 뻗으면서 같은 기울기로 이동한다.
  function plungeProgress() {
    const t = clamp((elapsed / diveDuration - 0.12) / 0.88);
    return t * (0.62 + 0.38 * t);
  }
  const held = new Set<string>();
  let lastDir = 0,
    lastTap = -Infinity,
    sprint = 0,
    queued = 0;
  const axis = () =>
    Number(held.has("ArrowRight")) - Number(held.has("ArrowLeft"));
  const plane = () =>
    Number(held.has("ArrowDown")) - Number(held.has("ArrowUp"));
  function front(d: number) {
    depth = clamp(d, 0.716, 0.956);
  }
  // 연타 중에도 각 타격이 시작될 때의 방향만 읽는다.
  let strideX = 0,
    strideY = 0;
  function state(next: Motion) {
    if (
      next === "hit1" ||
      next === "hit2" ||
      next === "hit3" ||
      next === "kick"
    ) {
      const dx = axis(),
        dy = plane();
      const reach =
        spear || next === "kick" ? strides[next] : spearStrides[next];
      const step = (scale * reach) / (Math.hypot(dx, dy) || 1);
      strideX = dx * step;
      strideY = dy * step * 0.8;
      if (dx) dir = dx;
    }
    mode = next;
    elapsed = 0;
  }
  function clearDash() {
    sprint = 0;
    lastDir = 0;
    lastTap = -1e6;
  }
  function low() {
    return mode === "crouch" || mode === "crouchIn" || mode.startsWith("low");
  }
  function lowMove() {
    clearDash();
    const d = axis(),
      v = plane();
    if (d) dir = d;
    const next = d
      ? "lowWalk"
      : v < 0
        ? "lowAway"
        : v > 0
          ? "lowToward"
          : "crouch";
    if (mode !== next) state(next);
  }
  function move() {
    if (crouching) {
      clearDash();
      if (mode === "crouchIn") return;
      if (low() || mode === "kick" || mode === "tackle") lowMove();
      else state("crouchIn");
      return;
    }
    const d = axis();
    if (d) {
      dir = d;
      const next = sprint === d ? "run" : "walk";
      if (mode !== next) state(next);
    } else if (plane()) {
      const to = plane() < 0 ? "away" : "toward";
      if (mode !== to) state(to);
    } else if (low()) state("standUp");
    else state("idle");
  }

  let airAttack = false;
  let pending: Command | null = null;
  const firstJump = () => mode === "jump" || mode === "runJump";
  const secondJump = () => mode === "doubleJump" || mode === "runDoubleJump";
  const landing = () =>
    mode === "jumpLand" || mode === "runLand" || mode === "diveLand";
  function clipDuration() {
    if (mode === "entry") return 548;
    if (mode === "dive") return diveDuration;
    return clips[mode === "standUp" ? "crouchIn" : mode].duration;
  }
  const recovering = () =>
    landing() ||
    mode === "blink" ||
    mode === "backstep" ||
    mode === "moonwalk" ||
    mode === "recoil" ||
    mode === "kick" ||
    mode === "tackle" ||
    mode === "dive" ||
    mode.startsWith("hit");
  function dive() {
    airAttack = false;
    diveHeight = elevation();
    diveStartX = x;
    diveDuration = 145 + (diveHeight / scale) * 2.4;
    dir = axis() || dir;
    clearDash();
    state("dive");
  }
  function groundAction(command: Command) {
    if (command === "backstep") {
      backStart = x;
      clearDash();
      state(spear ? "backstep" : "moonwalk");
    } else if (command !== "KeyX") {
      jumpV = (mode === "run" ? 160 : mode === "walk" ? 48 : 0) * dir;
      airY = plane() * 30;
      airAttack = command === "CX";
      state(mode === "run" ? "runJump" : "jump");
    } else if (crouching || low()) {
      sprint = 0;
      state("kick");
    } else if (mode === "run") {
      sprint = 0;
      if (spear) state("tackle");
      else {
        wakes.push({
          start: x,
          end: dir * bound,
          ground: floorY(),
          age: -blinkWindup,
        });
        state("blink");
      }
    } else {
      queued = 0;
      state("hit1");
    }
  }
  function press(k: "KeyC" | "KeyX") {
    // 점프 직후 누른 X는 발이 바닥에서 충분히 떨어지는 첫 순간에 딱 한 번 발동한다.
    if (airAttack) return;
    if (mode === "backstep" || mode === "moonwalk") {
      if (k === "KeyX") {
        if (mode === "moonwalk") {
          backStart = x;
          state("recoil");
        } else if (elapsed < 90) airAttack = true;
        else if (elevation() > 0) dive();
      }
      return;
    }
    if (firstJump() && k === "KeyC") {
      secondLift = elevation();
      secondPeak = Math.min(
        clearance(),
        secondLift + scale * (mode === "runJump" ? 61 : 52),
      );
      state(mode === "runJump" ? "runDoubleJump" : "doubleJump");
      return;
    }
    if ((firstJump() || secondJump()) && k === "KeyX" && !pending) {
      if (firstJump() && elapsed < shortHop) airAttack = true;
      else dive();
      return;
    }
    if ((mode === "hit1" || mode === "hit2") && k === "KeyX" && !pending) {
      queued = Math.min(3 - Number(mode[3]), queued + 1);
      return;
    }
    const command =
      k === "KeyC" && plane() > 0 && !secondJump() && mode !== "dive"
        ? "backstep"
        : k;
    if (recovering() || secondJump()) {
      // 별도 동작을 여러 개 쌓지 않고, 마지막 입력 하나 또는 C→X만 보관한다.
      // 공중 동작은 착지 충격까지, 지상 공격은 남은 후딜레이까지 포함해 판정한다.
      const afterLanding =
        mode === "dive" ? diveLandDelay : secondJump() ? landDelay : 0;
      if (
        queued > 0 ||
        (!landing() && clipDuration() - elapsed + afterLanding > inputWindow)
      )
        return;
      if (pending === "KeyC" && k === "KeyX") pending = "CX";
      else if (pending !== "CX") pending = command;
      return;
    }
    groundAction(command);
  }
  function consumeInput() {
    if (airAttack && elapsed >= (mode === "backstep" ? 90 : shortHop)) {
      dive();
      return;
    }
    if (!pending) return;

    if (landing()) {
      // 착지의 충격 프레임은 보이고, 남은 복귀 동작은 새 입력으로 이어간다.
      if (elapsed < (mode === "diveLand" ? diveLandDelay : landDelay)) return;
      move();
    } else if (recovering() || firstJump() || secondJump()) return;
    const command = pending;
    pending = null;
    groundAction(command);
  }

  function inReach() {
    return (
      spear !== null &&
      Math.abs(spear.x - x) <= 30 * scale &&
      Math.abs(spear.ground - floorY()) <= 16 * scale
    );
  }
  function canInteract() {
    return (
      !recovering() &&
      !firstJump() &&
      !secondJump() &&
      mode !== "entry" &&
      mode !== "fall" &&
      mode !== "land"
    );
  }
  function key(k: string, down: boolean, time = performance.now()) {
    if (["entry", "fall", "land"].includes(mode) || down === held.has(k))
      return;
    if (down) held.add(k);
    else held.delete(k);
    if (k === "KeyC" || k === "KeyX") {
      if (down) press(k);
      return;
    }
    // 누른 순간에 한 번만 결정한다. 주운 채 Z를 계속 눌러도 다시 버리지 않는다.
    if (k === "KeyZ") {
      if (down && canInteract() && (!spear || inReach())) {
        spear = spear
          ? null
          : {
              x: clamp(x + dir * 24 * scale, -bound, bound),
              ground: floorY(),
            };
        move();
        return;
      }
      if (!down && !crouching) return;
      crouching = down && !!spear;
    }
    const d = k === "ArrowLeft" ? -1 : k === "ArrowRight" ? 1 : 0;
    if (k === "KeyZ" || crouching || low() || mode === "kick") clearDash();
    else if (down && d) {
      sprint = lastDir === d && time - lastTap <= 255 ? d : 0;
      lastDir = d;
      lastTap = time;
    } else if (sprint === d) sprint = 0;
    if (!recovering() && !firstJump() && !secondJump()) move();
  }
  function tick(dt: number) {
    elapsed += dt;
    for (let i = falls.length - 1; i >= 0; i--) {
      falls[i].age += dt;
      if (falls[i].age >= fallTravel + fallImpact) falls.splice(i, 1);
    }
    for (const path of wakes) path.age += dt;
    if (wakes.length && wakes[0].age >= blastAt + blastSweep + blastLife)
      wakes.shift();
    const wake = wakes.at(-1);
    lights = clamp(
      lights +
        (mode === "dance" ? dt / lightOnInterval : -dt / lightOffInterval),
      0,
      4.45,
    );
    if (mode === "entry") {
      if (elapsed >= clipDuration()) state("fall");
      return;
    }
    if (mode === "idle") {
      if (elapsed >= 10000 && !reduced) state("groove");
      return;
    } else if (mode.startsWith("low")) {
      const d = mode === "lowWalk" ? dir : 0,
        v = plane();
      const dist = ((20 * scale * dt) / 1000) * (v && d ? Math.SQRT1_2 : 1);
      x += d * dist;
      if (v) front(depth + (v * dist * 0.8) / height);
    } else if (mode === "away" || mode === "toward") {
      front(depth + ((mode === "away" ? -1 : 1) * scale * dt * 0.038) / height);
    } else if (mode === "walk" || mode === "run") {
      const run = mode === "run",
        v = plane(),
        dist =
          (((run ? 160 : 33.75) * scale * dt) / 1000) * (v ? Math.SQRT1_2 : 1);
      x += dir * dist;
      if (v) front(depth + (v * dist * 0.8) / height);
    } else if (
      mode === "jump" ||
      mode === "runJump" ||
      mode === "doubleJump" ||
      mode === "runDoubleJump"
    ) {
      const d = axis();
      if (mode === "runJump" || mode === "runDoubleJump") {
        // 도약 후 수평 관성을 유지하고 반대 입력에는 감속한 뒤 방향을 바꾼다.
        if (d) jumpV += (d * 160 - jumpV) * dt * 0.004;
        else jumpV *= Math.pow(0.9994, dt);
        dir = Math.sign(jumpV) || dir;
      } else if (d) {
        dir = d;
        jumpV += (dir * (sprint === d ? 146 : 65) - jumpV) * dt * 0.008;
      } else jumpV *= Math.pow(0.999, dt);
      x += (jumpV * scale * dt) / 1000;
      airY += (plane() * 40 - airY) * dt * 0.008;
      front(depth + (airY * scale * dt) / 1000 / height);
    } else if (mode === "runLand") {
      const target = sprint === dir ? 160 : 0;
      jumpV += (dir * target - jumpV) * dt * 0.018;
      x += (jumpV * scale * dt) / 1000;
    } else if (mode === "dive") {
      x = diveStartX + dir * (diveHeight * 1.08 + 8 * scale) * plungeProgress();
    } else if (mode.startsWith("hit") || mode === "kick") {
      const duration = clipDuration();
      const progress = (ms: number) =>
        0.5 - 0.5 * Math.cos(Math.PI * clamp((ms / duration - 0.12) / 0.48));
      const delta = progress(elapsed) - progress(elapsed - dt);
      x += strideX * delta;
      front(depth + (strideY * delta) / height);
    } else if (mode === "backstep") {
      const progress = clamp((elapsed / clips.backstep.duration - 0.08) / 0.76);
      x = backStart - dir * backDistance * scale * (1 - (1 - progress) ** 2);
    } else if (mode === "moonwalk") {
      x =
        backStart -
        dir * backDistance * scale * clamp(elapsed / clips.moonwalk.duration);
    } else if (mode === "recoil") {
      // 창을 먼저 뻗고 타격 직후 두 보폭을 미끄러진다.
      const progress = clamp((elapsed / clips.recoil.duration - 0.3) / 0.62);
      x =
        backStart - dir * backDistance * 2 * scale * (1 - (1 - progress) ** 2);
    } else if (mode === "blink" && wake) {
      // 창끝이 경계에 먼저 닿고 창을 거두는 동안 몸도 끝까지 따라간다.
      const remaining = Math.abs(wake.end - wake.start);
      const reach = Math.min(remaining, 44 * scale);
      const follow = clamp((elapsed / clips.blink.duration - 0.56) / 0.44);
      x =
        wake.start +
        dir *
          ((remaining - reach) * clamp(wake.age / blinkTravel) +
            reach * follow);
    } else if (mode === "tackle") {
      const s = clamp(elapsed / 682);
      x += dir * dt * 0.23 * (1 - s * s) * scale;
    }
    x = clamp(x, -bound, bound);
    const duration = clipDuration();
    if (elapsed >= duration) {
      if (mode === "fall") state("land");
      else if (mode === "jump" || mode === "doubleJump") state("jumpLand");
      else if (mode === "runJump" || mode === "runDoubleJump") state("runLand");
      else if (mode === "dive") {
        if (!spear && !reduced) {
          // 착지한 뒤 움직여도 후속 창은 공중 공격을 시작한 위치에서 같은 창끝으로 떨어진다.
          for (const delay of [100, 300, 500]) {
            falls.push({
              startX: diveStartX,
              startY: floorY() - diveHeight - 26 * scale,
              endX: impactX(),
              ground: floorY(),
              age: -delay,
            });
          }
        }
        state("diveLand");
      } else if (
        mode === "land" ||
        mode === "blink" ||
        mode === "backstep" ||
        mode === "moonwalk" ||
        mode === "recoil" ||
        mode === "standUp" ||
        mode === "jumpLand" ||
        mode === "runLand" ||
        mode === "diveLand"
      ) {
        move();
      } else if (mode === "groove") state("dance");
      else if (mode === "crouchIn") {
        if (crouching) lowMove();
        else move();
      } else if (mode === "tackle" || mode === "kick") {
        if (crouching) lowMove();
        else if (axis() || plane()) move();
        else state("standUp");
      } else if (mode.startsWith("hit")) {
        if (queued > 0 && mode !== "hit3") {
          queued--;
          state(mode === "hit1" ? "hit2" : "hit3");
        } else {
          queued = 0;
          move();
        }
      } else if (clips[mode]?.loop) elapsed %= duration;
    }
  }

  function release() {
    held.clear();
    crouching = false;
    pending = null;
    airAttack = false;
    strideX = strideY = 0;
    clearDash();
    queued = 0;
    if (low() || ["walk", "run", "toward", "away"].includes(mode)) move();
  }
  return {
    key,
    release,
    held,
    step(dt: number) {
      // 빠른 입력과 느린 렌더링 모두 같은 보폭과 착지 순서를 유지한다.
      while (dt > 0) {
        const part = Math.min(10, dt);
        tick(part);
        consumeInput();
        dt -= part;
      }
      return {
        mode,
        spear,
        canPickUp: canInteract() && inReach(),
        impactX: impactX(),
        falls: falls.map((fall) => ({ ...fall })),
        wakes: wakes.map((wake) => ({
          ...wake,
          progress: clamp(wake.age / blinkTravel),
          blastAge: wake.age - blastAt,
          echoProgress: clamp((wake.age - blastAt) / blastSweep),
        })),
        elapsed:
          mode === "dive"
            ? (elapsed * clips.dive.duration) / diveDuration
            : elapsed,
        dir,
        x,
        ground: floorY(),
        elevation: elevation(),
        lights,
      };
    },
  };
}
export type Pose = ReturnType<ReturnType<typeof createActor>["step"]>;
