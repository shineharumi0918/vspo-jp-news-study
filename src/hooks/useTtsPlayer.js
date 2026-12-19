import { useCallback, useEffect, useState } from 'react';
import {
  getActiveQueueId,
  getActiveSpeakingId,
  isTtsSupported,
  playTtsQueue,
  speakJapanese,
  stopSpeaking,
  subscribeActiveQueueId,
  subscribeActiveSpeakingId,
} from '../utils/tts';

function matchesScope(id, scopeToken) {
  if (!id || !scopeToken) return Boolean(id);
  return id.includes(scopeToken);
}

/**
 * 支援 scopeToken 過濾訂閱：點選單一文章的朗讀按鈕時，僅該卡片會重繪，其餘卡片零重繪。
 */
export function useTtsPlayer({ rate = 1.0, volume = 1.0, scopeToken = null, queueScope = null, onNoVoice } = {}) {
  const [speakingId, setSpeakingId] = useState(() => {
    const current = getActiveSpeakingId();
    return matchesScope(current, scopeToken) ? current : null;
  });
  const [activeQueueId, setActiveQueueId] = useState(() => {
    const current = getActiveQueueId();
    return !queueScope || current === queueScope ? current : null;
  });
  const ttsAvailable = isTtsSupported();

  useEffect(() => {
    const unsubSpeak = subscribeActiveSpeakingId((nextId) => {
      const scoped = matchesScope(nextId, scopeToken) ? nextId : null;
      setSpeakingId((prev) => (prev === scoped ? prev : scoped));
    });
    const unsubQueue = subscribeActiveQueueId((nextQ) => {
      const scopedQ = !queueScope || nextQ === queueScope ? nextQ : null;
      setActiveQueueId((prev) => (prev === scopedQ ? prev : scopedQ));
    });
    return () => {
      unsubSpeak();
      unsubQueue();
    };
  }, [scopeToken, queueScope]);

  const toggleSpeak = useCallback(
    (id, text) => {
      if (getActiveSpeakingId() === id && !getActiveQueueId()) {
        stopSpeaking();
        return;
      }
      speakJapanese(text, { id, rate, volume, onNoVoice });
    },
    [rate, volume, onNoVoice]
  );

  const toggleQueue = useCallback(
    (queueId, items) => {
      if (getActiveQueueId() === queueId) {
        stopSpeaking();
        return;
      }
      playTtsQueue(queueId, items, { rate, volume, onNoVoice });
    },
    [rate, volume, onNoVoice]
  );

  return { speakingId, activeQueueId, ttsAvailable, toggleSpeak, toggleQueue, stopSpeaking };
}
