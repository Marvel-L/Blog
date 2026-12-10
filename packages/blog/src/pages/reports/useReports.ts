import { useCallback, useEffect, useRef, useState } from 'react';
import { CloudError, cloudRequest } from '@/cloud/api';
import {
  mergeRepository,
  validateReport,
  type ReportPeriod,
  type ReportResponse,
  type RepositoryActivity,
} from './model';

export async function loadRepositoryActivity(): Promise<RepositoryActivity> {
  const module = await import('../../../../../generated/repository-activity.json');
  return module.default as RepositoryActivity;
}
export function useReports(selection: { period: ReportPeriod; date: string } | null) {
  const [phase, setPhase] = useState<'loading' | 'ready' | 'unauthorized' | 'error'>('loading');
  const [data, setData] = useState<ReportResponse | null>(null);
  const [repository, setRepository] = useState<RepositoryActivity | null>(null);
  const [error, setError] = useState('');
  const epoch = useRef(0);
  const controller = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const load = useCallback(async () => {
    if (!selection) return;
    const current = ++epoch.current;
    controller.current?.abort();
    const read = new AbortController();
    controller.current = read;
    setPhase('loading');
    setData(null);
    setRepository(null);
    setError('');
    try {
      const query = new URLSearchParams({ period: selection.period });
      if (selection.date) query.set('date', selection.date);
      const response = validateReport(
        await cloudRequest<ReportResponse>(`/reports?${query}`, {
          signal: AbortSignal.any([read.signal, AbortSignal.timeout(15000)]),
        }),
      );
      if (!mounted.current || read.signal.aborted || current !== epoch.current) return;
      if (response.report.period !== selection.period || (selection.date && response.report.anchor !== selection.date))
        throw new Error('报告日期不一致，请刷新重试');
      if (response.report.entries.some((entry) => entry.metric === 'reading.completed')) {
        const posts = await import('../../../../../generated/posts.json');
        if (!mounted.current || read.signal.aborted || current !== epoch.current) return;
        const titles = new Map(posts.default.map((post) => [post.id, post.title]));
        response.report.entries = response.report.entries.map((entry) =>
          entry.metric === 'reading.completed' ? { ...entry, title: titles.get(entry.title) ?? entry.title } : entry,
        );
      }
      let repo: RepositoryActivity | null = null;
      if (response.report.repositoryOwner) {
        repo = await loadRepositoryActivity();
        if (!mounted.current || read.signal.aborted || current !== epoch.current) return;
      }
      setData({ ...response, report: mergeRepository(response.report, repo) });
      setRepository(repo);
      setPhase('ready');
    } catch (cause) {
      if (!mounted.current || read.signal.aborted || current !== epoch.current) return;
      setPhase(cause instanceof CloudError && cause.status === 401 ? 'unauthorized' : 'error');
      setError(cause instanceof Error ? cause.message : '报告加载失败，请重试');
    }
  }, [selection]);
  useEffect(() => {
    const generation = epoch;
    mounted.current = true;
    void load();
    const changed = () => {
      ++generation.current;
      controller.current?.abort();
      setData(null);
      setRepository(null);
      void load();
    };
    window.addEventListener('dblog-account-change', changed);
    return () => {
      mounted.current = false;
      ++generation.current;
      controller.current?.abort();
      window.removeEventListener('dblog-account-change', changed);
    };
  }, [load]);
  return { phase, data, repository, error, reload: load };
}
