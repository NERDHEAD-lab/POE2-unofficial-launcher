import { clamp as cl, clips as C, type Pose } from "./actor";
import { createLanceEffects } from "./lance";
import { drawSpotlights } from "./lights";
import M from "./motions.json";
import { createLightning } from "./storm";
import { createWake } from "./wake";

const pi = Math.PI;
const impactTime = { hit1: 157, hit2: 191, hit3: 287 };
export function createPainter(
  ctx: CanvasRenderingContext2D,
  images: Record<"sheet" | "armed" | "spear", HTMLImageElement>,
  px: number,
  reduced: boolean,
) {
  const width = ctx.canvas.width,
    height = ctx.canvas.height;
  ctx.imageSmoothingEnabled = false;
  const strike = reduced ? null : createLightning(ctx, 5);
  const drawWake = reduced ? null : createWake(ctx, px, images.armed);
  const drawLance = reduced ? null : createLanceEffects(ctx, px, images.spear);
  let seed = 1793;
  function random() {
    seed = (1664525 * seed + 1013904223) >>> 0;
    return seed / 4294967296;
  }

  const sparks = Array.from({ length: 95 }, () => [
    random() * width,
    random(),
    random() * 1.8,
    random(),
    random(),
  ]);
  const floor = document.createElement("canvas");
  stone();
  function stone() {
    floor.width = width;
    floor.height = height;
    const g = floor.getContext("2d")!,
      u = Math.max(1, Math.round(px * 0.7)),
      tiles = Math.ceil(width / u),
      back = Math.round((height * 0.689) / u);
    function fill(x: number, y: number, w: number, h: number, color: string) {
      g.fillStyle = color;
      g.fillRect(
        Math.floor(x) * u,
        (back + Math.floor(y)) * u,
        Math.ceil(w) * u,
        Math.ceil(h) * u,
      );
    }
    let y = 0,
      row = 0;
    while (y < height / u - back) {
      const h = Math.floor((height / u - back) * (0.045 + 0.014 * row)) + 1;
      let p = -random() * 45;
      while (p < tiles) {
        const b = Math.round(24 + random() * 34 + row * 3.2),
          v = random(),
          k = Math.round(20 + 10 * v + row * 0.48);
        fill(p, y, b, h, "rgb(" + k + "," + (k + 8) + "," + (k + 16) + ")");
        fill(p, y, b, 1, "rgba(137,159,178," + (0.07 + random() * 0.13) + ")");
        fill(p, y + h - 1, b, 1, "#0b111c");
        for (let m = 0; m < 12; m++)
          fill(
            p + random() * (b - 8),
            y + 1 + random() * (h - 2),
            1 + random() * 7,
            1,
            random() > 0.48 ? "#91c6ff10" : "#03050841",
          );
        const sx = (p - tiles / 2) / tiles;
        for (let j = 0; j < h; j++) fill(p + sx * j, y + j, 1, 1, "#070e17");
        p += b;
      }
      y += h;
      row++;
    }
    for (let k = 0; k < width / 9; k++) {
      const a = random(),
        p = a * tiles,
        h = (2 + Math.floor(random() * 7)) * Math.pow(Math.abs(2 * a - 1), 1.8);
      fill(p, -h, random() * 6 + 1, h + 1, "#121b26");
      fill(p, -h, 2 * random() + 1, 1, "#52606b");
    }
    const grad = g.createLinearGradient(0, back * u, 0, height);
    grad.addColorStop(0, "#0c1520d8");
    grad.addColorStop(0.42, "#151d273d");
    grad.addColorStop(0.8, "#08102040");
    grad.addColorStop(1, "#040609ca");
    g.fillStyle = grad;
    g.fillRect(0, back * u, width, height - back * u);
  }
  function glow(
    x: number,
    y: number,
    w: number,
    h: number,
    col: string,
    alpha = 1,
  ) {
    if (!w || !h || alpha <= 0) return;
    ctx.save();
    ctx.globalAlpha = cl(alpha);
    ctx.translate(x, y);
    ctx.scale(w, h);
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, col);
    g.addColorStop(1, "transparent");
    ctx.fillStyle = g;
    ctx.fillRect(-1, -1, 2, 2);
    ctx.restore();
  }
  let danceX = 0,
    danceGround = 0;
  function frame(clip: typeof C.idle, time: number) {
    let k = 0;
    if (clip.loop) time %= clip.duration;
    while (k < clip.count - 1 && time >= clip.durations[k])
      time -= clip.durations[k++];
    return clip.first + k;
  }
  return function paint(pose: Pose, now: number) {
    const {
      mode,
      dir,
      elapsed,
      x,
      ground,
      elevation,
      lights,
      spear,
      canPickUp,
      wakes,
    } = pose;
    ctx.clearRect(0, 0, width, height);

    const fall = mode === "fall",
      cold = mode === "land" ? cl(1 - Math.abs(elapsed - 157) / 280) : 0;
    const loc = Math.round(width / 2 + x);
    let fy = ground - Math.round(elevation);
    const phase = cl(elapsed / C.fall.duration);
    const arc = cl(elevation / (px * 62));
    if (fall)
      fy = Math.round(
        -10 + (ground + 10) * (phase * 0.24 + 0.76 * phase * phase),
      );
    const scale = px,
      time = now / 1000,
      fade = mode === "entry" ? cl(elapsed / 350) : 1;
    ctx.save();
    ctx.globalAlpha = fade;
    glow(
      width / 2,
      height * 0.7,
      width * 0.68,
      height * 0.51,
      "#305273",
      0.46 * fade,
    );
    for (let i = 0; i < 8; i++) {
      glow(
        ((time * 12 + (i * width) / 7) % (1.3 * width)) - 0.15 * width,
        height * 0.68 + Math.sin(time + i * 61) * 13,
        width * 0.24,
        38 + i * 1.5,
        "#82aed0",
        0.12 * fade,
      );
    }
    ctx.drawImage(floor, 0, 0);
    ctx.restore();
    const aura = mode === "entry" ? fade * 0.48 : 0.91;
    glow(loc, fy - 21 * px, px * 43, px * 43, "#87b1d6", 0.69 * aura);
    glow(loc, ground - 5, px * 52, px * 14, "#719fc0", 0.47 * fade);
    if (mode === "dance") {
      danceX = loc;
      danceGround = ground;
    }
    if (lights > 0) drawSpotlights(ctx, lights, danceX, danceGround, time);
    for (const [ox, oy, size, s, q] of sparks) {
      const rise = (oy + time * (0.033 + s * 0.078)) % 1,
        step = Math.round(size + 1);
      ctx.fillStyle = q > 0.43 ? "#eeb661" : "#c0e8fb";
      ctx.globalAlpha =
        (0.36 + 0.18 * Math.sin(time * 3 + s * 8)) * Math.sin(pi * rise) * fade;
      ctx.fillRect(
        Math.round(ox + 8 * Math.sin(time + oy * 8)),
        Math.round(height * 0.755 - rise * height * 0.5),
        step,
        step,
      );
    }
    ctx.globalAlpha = 1;
    if (spear) {
      const sx = Math.round(width / 2 + spear.x);
      const bob = reduced ? 0 : Math.round(2.2 * px * Math.sin(time * 3));
      glow(sx, spear.ground, 26 * px, 3 * px, "#000000", 0.92);
      glow(
        sx,
        spear.ground - 32 * px,
        40 * px,
        43 * px,
        "#b2cbe0",
        canPickUp ? 0.58 : 0.28,
      );
      ctx.drawImage(
        images.spear,
        sx - 32 * px,
        spear.ground - 66 * px + bob,
        64 * px,
        64 * px,
      );
    }
    if (drawWake) for (const path of wakes) drawWake(path);
    if (mode === "entry") {
      strike?.(ground, elapsed);
      return;
    }
    const id = mode === "standUp" ? "crouchIn" : mode,
      anim = C[id],
      idx = frame(
        anim,
        mode === "standUp"
          ? Math.max(0, C.crouchIn.duration - elapsed)
          : elapsed,
      );
    const slide = id === "tackle";
    glow(
      loc,
      ground + 3,
      (slide ? 28 : 20) * scale,
      scale * 2.8,
      "#000000",
      fall ? 0.23 + 0.62 * phase : 0.95 - 0.63 * arc,
    );
    if (id === "diveLand" && !reduced && elapsed < 215)
      glow(
        spear ? loc + dir * px * 16 : width / 2 + pose.impactX,
        ground,
        px * 37,
        px * 12,
        spear ? "#61cfff" : "#ffda53",
        0.88 * (1 - elapsed / 215),
      );
    if (cold && !reduced)
      glow(
        loc,
        ground,
        scale * (48 - cold * 11),
        scale * 12,
        "#96d6ff",
        cold * 0.72,
      );
    if (id === "run" || slide) {
      const start =
        id === "run" ? 0 : cl(elapsed / 156) * cl((720 - elapsed) / 140);
      for (let j = 0; j < 14; j++) {
        const progress = (j * 0.618 + time * 2.8) % 1;
        ctx.globalAlpha = 0.67 * (1 - progress) * (slide ? start : 1);
        ctx.fillStyle = j % 4 ? "#839cb3" : "#ebbe77";
        ctx.fillRect(
          Math.round(loc - dir * scale * (6 + progress * 34)),
          Math.round(ground - (j % 5) * Math.sin(progress * pi) * scale - 3),
          scale,
          scale * 0.68,
        );
      }
      ctx.globalAlpha = 1;
    }
    if (fall) strike?.(ground, elapsed + 548);
    if ((id === "hit1" || id === "hit2" || id === "hit3") && !reduced) {
      const v = impactTime[id];
      glow(
        loc + dir * px * (spear ? 23 : 48),
        ground -
          (spear
            ? id === "hit3"
              ? 12
              : 27
            : { hit1: 12, hit2: 36, hit3: 24 }[id]) *
            px,
        31 * px,
        26 * px,
        spear ? "#49c7ff" : "#ffdb5b",
        0.6 * cl(1 - Math.abs(v - elapsed) / 143),
      );
    }
    if (id === "recoil" && !reduced) {
      const force = cl(1 - Math.abs(elapsed - 180) / 125);
      glow(
        loc + dir * px * 73,
        ground - px * 23,
        54 * px,
        14 * px,
        "#ffe270",
        force,
      );
      ctx.fillStyle = "#fff4a6";
      ctx.fillRect(
        loc + dir * px * 50,
        ground - px * 23,
        dir * px * 68 * force,
        px * force,
      );
    }
    drawLance?.(pose);
    const atlas = spear ? M : M.armed;
    const sheet = spear ? images.sheet : images.armed;
    function sprite(at: number, cell: number, facing: number, opacity: number) {
      ctx.save();
      ctx.translate(Math.round(at), fy);
      ctx.scale(facing, 1);
      ctx.globalAlpha = opacity;
      ctx.drawImage(
        sheet,
        (cell % atlas.cols) * atlas.width,
        Math.floor(cell / atlas.cols) * atlas.height,
        atlas.width,
        atlas.height,
        -atlas.anchor[0] * scale,
        -atlas.anchor[1] * scale,
        atlas.width * scale,
        atlas.height * scale,
      );
      ctx.restore();
    }
    sprite(loc, idx, dir, 1);
    if (fall) {
      for (let j = 0; j < 10; j++) {
        const y = fy - (16 + ((j * 11 + Math.floor(time * 90)) % 31)) * px;
        ctx.fillStyle = j % 2 ? "#a2d5ff7a" : "#68a9f169";
        ctx.fillRect(
          Math.round(loc + px * (j % 2 ? 1 : -1) * (16 + j)),
          y,
          2,
          -12 - j * 3,
        );
      }
    }
  };
}
