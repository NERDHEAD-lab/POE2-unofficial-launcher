import { useEffect, useState } from "react";

export function useGameBackground(
  target: string,
  ready: boolean,
  source = target,
) {
  const [frame, setFrame] = useState<{
    image: string;
    source: string;
    hidden: boolean;
  }>();
  // A sharper copy of the same background can replace the current frame in place.
  if (
    ready &&
    (!frame || (frame.source === source && frame.image !== target))
  ) {
    setFrame({ image: target, source, hidden: frame?.hidden ?? false });
  }

  useEffect(() => {
    if (!frame || !ready) return;
    if (frame.source !== source) {
      // Retarget immediately if the old image has already faded out.
      const swap = setTimeout(
        () => setFrame({ image: target, source, hidden: true }),
        frame.hidden ? 0 : 400,
      );
      return () => clearTimeout(swap);
    }
    if (frame.hidden) {
      const reveal = setTimeout(
        () => setFrame({ image: target, source, hidden: false }),
        50,
      );
      return () => clearTimeout(reveal);
    }
  }, [frame, target, source, ready]);

  return {
    bgImage: frame?.image ?? target,
    bgOpacity:
      ready && frame && (frame.source !== source || frame.hidden) ? 0 : 1,
  };
}
