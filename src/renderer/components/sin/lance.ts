import { clamp, fallImpact, fallTravel, type Pose } from "./actor";

// 무기와 빛을 캐릭터 시트와 같은 도트 단위로 합성한다.
export function createLanceEffects(
  ctx: CanvasRenderingContext2D,
  px: number,
  spear: HTMLImageElement,
) {
  const layer = document.createElement("canvas");
  layer.width = Math.ceil(ctx.canvas.width / px);
  layer.height = Math.ceil(ctx.canvas.height / px);
  const g = layer.getContext("2d")!;
  g.imageSmoothingEnabled = false;
  const gold = "#ffcb37",
    ivory = "#fffde5";

  // 긴 빛의 양 끝이 뾰족하게 사라지게 한다.
  function ray(x: number, y: number, length: number, r: number, color: string) {
    g.fillStyle = color;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + length * 0.38, y - r);
    g.lineTo(x + length, y);
    g.lineTo(x + length * 0.38, y + r);
    g.fill();
  }
  function finisher(ms: number) {
    const t = clamp((ms - 260) / 100);
    const power = clamp((ms - 260) / 36) * clamp((510 - ms) / 126);
    const reach = 88 * (1 - (1 - t) ** 3);
    g.globalAlpha = power;
    ray(32, 0, 47 + reach, 13, "#ff960f48");
    ray(52, 0, 26 + reach, 5, gold);
    ray(54, 0, 27 + reach, 2.2, ivory);
    for (const sign of [-1, 1]) {
      g.save();
      g.translate(73 + reach, 0);
      g.rotate(sign * (0.26 - 0.1 * t));
      ray(0, 0, -(17 + reach * 0.45), 1.7, gold);
      g.restore();
      for (let i = 0; i < 4; i++) {
        const trail = clamp((ms - 263 - i * 17) / 213);
        g.globalAlpha = power * (1 - trail);
        ray(
          47 + i * 9 + trail * 41,
          sign * (5 + i * 2 + trail * 6),
          24 + i * 3,
          1.15,
          i % 2 ? ivory : gold,
        );
      }
      g.globalAlpha = power;
    }
  }

  function fall({ startX, startY, endX, ground, age }: Pose["falls"][number]) {
    const t = clamp(age / fallTravel);
    const impact = clamp((age - fallTravel) / fallImpact);
    const dx = (endX - startX) / px,
      dy = (ground - startY) / px;
    const distance = Math.hypot(dx, dy);
    const lead = Math.min(27, distance * 0.32);
    const remaining = (distance - lead) * (1 - t * (0.32 + 0.68 * t));
    g.save();
    g.translate(
      Math.round(ctx.canvas.width / (2 * px) + endX / px),
      Math.round(ground / px),
    );
    g.save();
    g.rotate(Math.atan2(dy, dx));
    g.translate(-remaining, 0);
    g.globalAlpha = 1 - impact;
    ray(-80, 0, 86, 13, "#ffa60755");
    ray(-62, 0, 68, 8, "#ffce3685");
    // 바닥 아이템 원본에서 창끝은 (58,7)이며 오른쪽 위로 43도 기울어져 있다.
    g.save();
    g.rotate((43 * Math.PI) / 180);
    g.globalAlpha = clamp((1 - impact) * 1.6);
    g.drawImage(spear, -58, -7);
    g.restore();
    ray(-21, 0, 22, 1.6, ivory);
    for (const sign of [-1, 1]) {
      ray(-72 - 19 * t, sign * 6, 52, 1.4, gold);
      ray(-47, sign * 4, 42, 1, ivory);
      ray(-54 - 11 * t, sign * 9, 21, 1, gold);
    }
    g.restore();
    if (age >= fallTravel) {
      g.globalAlpha = 1 - impact;
      const radius = 23 + impact * 19;
      ray(-radius, 0, radius * 2, 4, gold);
      ray(-radius, 0, radius * 2, 1.8, ivory);
      for (let i = 0; i < 7; i++) {
        g.save();
        g.rotate(-0.28 - i * 0.43);
        ray(
          impact * 17,
          0,
          (14 + ((i * 13) % 20)) * (1 - impact),
          2.1,
          i % 2 ? gold : ivory,
        );
        g.restore();
      }
    }
    g.restore();
  }
  return ({
    mode,
    elapsed,
    spear: groundSpear,
    falls,
    dir,
    x,
    ground,
  }: Pose) => {
    const thrust =
      mode === "hit3" && !groundSpear && elapsed > 260 && elapsed < 510;
    if (!thrust && !falls.length) return;
    g.clearRect(0, 0, layer.width, layer.height);
    if (thrust) {
      g.save();
      g.translate(
        Math.round((ctx.canvas.width / 2 + x) / px),
        Math.round(ground / px) - 24,
      );
      g.scale(dir, 1);
      finisher(elapsed);
      g.restore();
    }
    for (const shot of falls) if (shot.age >= 0) fall(shot);
    ctx.drawImage(layer, 0, 0, layer.width * px, layer.height * px);
  };
}
