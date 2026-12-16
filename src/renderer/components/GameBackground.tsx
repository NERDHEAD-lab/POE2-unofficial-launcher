import { useCallback, useEffect, useRef, useState } from "react";

import ThemeRevalidator from "./ThemeRevalidator";
import bgPoe from "../assets/poe1/bg-keepers.png";
import bgPoe2 from "../assets/poe2/bg-forest.webp";
import { useGameBackground } from "../hooks/useGameBackground";
import BackgroundWorker from "../utils/displayBackground.worker?worker&inline";

import type { AppConfig } from "../../shared/types";
import type { BackgroundRequest } from "../utils/displayBackground";

type Game = AppConfig["activeGame"];
type Source = Pick<BackgroundRequest, "source" | "hash">;

function pixelHeight(frameHeight: number) {
  return Math.ceil((frameHeight * window.devicePixelRatio) / 2) * 2;
}

function usePixelHeight(frameHeight: number) {
  const [height, setHeight] = useState(() => pixelHeight(frameHeight));

  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    let media: MediaQueryList;
    const update = () => {
      media?.removeEventListener("change", update);
      media = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
      media.addEventListener("change", update);
      clearTimeout(timer);
      timer = setTimeout(() => {
        const next = pixelHeight(frameHeight);
        if (next > 0) setHeight(next);
      }, 250);
    };
    update();
    return () => {
      clearTimeout(timer);
      media.removeEventListener("change", update);
    };
  }, [frameHeight]);
  return height;
}

function useDisplayImage(game: Game, { source, hash }: Source, height: number) {
  const optimize =
    source === bgPoe ||
    source === bgPoe2 ||
    /^asset:\/\/.*\.(png|webp|jpe?g)$/i.test(source);
  const [image, setImage] = useState<{ source: string; url: string }>();
  useEffect(() => {
    if (!optimize || !height) return;

    let worker: Worker;
    let cancelled = false;
    const fallback = () => {
      worker?.terminate();
      if (!cancelled) setImage({ source, url: source });
    };
    try {
      worker = new BackgroundWorker();
      worker.onerror = fallback;
      worker.onmessage = async ({ data }: MessageEvent<Blob | null>) => {
        worker.terminate();
        if (!data) return fallback();
        const url = URL.createObjectURL(data);
        const img = new Image();
        img.src = url;
        try {
          await img.decode();
          if (!cancelled) {
            setImage({ source, url });
            return;
          }
        } catch {
          fallback();
        }
        URL.revokeObjectURL(url);
      };
      worker.postMessage({
        game,
        source: new URL(source, document.baseURI).href,
        hash,
        height,
      } satisfies BackgroundRequest);
    } catch {
      fallback();
    }
    return () => {
      cancelled = true;
      worker?.terminate();
    };
  }, [game, source, hash, height, optimize]);

  return !optimize && source ? { source, url: source } : image;
}

// A fading frame may still use the previous theme after its replacement is ready.
function useBackgroundUrls(
  one: string | undefined,
  two: string | undefined,
  frame: string,
) {
  const live = useRef(new Set<string>());
  useEffect(() => {
    const urls = [one, two, frame];
    for (const url of live.current) {
      if (!urls.includes(url)) {
        URL.revokeObjectURL(url);
        live.current.delete(url);
      }
    }
    for (const url of urls) if (url?.startsWith("blob:")) live.current.add(url);
  }, [one, two, frame]);
  useEffect(() => {
    const urls = live.current;
    return () => {
      for (const url of urls) URL.revokeObjectURL(url);
    };
  }, []);
}

interface Props {
  game: Game;
  cache: AppConfig["themeCache"];
  ready: boolean;
  frameHeight: number;
}

export default function GameBackground({
  game,
  cache,
  ready,
  frameHeight,
}: Props) {
  const height = usePixelHeight(frameHeight);
  const [verified, setVerified] = useState<Partial<Record<Game, Source>>>({});
  const onSource = useCallback((id: Game, source: string, hash: string) => {
    setVerified((prev) => ({ ...prev, [id]: { source, hash } }));
  }, []);
  const getSource = (id: Game) =>
    verified[id] ?? {
      source: ready ? (cache[id]?.assetPath ?? "") : "",
      hash: cache[id]?.hash ?? "",
    };

  const one = useDisplayImage("POE1", getSource("POE1"), height);
  const two = useDisplayImage("POE2", getSource("POE2"), height);
  const current = game === "POE1" ? one : two;
  const { bgImage: url, bgOpacity } = useGameBackground(
    current?.url ?? "",
    ready && !!current,
    current?.source,
  );
  useBackgroundUrls(one?.url, two?.url, url);

  return (
    <>
      <ThemeRevalidator onSource={onSource} />
      <div
        id="app-background"
        style={{
          backgroundImage: url
            ? `linear-gradient(rgba(0, 0, 0, 0.5), rgba(0, 0, 0, 0.5)), url('${url}')`
            : undefined,
          opacity: bgOpacity,
          transition: "opacity 0.4s ease-in-out",
          position: "absolute",
          inset: 0,
          backgroundSize: "cover",
          backgroundPosition: "center top",
          zIndex: 0,
        }}
      />
    </>
  );
}
