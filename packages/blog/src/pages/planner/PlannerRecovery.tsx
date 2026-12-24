import { useEffect, useRef, useState } from 'react';
import { downloadBlob } from '@/utils/download';
import { apiOrigin, plannerRead } from './api';
import { goalCount, parsePlannerState, samePlannerData, type MonthlyPlannerState } from './model';
import { parsePlannerResponse } from './sync';

type Entry = { revision: number; taskCount: number; updatedAt: string };
type Props = {
  userId: string;
  token: string;
  current: MonthlyPlannerState;
  revision?: number;
  blocked: boolean;
  onRestore: (state: MonthlyPlannerState, revision: number) => void;
};
function HistoryBrowser({ userId, token, current, revision, blocked, onRestore }: Props) {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [preview, setPreview] = useState<{ label: string; state: MonthlyPlannerState; base?: number } | null>(null);
  const [error, setError] = useState('');
  const [reload, setReload] = useState(0);
  const [loadingPreview, setLoadingPreview] = useState(false);
  const selection = useRef<AbortController | null>(null);
  const [notice, setNotice] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    setError('');
    setEntries(null);
    void (async () => {
      try {
        const data = await plannerRead(apiOrigin(), token, '/history', controller.signal);
        if (
          data.user?.id !== userId ||
          !Array.isArray(data.entries) ||
          !data.entries.every(
            (e: Entry) =>
              e &&
              Number.isSafeInteger(e.revision) &&
              e.revision > 0 &&
              Number.isSafeInteger(e.taskCount) &&
              e.taskCount >= 0 &&
              typeof e.updatedAt === 'string' &&
              Number.isFinite(Date.parse(e.updatedAt)),
          )
        ) {
          throw new Error('无法验证当前账号的历史版本');
        }
        if (!controller.signal.aborted) setEntries(data.entries);
      } catch (cause) {
        if (!controller.signal.aborted) setError((cause as Error).message);
      }
    })();
    return () => controller.abort();
  }, [userId, token, reload, revision]);
  useEffect(() => () => selection.current?.abort(), []);

  const select = async (source: Entry | File) => {
    selection.current?.abort();
    const controller = new AbortController();
    selection.current = controller;
    setPreview(null);
    setNotice('');
    setError('');
    setLoadingPreview(true);
    try {
      let state: MonthlyPlannerState, label: string;
      if ('revision' in source) {
        const result = parsePlannerResponse(
          await plannerRead(apiOrigin(), token, `/history/${source.revision}`, controller.signal),
        );
        if (result.user.id !== userId || result.planner.revision !== source.revision || !result.planner.state)
          throw new Error('无法验证所选版本');
        state = result.planner.state;
        label = `第 ${source.revision} 版`;
      } else {
        if (source.size > 3 * 1024 * 1024) throw new Error('备份文件不能超过 3 MB');
        state = parsePlannerState(await source.text());
        if (new Blob([JSON.stringify(state)]).size > 2 * 1024 * 1024)
          throw new Error('月计划数据超过云端 2 MB 限制，无法恢复');
        label = source.name;
      }
      if (!controller.signal.aborted) setPreview({ state, label, base: revision });
    } catch (cause) {
      if (!controller.signal.aborted) setError((cause as Error).message);
    } finally {
      if (!controller.signal.aborted) setLoadingPreview(false);
    }
  };
  const same = preview && samePlannerData(current, preview.state);
  return (
    <div className="planner-history-body">
      <p>保留最近 30 个被替换的云端版本，恢复范围为所有月份。</p>
      {entries === null && !error && <p role="status">正在读取版本…</p>}
      {entries?.length === 0 && <p>暂无历史版本。也可以选择月计划 JSON 备份。</p>}
      {!!entries?.length && (
        <ul aria-label="月计划历史版本">
          {entries.map((e) => (
            <li key={e.revision}>
              <button type="button" onClick={() => void select(e)}>
                第 {e.revision} 版 · {e.taskCount} 条 ·{' '}
                {new Date(e.updatedAt).toLocaleString('zh-CN', { hour12: false })}
              </button>
            </li>
          ))}
        </ul>
      )}
      <button
        type="button"
        onClick={() => {
          try {
            downloadBlob(new Blob([JSON.stringify(current)], { type: 'application/json' }), 'monthly-planner.json');
          } catch {
            setError('无法导出当前月计划，请重试');
          }
        }}
      >
        导出当前月计划 JSON
      </button>
      <label>
        从 JSON 备份预览
        <input
          type="file"
          accept=".json,application/json"
          onChange={(event) => {
            const file = event.currentTarget.files?.[0];
            event.currentTarget.value = '';
            if (file) void select(file);
          }}
        />
      </label>
      {loadingPreview && <p role="status">正在读取备份…</p>}
      {preview && (
        <div className="planner-history-preview">
          <strong>预览：{preview.label}</strong>
          <p>
            当前 {goalCount(current)} 条 → 恢复后 {goalCount(preview.state)} 条。当前云端内容会保留为历史版本。
          </p>
          <div className="planner-history-months">
            {Object.entries(preview.state.months)
              .filter(([, tasks]) => tasks.length)
              .sort(([a], [b]) => a.localeCompare(b))
              .map(([month, tasks]) => (
                <details key={month}>
                  <summary>
                    {month} · {tasks.length} 条
                  </summary>
                  <ol>
                    {tasks.map((t) => (
                      <li key={t.id}>
                        {t.completed ? '☑' : '☐'} {t.text}
                      </li>
                    ))}
                  </ol>
                </details>
              ))}
          </div>
          {blocked || preview.base !== revision || preview.base === undefined ? (
            <p>请先完成当前同步，再重新选择备份。</p>
          ) : same ? (
            <p>和当前月计划相同，无需恢复。</p>
          ) : (
            <button
              type="button"
              onClick={() => {
                try {
                  onRestore(preview.state, preview.base!);
                  setPreview(null);
                  setNotice('恢复请求已提交，请查看上方月度同步状态。');
                } catch (cause) {
                  setError((cause as Error).message);
                }
              }}
            >
              确认恢复全部月份
            </button>
          )}
        </div>
      )}
      {notice && <p role="status">{notice}</p>}
      {error && (
        <p role="alert">
          {error}{' '}
          <button
            type="button"
            onClick={() => {
              setPreview(null);
              setReload((n) => n + 1);
            }}
          >
            重新读取
          </button>
        </p>
      )}
    </div>
  );
}

export function PlannerRecovery(props: Props) {
  const [open, setOpen] = useState(false);
  return (
    <div className="planner-history">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)}>
        月计划历史与恢复
      </button>
      {open && <HistoryBrowser {...props} />}
    </div>
  );
}
