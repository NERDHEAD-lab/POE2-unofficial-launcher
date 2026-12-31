// 3px 단위의 도트 캔버스에서 그린 뒤 실제 무대의 발밑 좌표에 맞춘다.
const WIDTH = 480,
  FLOOR = 274,
  TOP = 42;
const lifetime = 490;

// 각 주 낙뢰의 시작점, 지면 접점, 굵기, 시차(ms). 중심에서 바깥으로 갈수록 약하다.
const patterns = [
  [[240, 255, 1, 0]],
  [[240, 208, 1.8, 0]],
  [
    [240, 304, 2.2, 30],
    [240, 196, 2.7, 0],
  ],
  [
    [236, 127, 2.5, 0],
    [245, 364, 2.8, 48],
    [240, 249, 3.8, 90],
  ],
  [
    [213, 54, 3, 0],
    [268, 425, 3.5, 36],
    [249, 334, 4, 80],
    [228, 145, 4.4, 119],
    [240, 240, 6, 155],
  ],
];
type Point = [number, number];
const jitter = (radius: number) => (Math.random() * 2 - 1) * radius;

// 큰 꺾임 사이에 짧은 지그재그를 더한다. 양 끝은 고정해 접점이 뜨지 않는다.
function arc(from: Point, to: Point, bend: number, steps: number) {
  const points = [from];
  for (let i = 1; i < steps; i++) {
    const t = (i + jitter(0.38)) / steps;
    const x = from[0] + (to[0] - from[0]) * t;
    const y = from[1] + (to[1] - from[1]) * t;
    points.push([x + jitter(bend), y + jitter(bend * 0.26)]);
  }
  points.push(to);
  const path = new Path2D();
  path.moveTo(...from);
  for (let i = 1; i < points.length; i++) {
    const [ax, ay] = points[i - 1],
      [x, y] = points[i];
    const elbowX = ax + (x - ax) * 0.6 + jitter(bend * 0.35);
    const elbowY = ay + (y - ay) * 0.6;
    path.lineTo(elbowX, elbowY);
    if (i % 2)
      path.lineTo(elbowX - (x - ax) * 0.32, elbowY - jitter(bend * 0.24));
    path.lineTo(x, y);
  }
  return { path, points };
}

function makeBolt([source, end, power, delay]: number[], level: number) {
  const x = end + (end === WIDTH / 2 ? 0 : jitter(9));
  const { path, points } = arc([source, 0], [x, FLOOR], 12 + level * 1.8, 13);
  const branches = new Path2D();
  for (let i = 0; i < level + 2; i++) {
    const anchor =
      points[1 + Math.floor(((i + Math.random()) * 11) / (level + 2))];
    const side = i % 2 ? 1 : -1;
    const tip: Point = [
      anchor[0] + side * (31 + level * 6 + jitter(16)),
      Math.min(FLOOR - 6, anchor[1] + 45 + jitter(32)),
    ];
    const branch = arc(anchor, tip, 7, 6);
    branches.addPath(branch.path);
    if (level > 1)
      branches.addPath(
        arc(branch.points[3], [tip[0] + side * 11, tip[1] - 24], 4, 4).path,
      );
  }
  const sparks = Array.from({ length: 5 + level * 2 }, () => [
    jitter(7 * power + 12),
    5 + Math.random() * (8 + power * 4),
  ]);
  return { path, branches, x, delay, power, sparks };
}

export function createLightning(ctx: CanvasRenderingContext2D, level: number) {
  const layer = document.createElement("canvas");
  layer.width = WIDTH;
  layer.height = FLOOR + 18;
  const g = layer.getContext("2d")!;
  g.lineJoin = "bevel";
  const bolts = patterns[level - 1].map((spec) => makeBolt(spec, level));
  function stroke(path: Path2D, width: number, color: string) {
    g.lineWidth = width;
    g.strokeStyle = color;
    g.stroke(path);
  }
  function impact(bolt: ReturnType<typeof makeBolt>, t: number) {
    const { x, power, sparks } = bolt;
    g.save();
    g.translate(x, FLOOR);
    g.scale(26 + power * 9, 5 + power * 2);
    const glow = g.createRadialGradient(0, 0, 0, 0, 0, 1);
    glow.addColorStop(0, "#e1fbff");
    glow.addColorStop(0.28, "#53caffb0");
    glow.addColorStop(1, "#179aff00");
    g.fillStyle = glow;
    g.fillRect(-1, -1, 2, 2);
    g.restore();
    const radius = (7 + power * 6) * (0.6 + 1.6 * t);
    g.fillStyle = "#9ceaff";
    g.fillRect(x - radius, FLOOR, 2 * radius, 1);
    g.fillStyle = "#edffff";
    g.fillRect(x - radius * 0.55, FLOOR - 1, radius * 1.1, 2);
    for (const [dx, h] of sparks) {
      const y = FLOOR - h * 4 * t * (1 - t);
      const sx = x + dx * t * 1.8;
      g.fillStyle = "#b7faff";
      g.fillRect(Math.round(sx), Math.round(y), 1 + Math.round(power / 4), 2);
      if (t < 0.45) {
        g.beginPath();
        g.moveTo(x - power, FLOOR);
        g.lineTo(sx, y);
        g.lineTo(x + power, FLOOR);
        g.fillStyle = "#71dcffc9";
        g.fill();
      }
    }
  }
  // 한 번의 섬광에서는 가지가 흔들리지 않고 빛만 빠진다. 다음 호출에서는 새 경로를 만든다.
  return (ground: number, age: number) => {
    if (age >= lifetime + bolts[bolts.length - 1].delay) return;
    g.clearRect(0, 0, layer.width, layer.height);
    for (const bolt of bolts) {
      const t = (age - bolt.delay) / lifetime;
      if (t < 0 || t >= 1) continue;
      const width = bolt.power * Math.min(1, (1 - t) * 1.6);
      g.globalAlpha = (0.5 + level * 0.1) * Math.min(1, 1.65 * (1 - t));
      stroke(bolt.branches, 1.4, "#158bff88");
      stroke(bolt.branches, 0.68, "#a1e7ff");
      stroke(bolt.path, width * 3 + 3, "#177dff30");
      stroke(bolt.path, width * 1.85 + 1, "#218fffb0");
      stroke(bolt.path, width * 1.25, "#65deff");
      stroke(bolt.path, width * 0.77, "#f5ffff");
      impact(bolt, t);
    }
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
      layer,
      0,
      TOP,
      ctx.canvas.width,
      ((ground - TOP) * layer.height) / FLOOR,
    );
  };
}

export function previewStrike(canvas: HTMLCanvasElement, level: number) {
  const ctx = canvas.getContext("2d");
  if (!ctx) return;
  const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  canvas.width = canvas.clientWidth;
  canvas.height = canvas.clientHeight;
  const draw = createLightning(ctx, level);
  const start = performance.now();
  let request = 0;
  const tick = (now: number) => {
    const age = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (age >= lifetime + 100) return;
    draw(Math.round(canvas.height * 0.93), Math.max(0, age));
    request = requestAnimationFrame(tick);
  };
  if (reduced) {
    draw(Math.round(canvas.height * 0.93), 220);
    const timer = window.setTimeout(
      () => ctx.clearRect(0, 0, canvas.width, canvas.height),
      lifetime,
    );
    return () => window.clearTimeout(timer);
  }
  tick(start);
  return () => cancelAnimationFrame(request);
}
