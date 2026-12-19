import { useCallback, useEffect, useRef, useState } from 'react';

const MAX_RECORD_MS = 20000;

export function useShadowRecorder(resetKey, volume = 1.0) {
  const supported =
    typeof window !== 'undefined' &&
    typeof navigator !== 'undefined' &&
    Boolean(navigator.mediaDevices?.getUserMedia) &&
    typeof window.MediaRecorder !== 'undefined';

  const [isRecording, setIsRecording] = useState(false);
  const [audioUrl, setAudioUrl] = useState(null);
  const [isPlayingBack, setIsPlayingBack] = useState(false);
  const [error, setError] = useState(null);

  const recorderRef = useRef(null);
  const streamRef = useRef(null);
  const audioRef = useRef(null);
  const timerRef = useRef(null);
  const urlRef = useRef(null);

  const stopStream = useCallback(() => {
    clearTimeout(timerRef.current);
    streamRef.current?.getTracks?.().forEach((t) => t.stop());
    streamRef.current = null;
  }, []);

  const clearRecording = useCallback(() => {
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current = null;
    }
    setIsPlayingBack(false);
    if (urlRef.current) {
      URL.revokeObjectURL(urlRef.current);
      urlRef.current = null;
    }
    setAudioUrl(null);
    setError(null);
  }, []);

  useEffect(() => {
    if (recorderRef.current?.state === 'recording') {
      try {
        recorderRef.current.stop();
      } catch {
        // ignore
      }
    }
    stopStream();
    setIsRecording(false);
    clearRecording();
  }, [resetKey, stopStream, clearRecording]);

  useEffect(() => {
    return () => {
      stopStream();
      clearRecording();
    };
  }, [stopStream, clearRecording]);

  const toggleRecord = useCallback(async () => {
    if (!supported) {
      setError('此瀏覽器不支援麥克風錄音');
      return;
    }

    if (isRecording) {
      try {
        recorderRef.current?.stop();
      } catch {
        // ignore
      }
      setIsRecording(false);
      stopStream();
      return;
    }

    setError(null);
    clearRecording();
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const chunks = [];
      const recorder = new window.MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data && ev.data.size > 0) chunks.push(ev.data);
      };
      recorder.onstop = () => {
        stopStream();
        setIsRecording(false);
        if (chunks.length > 0) {
          const blob = new Blob(chunks, { type: recorder.mimeType || 'audio/webm' });
          const nextUrl = URL.createObjectURL(blob);
          urlRef.current = nextUrl;
          setAudioUrl(nextUrl);
        }
      };

      recorder.start();
      setIsRecording(true);
      timerRef.current = setTimeout(() => {
        if (recorder.state === 'recording') {
          recorder.stop();
        }
      }, MAX_RECORD_MS);
    } catch {
      stopStream();
      setIsRecording(false);
      setError('無法存取麥克風，請確認瀏覽器權限');
    }
  }, [supported, isRecording, stopStream, clearRecording]);

  useEffect(() => {
    if (audioRef.current) {
      audioRef.current.volume = Math.max(0, Math.min(1, Number(volume) || 0));
    }
  }, [volume]);

  const togglePlayback = useCallback(() => {
    if (!audioUrl) return;
    if (isPlayingBack && audioRef.current) {
      audioRef.current.pause();
      audioRef.current.currentTime = 0;
      setIsPlayingBack(false);
      return;
    }

    const audio = new Audio(audioUrl);
    audio.volume = Math.max(0, Math.min(1, Number(volume) || 0));
    audioRef.current = audio;
    audio.onended = () => setIsPlayingBack(false);
    audio.onerror = () => setIsPlayingBack(false);
    audio
      .play()
      .then(() => setIsPlayingBack(true))
      .catch(() => setIsPlayingBack(false));
  }, [audioUrl, isPlayingBack, volume]);

  return {
    supported,
    isRecording,
    hasRecording: Boolean(audioUrl),
    isPlayingBack,
    error,
    toggleRecord,
    togglePlayback,
    clearRecording,
  };
}
