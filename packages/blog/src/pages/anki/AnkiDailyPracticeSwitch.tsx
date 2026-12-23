import { useEffect, useRef, useState } from 'react';
import { updateDeckDailyPractice, type AnkiDeckSummary } from './anki-api';

export function AnkiDailyPracticeSwitch({
  enabled,
  label,
  onChange,
}: {
  enabled: boolean;
  label: string;
  onChange: (enabled: boolean, signal: AbortSignal) => Promise<void>;
}) {
  const [confirmed, setConfirmed] = useState(enabled);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const request = useRef<AbortController | null>(null);
  useEffect(() => setConfirmed(enabled), [enabled]);
  useEffect(() => () => request.current?.abort(), []);

  const toggle = async () => {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError('');
    const next = !confirmed;
    try {
      await onChange(next, AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]));
      if (!controller.signal.aborted) setConfirmed(next);
    } catch (cause) {
      if (!controller.signal.aborted) setError(cause instanceof Error ? cause.message : '开关保存失败，请重试');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setBusy(false);
    }
  };

  return (
    <div className="anki-daily-practice-control">
      <button
        type="button"
        role="switch"
        aria-label={label}
        aria-checked={confirmed}
        aria-busy={busy}
        disabled={busy}
        className="anki-daily-practice-switch"
        title="关闭后不参与今日练习，仍可在卡片库中随机浏览"
        onClick={() => void toggle()}
      >
        <span>今日练习</span>
        <span className="anki-daily-practice-track" aria-hidden="true">
          <span />
        </span>
        <span className="anki-daily-practice-state">{busy ? '保存中' : confirmed ? '开启' : '关闭'}</span>
      </button>
      {error && (
        <p role="alert" className="anki-daily-practice-error">
          {error}
        </p>
      )}
    </div>
  );
}

export function AnkiDeckDailyPracticeSwitch({ deck, onSaved }: { deck: AnkiDeckSummary; onSaved?: () => void }) {
  return (
    <AnkiDailyPracticeSwitch
      enabled={deck.dailyPracticeEnabled !== false}
      label={`${deck.name}参与今日练习`}
      onChange={async (enabled, signal) => {
        const saved = await updateDeckDailyPractice(deck.id, enabled, signal);
        if (saved.dailyPracticeEnabled !== enabled) throw new Error('开关保存结果无效，请刷新后重试');
        if (!signal.aborted) onSaved?.();
      }}
    />
  );
}
