import { describe, expect, it } from 'vitest';
import {
  activityTotal,
  mergeRepository,
  reportBuckets,
  reportMarkdown,
  shiftPeriod,
  validateReport,
  type ActivityReport,
} from './model';

const report = (): ActivityReport => ({
  period: 'month',
  anchor: '2024-02-20',
  start: '2024-02-01',
  end: '2024-02-29',
  today: '2026-12-10',
  timeZone: 'Asia/Shanghai',
  trackingSince: null,
  repositoryOwner: false,
  metrics: { 'anki.reviewed': 5, 'anki.unique': 2, 'anki.correct': 3 },
  buckets: [{ date: '2024-02-10', metrics: { 'anki.reviewed': 5 } }],
  entries: [],
  activeDates: ['2024-02-10'],
  detailTotal: 0,
});
const repository = {
  version: 1 as const,
  head: '1'.repeat(40),
  complete: true,
  reason: '',
  entries: [
    {
      id: 'repo:one',
      metric: 'repo.committed',
      date: '2024-02-10',
      title: '修改',
      href: `https://github.com/Marvel-L/Blog/commit/${'1'.repeat(40)}`,
      precision: 'day' as const,
      historical: false,
    },
    {
      id: 'repo:outside',
      metric: 'repo.committed',
      date: '2024-03-01',
      title: '下期',
      href: `https://github.com/Marvel-L/Blog/commit/${'2'.repeat(40)}`,
      precision: 'day' as const,
      historical: false,
    },
  ],
};
describe('activity reports', () => {
  it('only attributes repository data to the server-authorized owner', () => {
    expect(mergeRepository(report(), repository).metrics['repo.committed']).toBeUndefined();
    const merged = mergeRepository({ ...report(), repositoryOwner: true }, repository);
    expect(merged.metrics['repo.committed']).toBe(1);
    expect(merged.activeDates).toEqual(['2024-02-10']);
    expect(merged.buckets[0].metrics).toEqual({ 'anki.reviewed': 5, 'repo.committed': 1 });
    expect(merged.detailTotal).toBe(1);
  });
  it('builds complete leap-month and year axes and shifts calendar periods', () => {
    expect(reportBuckets(report())).toHaveLength(29);
    expect(reportBuckets(report())[28].date).toBe('2024-02-29');
    expect(shiftPeriod(report(), 1)).toBe('2024-03-01');
    const year = { ...report(), period: 'year' as const, start: '2024-01-01', end: '2024-12-31' };
    expect(reportBuckets(year)).toHaveLength(12);
    expect(shiftPeriod(year, -1)).toBe('2023-01-01');
  });
  it('keeps derived card/rating counts out of the operation total', () => {
    expect(activityTotal(report().metrics)).toBe(5);
  });
  it('exports account metrics, real details and preview limitations', () => {
    const data = { user: { id: 'a', login: 'alice', name: 'Alice' }, report: { ...report(), detailTotal: 800 } };
    const text = reportMarkdown(data, ['历史记录说明']);
    expect(text).toContain('# 月报 · 2024-02-01 — 2024-02-29');
    expect(text).toContain('Anki 评价次数：5');
    expect(text).toContain('共 800 条');
    expect(text).toContain('历史记录说明');
  });
  it('rejects malformed metrics and unsafe detail links', () => {
    const data = { user: { id: 'a', login: 'alice', name: 'Alice' }, report: report() };
    expect(validateReport(data)).toBe(data);
    expect(() => validateReport({ ...data, report: { ...report(), metrics: { 'anki.reviewed': -1 } } })).toThrow();
    expect(() =>
      validateReport({
        ...data,
        report: { ...report(), entries: [{ ...repository.entries[0], href: 'javascript:alert(1)' }], detailTotal: 1 },
      }),
    ).toThrow();
  });
});
