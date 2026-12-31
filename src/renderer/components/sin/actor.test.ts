import { describe, expect, it } from "vitest";

import { createActor } from "./actor";

function ready() {
  const actor = createActor(1440, 928, 3, false);
  actor.step(2200);
  return actor;
}
describe("가고일 이스터에그", () => {
  it("앉아서 이동하거나 일어날 때 연타 입력으로 대시하지 않는다", () => {
    const actor = ready();
    actor.key("ArrowRight", true, 0);
    actor.key("ArrowRight", false, 40);
    actor.key("ArrowRight", true, 120);
    expect(actor.step(60).mode).toBe("run");
    actor.key("KeyZ", true, 180);
    expect(actor.step(380).mode).toBe("lowWalk");
    actor.key("ArrowRight", false, 560);
    actor.key("ArrowRight", true, 570);
    actor.key("ArrowRight", false, 590);
    actor.key("ArrowRight", true, 650);
    actor.key("ArrowUp", true, 660);
    const start = actor.step(0);
    const end = actor.step(100);
    expect(end.mode).toBe("lowWalk");
    expect(end.ground).toBeLessThan(start.ground);
    expect(end.x).toBeGreaterThan(start.x);
    actor.key("ArrowRight", false, 760);
    actor.key("KeyZ", false, 770);
    actor.key("ArrowRight", true, 800);
    expect(actor.step(100).mode).toBe("walk");
  });
  it("기본 공격, 달리기, 앉은 이동에 따라 X 동작을 구분한다", () => {
    const actor = ready();
    actor.key("KeyX", true);
    expect(actor.step(90).mode).toBe("hit1");
    actor.key("KeyX", false);
    actor.step(450);
    actor.key("ArrowLeft", true, 1000);
    actor.key("ArrowLeft", false, 1050);
    actor.key("ArrowLeft", true, 1100);
    actor.key("KeyX", true);
    expect(actor.step(200).mode).toBe("tackle");
    actor.key("KeyX", false);
    actor.key("KeyZ", true);
    actor.step(800);
    actor.key("KeyX", true);
    expect(actor.step(200).mode).toBe("kick");
    expect(actor.step(400).mode).toBe("lowWalk");
  });
  it("착지 후 10초 대기하면 춤에 진입하고 이동 입력에 즉시 복귀한다", () => {
    const actor = createActor(1440, 928, 3, false);
    expect(actor.step(2000).mode).toBe("land");
    expect(actor.step(10000).mode).toBe("idle");
    expect(actor.step(100).mode).toBe("groove");
    expect(actor.step(800).mode).toBe("dance");
    actor.key("ArrowDown", true);
    expect(actor.step(120).mode).toBe("toward");
    actor.release();
    expect(actor.step(200).mode).toBe("idle");
  });

  function launch(run: boolean) {
    const a = ready();
    if (run) {
      a.key("ArrowRight", true, 0);
      a.key("ArrowRight", false, 75);
    }
    a.key("ArrowRight", true, 125);
    a.key("KeyC", true);
    return a;
  }
  it("걷기 점프의 높이를 유지하며 달리면 더 높고 멀리 뛰어 달리기로 착지한다", () => {
    const walk = launch(false),
      run = launch(true);
    const w = walk.step(435),
      r = run.step(435);
    expect(w.mode).toBe("jump");
    expect(w.elevation).toBeCloseTo(186, 2);
    expect(r.mode).toBe("runJump");
    expect(r.elevation).toBeGreaterThan(w.elevation);
    expect(r.x).toBeGreaterThan(2 * w.x);
    expect(walk.step(460).mode).toBe("jumpLand");
    expect(run.step(460).mode).toBe("runLand");
    expect(walk.step(260).mode).toBe("walk");
    expect(run.step(260).mode).toBe("run");
  });
  it.each([false, true])(
    "C를 다시 눌러 현재 높이에서 딱 한 번 더 도약한다 (달리기 %s)",
    (run) => {
      const a = launch(run);
      const first = a.step(335);
      a.key("KeyC", true);
      expect(a.step(0).mode).toBe(first.mode);
      a.key("KeyC", false);
      a.key("KeyC", true);
      const second = a.step(0);
      expect(second.elevation).toBeCloseTo(first.elevation);
      expect(second.mode).toBe(run ? "runDoubleJump" : "doubleJump");
      expect(a.step(300).elevation).toBeGreaterThan(first.elevation);
      a.key("KeyC", false);
      a.key("KeyC", true);
      expect(a.step(30).elapsed).toBe(330);
      expect(a.step(550).mode).toBe(run ? "runLand" : "jumpLand");
      expect(a.step(230).elevation).toBe(0);
      a.key("KeyC", false);
      a.key("KeyC", true);
      expect(a.step(30).mode).toBe(first.mode);
    },
  );
  it.each([false, true])(
    "공중 X는 선택한 방향으로 사선 하강하고 충격 후 복귀한다 (2단 %s)",
    (double) => {
      const a = launch(double);
      a.key("KeyC", false);
      a.step(290);
      if (double) {
        a.key("KeyC", true);
        a.key("KeyC", false);
        a.step(250);
      }
      a.key("ArrowRight", false);
      a.key("ArrowLeft", true);
      const start = a.step(0);
      a.key("KeyX", true);
      expect(a.step(0).elevation).toBeCloseTo(start.elevation);
      a.key("KeyC", true);
      a.key("ArrowUp", true);
      a.key("ArrowLeft", false);
      a.key("ArrowRight", true);
      const mid = a.step(160);
      expect(mid.mode).toBe("dive");
      expect(mid.x).toBeLessThan(start.x);
      expect(mid.elevation).toBeLessThan(start.elevation);
      expect(mid.elevation).toBeGreaterThan(0);
      const hit = a.step(280);
      expect(hit.mode).toBe("diveLand");
      expect(hit.ground).toBe(start.ground);
      expect(hit.elevation).toBe(0);
      expect(hit.x).toBeCloseTo(start.x - start.elevation * 1.08 - 24);
      expect(a.step(370).mode).toBe("walk");
    },
  );
  it("춤을 추는 동안 조명이 차례로 켜지고 입력하면 역순으로 빠르게 꺼진다", () => {
    const a = ready();
    expect(a.step(10100).lights).toBe(0);
    const first = a.step(2100).lights;
    expect(first).toBeGreaterThan(0);
    expect(first).toBeLessThan(1);
    expect(a.step(4200).lights).toBeCloseTo(first + 2);
    expect(a.step(8000).lights).toBe(4.45);
    a.key("KeyX", true);
    const response = a.step(127.5);
    expect(response.mode).toBe("hit1");
    expect(response.lights).toBeCloseTo(3.45);
    expect(a.step(255).lights).toBeCloseTo(1.45);
    expect(a.step(184).lights).toBeGreaterThan(0);
    expect(a.step(1).lights).toBe(0);
    const reduced = createActor(1440, 928, 3, true);
    expect(reduced.step(24000)).toMatchObject({ mode: "idle", lights: 0 });
  });

  function tap(actor: ReturnType<typeof ready>, code: string) {
    actor.key(code, true);
    actor.key(code, false);
  }
  function retreat(a: ReturnType<typeof ready>) {
    a.key("ArrowDown", true);
    tap(a, "KeyC");
    a.key("ArrowDown", false);
  }
  function equip(reduced = false) {
    const a = createActor(1440, 928, 3, reduced, () => 0.9);
    if (!reduced) a.step(2200);
    a.key("ArrowRight", true);
    a.step(4800);
    a.key("ArrowRight", false);
    expect(a.step(0).canPickUp).toBe(true);
    tap(a, "KeyZ");
    expect(a.step(0).spear).toBeNull();
    return a;
  }
  it("창은 방향을 누른 3연타만 보폭이 커지고 제자리 공격은 이동하지 않는다", () => {
    const moving = equip(),
      still = equip();
    const start = still.step(0).x;
    moving.key("ArrowLeft", true);
    for (let i = 0; i < 3; i++) {
      tap(moving, "KeyX");
      tap(still, "KeyX");
    }
    for (const [dt, distance] of [
      [320, 48],
      [450, 102],
      [600, 180],
    ]) {
      expect(moving.step(dt).x).toBeCloseTo(start - distance);
      expect(still.step(dt).x).toBe(start);
    }
  });
  it("창 내려찍기 착지 후 세 자루가 같은 지점에 시차를 두고 떨어진다", () => {
    const a = equip();
    tap(a, "KeyC");
    const air = a.step(400);
    a.key("ArrowLeft", true);
    tap(a, "KeyX");
    a.key("ArrowLeft", false);
    expect(a.step(230).falls).toEqual([]);
    const hit = a.step(100);
    expect(hit.mode).toBe("diveLand");
    expect(hit.falls).toHaveLength(3);
    const first = hit.falls[0];
    expect(first.startX).toBe(air.x);
    expect(first.startY).toBeLessThan(air.ground - air.elevation);
    expect(first.endX).toBeLessThan(hit.x);
    expect(first.ground).toBe(hit.ground);
    expect(first.age).toBeLessThan(0);
    expect(hit.falls).toEqual(
      [0, 200, 400].map((delay) => ({
        ...first,
        age: first.age - delay,
      })),
    );
    a.step(350);
    tap(a, "KeyZ");
    a.key("ArrowRight", true);
    a.key("ArrowUp", true);
    const moved = a.step(240);
    expect(moved.spear).not.toBeNull();
    expect(moved.ground).toBeLessThan(hit.ground);
    expect(moved.falls.at(-1)).toMatchObject({
      ...first,
      age: first.age + 190,
    });
    expect(a.step(360).falls).toEqual([]);
  });
  it("맨손과 동작 줄이기에서는 착지해도 창이 생기지 않는다", () => {
    for (const a of [ready(), equip(true)]) {
      tap(a, "KeyC");
      tap(a, "KeyX");
      const hit = a.step(430);
      expect(hit).toMatchObject({ mode: "diveLand", falls: [] });
    }
  });
  it("창의 가로 위치와 깊이가 맞아야 줍고 키를 놓은 뒤에만 다시 내려놓는다", () => {
    const a = createActor(1440, 928, 3, true, () => 0);
    a.key("ArrowLeft", true);
    a.step(1900);
    a.key("ArrowLeft", false);
    a.key("KeyZ", true);
    expect(a.step(400).mode).toBe("crouch");
    a.key("KeyZ", false);
    a.key("ArrowUp", true);
    a.step(1450);
    a.key("ArrowUp", false);
    a.key("KeyZ", true);
    a.key("KeyZ", true);
    expect(a.step(600)).toMatchObject({ mode: "idle", spear: null });
    a.key("KeyZ", false);
    tap(a, "KeyZ");
    expect(a.step(0).canPickUp).toBe(true);
    tap(a, "KeyX");
    expect(a.step(100).mode).toBe("hit1");
  });
  it("백스텝은 다시 뛰지 않고 체공 중에만 발차기로 잇는다", () => {
    const a = ready();
    retreat(a);
    const rising = a.step(120);
    expect(rising.x).toBeLessThan(0);
    expect(rising.elevation).toBeGreaterThan(0);
    tap(a, "KeyC");
    expect(a.step(165).mode).toBe("backstep");
    tap(a, "KeyC");
    expect(a.step(150)).toMatchObject({ mode: "idle", elevation: 0 });
    retreat(a);
    a.step(140);
    tap(a, "KeyX");
    expect(a.step(80).mode).toBe("dive");
    expect(a.step(180).mode).toBe("diveLand");
  });
  it("문워크 도중 X를 누르면 찌른 뒤 문워크 두 번만큼 더 미끄러진다", () => {
    const a = equip();
    const start = a.step(0);
    retreat(a);
    const slide = a.step(510);
    const stride = start.x - slide.x;
    expect(stride).toBeGreaterThan(0);
    retreat(a);
    const hit = a.step(240);
    expect(hit).toMatchObject({
      mode: "moonwalk",
      elevation: 0,
      ground: start.ground,
    });
    tap(a, "KeyX");
    expect(a.step(140)).toMatchObject({ mode: "recoil", x: hit.x });
    const end = a.step(600);
    expect(hit.x - end.x).toBeCloseTo(stride * 2);
    expect(end).toMatchObject({
      mode: "idle",
      ground: start.ground,
      elevation: 0,
    });
  });
  it("점멸이 끝난 뒤 후속타가 터지고 반대편으로 다시 돌진해도 이전 경로가 남는다", () => {
    const a = equip();
    for (const [code, edge] of [
      ["ArrowLeft", -600],
      ["ArrowRight", 600],
    ] as const) {
      a.key(code, true, 0);
      a.key(code, false, 30);
      a.key(code, true, 100);
      const from = a.step(20);
      tap(a, "KeyX");
      a.key(code, false);
      const strike = a.step(180);
      expect(strike.mode).toBe("blink");
      expect(Math.abs(strike.x - edge)).toBeLessThan(150);
      expect(strike.ground).toBe(from.ground);
      if (code === "ArrowRight") {
        expect(strike.wakes).toHaveLength(2);
        expect(strike.wakes[0]).toMatchObject({
          end: -600,
          ground: from.ground,
        });
        expect(strike.wakes[0].blastAge).toBeGreaterThan(0);
      }
      const rest = a.step(260);
      expect(rest).toMatchObject({ mode: "idle", x: edge });
      expect(rest.wakes.at(-1)).toMatchObject({
        start: from.x,
        end: edge,
        echoProgress: 0,
      });
      expect(rest.wakes.at(-1)!.blastAge).toBeLessThan(-100);
    }
    expect(a.step(120).wakes.at(-1)!.blastAge).toBeLessThan(0);
    expect(a.step(40).wakes.at(-1)!.blastAge).toBeGreaterThan(0);
    tap(a, "KeyZ");
    a.key("ArrowUp", true);
    const follow = a.step(90);
    a.key("ArrowUp", false);
    expect(follow.wakes.at(-1)!.echoProgress).toBeGreaterThan(0.4);
    expect(follow.wakes.at(-1)!.echoProgress).toBeLessThan(0.6);
    expect(follow.wakes.at(-1)!.ground).toBe(follow.spear!.ground);
    expect(follow.ground).toBeLessThan(follow.spear!.ground);
    expect(a.step(150).wakes.at(-1)!.echoProgress).toBe(1);
    expect(a.step(290).wakes).toEqual([]);
    expect(a.step(0)).toMatchObject({ canPickUp: true, spear: { x: 600 } });
    tap(a, "KeyZ");
    tap(a, "KeyC");
    tap(a, "KeyX");
    expect(a.step(190)).toMatchObject({ mode: "dive", spear: null });
  });
  it.each([0, 20, 85, 130])(
    "C 후 %dms에 누른 X를 놓아도 낮은 점프 공격으로 한 번 연결한다",
    (delay) => {
      const a = ready();
      tap(a, "KeyC");
      a.step(delay);
      tap(a, "KeyX");
      tap(a, "KeyC");
      tap(a, "KeyX");
      expect(a.step(149 - delay).mode).toBe("jump");
      const kick = a.step(1);
      expect(kick.mode).toBe("dive");
      expect(kick.elevation).toBeGreaterThan(40);
      expect(kick.elevation).toBeLessThan(80);
      expect(a.step(230).mode).toBe("diveLand");
      expect(a.step(320).mode).toBe("idle");
    },
  );
  it("착지 직전의 C X는 착지 동작을 보여 준 후 연속으로 이어진다", () => {
    const a = ready();
    tap(a, "KeyC");
    tap(a, "KeyX");
    expect(a.step(310).mode).toBe("dive");
    tap(a, "KeyC");
    tap(a, "KeyX");
    expect(a.step(100).mode).toBe("diveLand");
    expect(a.step(75).mode).toBe("jump");
    expect(a.step(160).mode).toBe("dive");
    expect(a.step(700).mode).toBe("idle");
  });
  it("공격이 끝나기 직전만 다음 점프를 기억하고 포커스를 잃으면 취소한다", () => {
    for (const test of ["early", "late", "blur"]) {
      const a = ready();
      tap(a, "KeyX");
      a.step(test === "early" ? 60 : 330);
      tap(a, "KeyC");
      if (test === "blur") a.release();
      expect(a.step(370).mode).toBe(test === "late" ? "jump" : "idle");
    }
    const a = ready();
    tap(a, "KeyC");
    tap(a, "KeyX");
    a.release();
    expect(a.step(330).mode).toBe("jump");
  });
  it("제자리 3타는 이동하지 않고 방향 전환은 다음 타격부터 반영한다", () => {
    const a = ready(),
      b = ready();
    const start = a.step(0);
    b.key("ArrowRight", true);
    for (let i = 0; i < 3; i++) {
      tap(a, "KeyX");
      tap(b, "KeyX");
    }
    const right = b.step(330);
    expect(right.x).toBeCloseTo(24);
    b.key("ArrowRight", false);
    b.key("ArrowLeft", true);
    const left = b.step(450);
    expect(left.dir).toBe(-1);
    expect(left.x).toBeCloseTo(-3);
    b.key("ArrowLeft", false);
    expect(b.step(550).x).toBeCloseTo(left.x);
    expect(a.step(1650)).toMatchObject({
      x: 0,
      ground: start.ground,
      mode: "idle",
    });
  });
  it("대각선 타격의 보폭은 축 이동과 같고 앉은 발차기는 짧게 전진한다", () => {
    const a = ready();
    const start = a.step(0);
    a.key("ArrowRight", true);
    a.key("ArrowUp", true);
    tap(a, "KeyX");
    const end = a.step(300);
    expect(end.ground).toBeLessThan(start.ground);
    expect(Math.hypot(end.x, (start.ground - end.ground) / 0.8)).toBeCloseTo(
      24,
      0,
    );
    const b = ready();
    b.key("KeyZ", true);
    b.key("ArrowLeft", true);
    tap(b, "KeyX");
    expect(b.step(350).x).toBeCloseTo(-18);
  });

  it.each([false, true])(
    "너무 이른 CX가 후속 점프 입력을 가리지 않는다 (태클 %s)",
    (tackle) => {
      const a = ready();
      if (tackle) {
        a.key("ArrowRight", true, 0);
        a.key("ArrowRight", false, 50);
        a.key("ArrowRight", true, 100);
      } else a.key("KeyZ", true);
      tap(a, "KeyX");
      a.key("ArrowRight", false);
      expect(a.step(tackle ? 550 : 300).mode).toBe(tackle ? "tackle" : "kick");
      tap(a, "KeyC");
      a.step(20);
      tap(a, "KeyX");
      a.step(80);
      tap(a, "KeyC");
      expect(a.step(120).mode).toBe("jump");
      expect(a.step(170).mode).toBe("jump");
    },
  );
});
