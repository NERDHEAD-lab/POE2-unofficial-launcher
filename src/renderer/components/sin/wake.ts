import { blastLife, blastSweep, clamp, clips, type Pose } from "./actor";
import motions from "./motions.json";

// 본체가 이동하거나 창을 내려놓아도 잔상은 돌진을 시작했던 방향과 높이를 유지한다.
export function createWake(
  ctx: CanvasRenderingContext2D,
  px: number,
  armed: HTMLImageElement,
) {
  const layer = document.createElement("canvas");
  layer.width = Math.ceil(ctx.canvas.width / px);
  layer.height = 88;
  const g = layer.getContext("2d")!;
  const gold = "#ffca45",
    core = "#fffde1";
  const { cols, width, height, anchor } = motions.armed;
  const echo = document.createElement("canvas");
  echo.width = width * clips.blink.count;
  echo.height = height;
  const sprite = echo.getContext("2d")!;
  for (let i = 0; i < clips.blink.count; i++) {
    const cell = clips.blink.first + i;
    sprite.drawImage(
      armed,
      (cell % cols) * width,
      Math.floor(cell / cols) * height,
      width,
      height,
      i * width,
      0,
      width,
      height,
    );
  }
  sprite.globalCompositeOperation = "source-atop";
  const tint = sprite.createLinearGradient(0, anchor[1] - 36, 0, anchor[1]);
  tint.addColorStop(0, "#c6eeff80");
  tint.addColorStop(0.55, "#a4d8ff24");
  tint.addColorStop(1, "#5998e87a");
  sprite.fillStyle = tint;
  sprite.fillRect(0, 0, echo.width, height);

  function slash(
    x: number,
    y: number,
    dx: number,
    dy: number,
    size: number,
    color: string,
  ) {
    g.fillStyle = color;
    g.beginPath();
    const tail = clamp(x / dx);
    g.moveTo(x - dx * tail, y - dy * tail);
    g.lineTo(x, y - size);
    g.lineTo(x + dx * 0.55, y + dy * 0.55);
    g.lineTo(x, y + size);
    g.fill();
  }
  return ({
    start,
    end,
    ground,
    age,
    progress,
    blastAge,
    echoProgress,
  }: Pose["wakes"][number]) => {
    if (age < 0) return;
    const length = Math.abs(end - start) / px;
    if (length < 1) return;
    g.clearRect(0, 0, layer.width, layer.height);
    // 첫 돌진은 가는 속도선만 남기고, 잔상이 움직이기 전에 사라진다.
    if (age < 245) {
      g.globalAlpha = clamp((245 - age) / 160);
      g.fillStyle = gold;
      g.fillRect(0, 49, length * progress, 1);
      for (let i = 0; i < 9; i++) {
        const x = length * progress * (0.1 + i * 0.092);
        slash(
          x,
          39 + ((i * 13) % 22),
          Math.min(x, 28 + i),
          0,
          1,
          i % 3 ? gold : core,
        );
      }
    }
    // 잔상이 통과한 순서대로 금빛 창 자국이 갈라지고 가는 파편만 남는다.
    for (
      let x = Math.min(10, length / 2), i = 0;
      x < length;
      x += 15 + ((i * 11) % 13), i++
    ) {
      const t = (blastAge - (x / length) * blastSweep) / blastLife;
      if (t <= 0 || t >= 1) continue;
      const strength = clamp(t * 7) * (1 - t);
      const y = 49 + (((i * 17) % 15) - 7);
      g.globalAlpha = strength;
      slash(x, 49, 53, 0, 5, "#ff98256e");
      slash(x, 49, 36, 0, 1.5, core);
      const reach = 9 + ((i * 17) % 23);
      const lift = i % 4 === 1 ? -reach : 3 + ((i * 7) % 17);
      slash(x, y, reach * 1.65, lift, 4 * strength, gold);
      slash(x, y, reach, lift * 0.6, 1.5, core);
      for (let j = 1; j <= 3; j++) {
        const rise = (11 + ((i * 23 + j * 13) % 33)) * Math.sqrt(t);
        slash(
          x + t * (j * 18 - 23),
          y - rise,
          2 + j,
          -2,
          1.4,
          j % 2 ? gold : core,
        );
      }
    }
    ctx.save();
    ctx.translate(Math.round(ctx.canvas.width / 2 + start), ground);
    ctx.scale(Math.sign(end - start) * px, px);
    ctx.drawImage(layer, 0, -69);
    const finish = clamp((blastAge - blastSweep) / 130);
    const alpha = clamp(age / 80) * (1 - finish);
    if (alpha > 0) {
      const windup = clamp((blastAge + 70) / 70);
      const frame = Math.round(2 + windup * 4 + echoProgress * 5 + finish * 9);
      const reach = Math.min(length, 46);
      // 창끝이 화면을 벗어나지 않게 창을 거두며 본체 자리에 포갠다.
      const x = (length - reach) * echoProgress + reach * finish ** 2;
      ctx.globalAlpha = alpha * (0.66 + 0.32 * windup);
      ctx.drawImage(
        echo,
        frame * width,
        0,
        width,
        height,
        Math.round(x) - anchor[0],
        -anchor[1],
        width,
        height,
      );
    }
    ctx.restore();
  };
}
