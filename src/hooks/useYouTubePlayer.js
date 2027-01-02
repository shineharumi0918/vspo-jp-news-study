import { useCallback, useEffect, useRef, useState } from 'react';

let ytApiPromise = null;

function loadYouTubeIframeApi(timeoutMs = 5000) {
  if (typeof window === 'undefined') return Promise.resolve(null);
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise((resolve) => {
    let settled = false;
    const finish = (val) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(val);
    };

    const timer = setTimeout(() => finish(null), timeoutMs);
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      try {
        prevReady?.();
      } catch {
        // ignore
      }
      finish(window.YT || null);
    };

    const existing = document.querySelector('script[src="https://www.youtube.com/iframe_api"]');
    if (!existing) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      script.onerror = () => finish(null);
      document.head.appendChild(script);
    }
  });

  return ytApiPromise;
}

function applyPlayerVolume(player, volume) {
  if (!player) return;
  const pct = Math.round(Math.max(0, Math.min(1, Number(volume) || 0)) * 100);
  try {
    if (pct === 0) {
      player.mute?.();
      player.setVolume?.(0);
    } else {
      player.unMute?.();
      player.setVolume?.(pct);
    }
  } catch {
    // ignore
  }
}

export function useYouTubePlayer({
  videoId,
  preferredRate = 1.0,
  volume = 1.0,
  enabled = false,
  trackTime = false,
}) {
  const containerRef = useRef(null);
  const playerRef = useRef(null);
  const loadedVideoIdRef = useRef(null);
  const pendingActionRef = useRef(null);
  const volumeRef = useRef(volume);
  const rateRef = useRef(preferredRate);
  volumeRef.current = volume;
  rateRef.current = preferredRate;

  const [ready, setReady] = useState(false);
  const [useFallbackIframe, setUseFallbackIframe] = useState(false);
  const [playbackRate, setPlaybackRateState] = useState(preferredRate);
  const [loopA, setLoopA] = useState(null);
  const [loopB, setLoopB] = useState(null);
  const [currentTimeSec, setCurrentTimeSec] = useState(0);
  const [fallbackSeek, setFallbackSeek] = useState(null);

  // 切換影片時重置 A-B 循環、進度秒數與 fallback seek
  useEffect(() => {
    setLoopA(null);
    setLoopB(null);
    setCurrentTimeSec(0);
    setFallbackSeek(null);
  }, [videoId]);

  // 同步全域語速
  useEffect(() => {
    setPlaybackRateState(preferredRate);
    try {
      playerRef.current?.setPlaybackRate?.(preferredRate);
    } catch {
      // ignore
    }
  }, [preferredRate]);

  // 同步全域音量（0.0–1.0）
  useEffect(() => {
    if (ready) {
      applyPlayerVolume(playerRef.current, volume);
    }
  }, [volume, ready]);

  // 僅於 enabled === true（點擊縮圖／時間戳啟動後）才載入 YouTube IFrame API，首屏零第三方 JS 開銷
  useEffect(() => {
    if (!enabled || !videoId || useFallbackIframe) return undefined;
    let cancelled = false;

    loadYouTubeIframeApi().then((YT) => {
      if (cancelled) return;
      if (!YT?.Player || !containerRef.current) {
        setUseFallbackIframe(true);
        return;
      }

      if (playerRef.current) {
        if (loadedVideoIdRef.current !== videoId) {
          loadedVideoIdRef.current = videoId;
          try {
            playerRef.current.cueVideoById(videoId);
          } catch {
            // ignore
          }
        }
        return;
      }

      loadedVideoIdRef.current = videoId;
      try {
        playerRef.current = new YT.Player(containerRef.current, {
          videoId,
          playerVars: {
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            autoplay: 1,
          },
          events: {
            onReady: (ev) => {
              if (cancelled) return;
              setReady(true);
              try {
                ev.target.setPlaybackRate(rateRef.current);
              } catch {
                // ignore
              }
              applyPlayerVolume(ev.target, volumeRef.current);

              const pending = pendingActionRef.current;
              pendingActionRef.current = null;
              if (pending?.seconds != null) {
                try {
                  ev.target.seekTo(pending.seconds, true);
                  if (pending.autoPlay) ev.target.playVideo();
                } catch {
                  // ignore
                }
              } else {
                try {
                  ev.target.playVideo();
                } catch {
                  // ignore
                }
              }
            },
          },
        });
      } catch {
        setUseFallbackIframe(true);
      }
    });

    return () => {
      cancelled = true;
    };
  }, [enabled, videoId, useFallbackIframe]);

  // 卸載時釋放播放器
  useEffect(() => {
    return () => {
      try {
        playerRef.current?.destroy?.();
      } catch {
        // ignore
      }
      playerRef.current = null;
      loadedVideoIdRef.current = null;
    };
  }, []);

  // 僅在展開互動字幕且播放器就緒時追蹤播放秒數，整數秒變動才更新 state，平時零輪詢開銷
  useEffect(() => {
    if (!trackTime || !ready) return undefined;
    const interval = setInterval(() => {
      const player = playerRef.current;
      if (!player?.getCurrentTime) return;
      try {
        const now = Math.max(0, Math.floor(Number(player.getCurrentTime()) || 0));
        setCurrentTimeSec((prev) => (prev === now ? prev : now));
      } catch {
        // ignore
      }
    }, 350);
    return () => clearInterval(interval);
  }, [trackTime, ready]);

  // A–B 區間循環監控
  useEffect(() => {
    if (loopA === null || loopB === null || loopB <= loopA) return undefined;
    const interval = setInterval(() => {
      const player = playerRef.current;
      if (!player?.getCurrentTime) return;
      try {
        const now = player.getCurrentTime();
        if (typeof now === 'number' && now >= loopB) {
          player.seekTo(loopA, true);
        }
      } catch {
        // ignore
      }
    }, 250);
    return () => clearInterval(interval);
  }, [loopA, loopB]);

  const seekTo = useCallback(
    (seconds, autoPlay = true) => {
      const safeSec = Math.max(0, Math.floor(Number(seconds) || 0));
      if (playerRef.current?.seekTo && ready) {
        try {
          playerRef.current.seekTo(safeSec, true);
          if (autoPlay && playerRef.current.playVideo) {
            playerRef.current.playVideo();
          }
          return;
        } catch {
          // fallback below
        }
      }
      pendingActionRef.current = { seconds: safeSec, autoPlay };
      setFallbackSeek({ seconds: safeSec, nonce: Date.now() });
    },
    [ready]
  );

  const seekRelative = useCallback((deltaSeconds) => {
    const player = playerRef.current;
    if (!player?.getCurrentTime || !player?.seekTo) return;
    try {
      const current = Number(player.getCurrentTime()) || 0;
      const duration = Number(player.getDuration?.()) || 0;
      const target = Math.max(
        0,
        duration > 0 ? Math.min(duration - 1, current + deltaSeconds) : current + deltaSeconds
      );
      player.seekTo(target, true);
    } catch {
      // ignore
    }
  }, []);

  const setRate = useCallback((nextRate) => {
    setPlaybackRateState(nextRate);
    try {
      playerRef.current?.setPlaybackRate?.(nextRate);
    } catch {
      // ignore
    }
  }, []);

  const markLoopPoint = useCallback(() => {
    const player = playerRef.current;
    if (!player?.getCurrentTime) return;
    try {
      const now = Math.max(0, Math.floor(Number(player.getCurrentTime()) || 0));
      if (loopA === null) {
        setLoopA(now);
        setLoopB(null);
      } else if (loopB === null) {
        if (now > loopA + 1) {
          setLoopB(now);
          player.seekTo(loopA, true);
        } else {
          setLoopA(now);
        }
      } else {
        setLoopA(null);
        setLoopB(null);
      }
    } catch {
      // ignore
    }
  }, [loopA, loopB]);

  const setLoopRange = useCallback(
    (startSec, endSec) => {
      const safeStart = Math.max(0, Math.floor(Number(startSec) || 0));
      const safeEnd = Math.max(safeStart + 2, Math.floor(Number(endSec) || safeStart + 6));
      setLoopA(safeStart);
      setLoopB(safeEnd);
      seekTo(safeStart, true);
    },
    [seekTo]
  );

  const clearLoop = useCallback(() => {
    setLoopA(null);
    setLoopB(null);
  }, []);

  return {
    containerRef,
    ready,
    useFallbackIframe,
    fallbackSeek,
    playbackRate,
    loopA,
    loopB,
    currentTimeSec,
    seekTo,
    seekRelative,
    setRate,
    markLoopPoint,
    setLoopRange,
    clearLoop,
  };
}
