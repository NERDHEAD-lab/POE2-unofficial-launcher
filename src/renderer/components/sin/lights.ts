const spots = [
  { origin: 0.075, color: "#368aff" },
  { origin: 0.925, color: "#ff397d" },
  { origin: 0.29, color: "#ffb021" },
  { origin: 0.71, color: "#18efae" },
  { origin: 0.5, color: "#aa64ff" },
];

// 스프라이트보다 먼저 빛을 가산 합성해 겹치는 곳만 흰색까지 밝아진다.
export function drawSpotlights(
  ctx: CanvasRenderingContext2D,
  amount: number,
  x: number,
  ground: number,
  time: number,
) {
  ctx.save();
  ctx.globalCompositeOperation = "lighter";
  for (let i = 0; i < spots.length; i++) {
    if (amount <= i) break;
    const { origin, color } = spots[i];
    const opacity = Math.min(1, (amount - i) / 0.45);
    const source = ctx.canvas.width * origin;
    const target = x + Math.sin(time * 1.5 + i * 2.3) * 18;
    ctx.save();
    ctx.translate(source, 0);
    ctx.transform(1, 0, (target - source) / ground, 1, 0, 0);
    const cone = ctx.createLinearGradient(0, 0, 0, ground);
    cone.addColorStop(0, color + "91");
    cone.addColorStop(0.19, color + "21");
    cone.addColorStop(0.58, color + "41");
    cone.addColorStop(0.91, color + "7b");
    cone.addColorStop(1, color + "43");
    ctx.fillStyle = cone;
    for (const radius of [150, 132, 120, 110]) {
      ctx.globalAlpha = opacity * (radius === 110 ? 0.73 : 0.09);
      ctx.beginPath();
      ctx.moveTo(-10, 0);
      ctx.lineTo(10, 0);
      ctx.lineTo(radius, ground);
      ctx.lineTo(-radius, ground);
      ctx.fill();
    }
    ctx.restore();
    ctx.save();
    ctx.translate(target, ground);
    ctx.scale(164, 25);
    const pool = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    pool.addColorStop(0, color);
    pool.addColorStop(0.64, color + "b8");
    pool.addColorStop(1, color + "00");
    ctx.globalAlpha = opacity * 0.62;
    ctx.fillStyle = pool;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  ctx.restore();
}
