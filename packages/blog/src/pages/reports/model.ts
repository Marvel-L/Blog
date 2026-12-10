import type { CloudUser } from '@/cloud/api';

export type ReportPeriod = 'week' | 'month' | 'year';
export const PERIODS: Record<ReportPeriod, string> = { week: '周报', month: '月报', year: '年报' };
export interface ReportEntry {
  id: string;
  metric: string;
  date: string;
  precision: 'day' | 'month';
  title: string;
  href: string;
  historical: boolean;
  rating?: string;
}
export interface ReportBucket {
  date: string;
  metrics: Record<string, number>;
}
export interface ActivityReport {
  period: ReportPeriod;
  anchor: string;
  start: string;
  end: string;
  today: string;
  timeZone: string;
  trackingSince: string | null;
  repositoryOwner: boolean;
  metrics: Record<string, number>;
  buckets: ReportBucket[];
  entries: ReportEntry[];
  detailTotal: number;
  activeDates: string[];
}
export interface ReportResponse {
  user: CloudUser;
  report: ActivityReport;
}
export interface RepositoryActivity {
  version: 1;
  head: string | null;
  complete: boolean;
  reason: string;
  entries: ReportEntry[];
}
export const METRIC_LABELS: Record<string, string> = {
  'planner_daily.created': '每日任务新增',
  'planner_daily.completed': '每日任务完成',
  'planner_daily.edited': '每日任务编辑',
  'planner_monthly.created': '月度任务新增',
  'planner_monthly.completed': '月度任务完成',
  'planner_monthly.edited': '月度任务编辑',
  'drafts.created': '定稿新增',
  'drafts.edited': '定稿编辑',
  'trend.created': 'Trend 新增',
  'trend.edited': 'Trend 编辑',
  'journal.created': '周记新增',
  'journal.edited': '周记编辑',
  'thoughts.created': '当天随想新增',
  'thoughts.edited': '当天随想编辑',
  'shuoshuo.created': '说说新增',
  'shuoshuo.edited': '说说编辑',
  'posts.created': '文章新增',
  'posts.edited': '文章编辑',
  'repo.committed': '仓库提交',
  'anki.created': 'Anki 新增卡片',
  'anki.reviewed': 'Anki 评价次数',
  'anki.unique': 'Anki 练习卡片数',
  'anki.correct': 'Anki 正确',
  'anki.hard': 'Anki 忘记 / 模糊',
  'anki.wrong': 'Anki 错误',
  'anki.custom': 'Anki 自定义间隔',
  'reading.completed': '文章阅读次数',
  'reading.unique': '阅读文章数',
};
export const GROUPS = [
  {
    id: 'planner',
    title: 'Planner',
    color: '#5c8575',
    metrics: [
      'planner_daily.created',
      'planner_daily.completed',
      'planner_monthly.created',
      'planner_monthly.completed',
    ],
    sources: ['planner_daily', 'planner_monthly'],
  },
  { id: 'drafts', title: '定稿', color: '#b5825b', metrics: ['drafts.created', 'drafts.edited'], sources: ['drafts'] },
  { id: 'trend', title: 'Trend', color: '#718ab1', metrics: ['trend.created', 'trend.edited'], sources: ['trend'] },
  {
    id: 'journal',
    title: '周记与说说',
    color: '#ac7c89',
    metrics: ['journal.created', 'thoughts.created', 'shuoshuo.created'],
    sources: ['journal', 'thoughts', 'shuoshuo'],
  },
  { id: 'posts', title: '文章', color: '#9a915f', metrics: ['posts.created', 'posts.edited'], sources: ['posts'] },
  {
    id: 'anki',
    title: 'Anki',
    color: '#8c82ab',
    metrics: ['anki.created', 'anki.reviewed', 'anki.unique'],
    sources: ['anki'],
  },
  {
    id: 'reading',
    title: '文章阅读',
    color: '#5c909c',
    metrics: ['reading.completed', 'reading.unique'],
    sources: ['reading'],
  },
  { id: 'repo', title: 'Repo', color: '#8c9297', metrics: ['repo.committed'], sources: ['repo'] },
] as const;
export const validReportDate = (value: string) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  value >= '1970-01-01' &&
  value <= '2100-12-31' &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;
export const isReportPeriod = (value: string): value is ReportPeriod => Object.hasOwn(PERIODS, value);
const isCounts = (value: unknown): value is Record<string, number> =>
  !!value &&
  typeof value === 'object' &&
  !Array.isArray(value) &&
  Object.entries(value).every(
    ([key, count]) => Object.hasOwn(METRIC_LABELS, key) && Number.isSafeInteger(count) && (count as number) >= 0,
  );
const validEntry = (entry: ReportEntry) =>
  entry &&
  typeof entry.id === 'string' &&
  Object.hasOwn(METRIC_LABELS, entry.metric) &&
  validReportDate(entry.date) &&
  ['day', 'month'].includes(entry.precision) &&
  typeof entry.title === 'string' &&
  typeof entry.href === 'string' &&
  (/^\/(?!\/)/.test(entry.href) || /^https:\/\/github\.com\/Marvel-L\/Blog\/commit\/[0-9a-f]{40}$/.test(entry.href)) &&
  typeof entry.historical === 'boolean';
export function validateReport(raw: ReportResponse): ReportResponse {
  const report = raw?.report;
  if (
    !raw?.user?.id ||
    !report ||
    !isReportPeriod(report.period) ||
    ![report.anchor, report.start, report.end, report.today].every(
      (day) => typeof day === 'string' && validReportDate(day),
    ) ||
    report.start > report.end ||
    report.timeZone !== 'Asia/Shanghai' ||
    typeof report.repositoryOwner !== 'boolean' ||
    (report.trackingSince !== null &&
      (typeof report.trackingSince !== 'string' || !Number.isFinite(Date.parse(report.trackingSince)))) ||
    !isCounts(report.metrics) ||
    !Array.isArray(report.entries) ||
    !report.entries.every(validEntry) ||
    !Array.isArray(report.activeDates) ||
    !report.activeDates.every(validReportDate) ||
    !Number.isSafeInteger(report.detailTotal) ||
    report.detailTotal < report.entries.length ||
    !Array.isArray(report.buckets) ||
    !report.buckets.every(
      (b) =>
        b &&
        typeof b.date === 'string' &&
        (report.period === 'year' ? /^\d{4}-(0[1-9]|1[0-2])$/.test(b.date) : validReportDate(b.date)) &&
        isCounts(b.metrics),
    )
  ) {
    throw new Error('报告数据格式异常，请刷新重试');
  }
  return raw;
}
export function mergeRepository(report: ActivityReport, repository: RepositoryActivity | null): ActivityReport {
  if (!report.repositoryOwner || !repository) return report;
  if (repository.version !== 1 || !Array.isArray(repository.entries) || !repository.entries.every(validEntry)) {
    throw new Error('仓库统计数据格式异常，请刷新重试');
  }
  const entries = repository.entries.filter(
    (entry) => entry.date >= report.start && entry.date <= report.end && entry.date <= report.today,
  );
  const metrics = { ...report.metrics };
  const buckets = new Map(report.buckets.map((bucket) => [bucket.date, { ...bucket.metrics }]));
  const activeDates = new Set(report.activeDates);
  for (const entry of entries) {
    metrics[entry.metric] = (metrics[entry.metric] ?? 0) + 1;
    const date = report.period === 'year' ? entry.date.slice(0, 7) : entry.date;
    const bucket = buckets.get(date) ?? {};
    bucket[entry.metric] = (bucket[entry.metric] ?? 0) + 1;
    buckets.set(date, bucket);
    activeDates.add(entry.date);
  }
  return {
    ...report,
    metrics,
    buckets: [...buckets].sort(([a], [b]) => a.localeCompare(b)).map(([date, values]) => ({ date, metrics: values })),
    entries: [...report.entries, ...entries].sort((a, b) => b.date.localeCompare(a.date) || a.id.localeCompare(b.id)),
    detailTotal: report.detailTotal + entries.length,
    activeDates: [...activeDates].sort(),
  };
}
export const sourceFor = (metric: string) => metric.split('.')[0];
export const groupFor = (metric: string) =>
  GROUPS.find((group) => (group.sources as readonly string[]).includes(sourceFor(metric)));
export const isPrimaryMetric = (metric: string) =>
  !['anki.unique', 'anki.correct', 'anki.hard', 'anki.wrong', 'anki.custom', 'reading.unique'].includes(metric);
export const activityTotal = (metrics: Record<string, number>) =>
  Object.entries(metrics).reduce((total, [metric, count]) => total + (isPrimaryMetric(metric) ? count : 0), 0);
export function shiftPeriod(report: ActivityReport, direction: number) {
  const date = new Date(`${report.start}T00:00:00Z`);
  if (report.period === 'week') date.setUTCDate(date.getUTCDate() + direction * 7);
  if (report.period === 'month') date.setUTCMonth(date.getUTCMonth() + direction);
  if (report.period === 'year') date.setUTCFullYear(date.getUTCFullYear() + direction);
  return date.toISOString().slice(0, 10);
}
export function reportBuckets(report: ActivityReport) {
  const values = new Map(report.buckets.map((bucket) => [bucket.date, bucket.metrics]));
  const result: ReportBucket[] = [];
  const date = new Date(`${report.start}T00:00:00Z`);
  while (date.toISOString().slice(0, 10) <= report.end) {
    const day = date.toISOString().slice(0, report.period === 'year' ? 7 : 10);
    result.push({ date: day, metrics: values.get(day) ?? {} });
    if (report.period === 'year') date.setUTCMonth(date.getUTCMonth() + 1);
    else date.setUTCDate(date.getUTCDate() + 1);
  }
  return result;
}
const singleLine = (text: string) => text.replace(/\s+/g, ' ').replace(/([\\`*_[\]<>])/g, '\\$1');
export function reportMarkdown(response: ReportResponse, notes: string[]) {
  const { user, report } = response;
  const lines = [
    `# ${PERIODS[report.period]} · ${report.start} — ${report.end}`,
    '',
    `账号：${singleLine(user.username || user.login)} · Asia/Shanghai`,
    '',
    '## 分维度统计',
    '',
  ];
  for (const group of GROUPS) {
    const metrics = Object.entries(report.metrics).filter(([metric]) => groupFor(metric)?.id === group.id);
    lines.push(
      `### ${group.title}`,
      '',
      ...(metrics.length ? metrics.map(([metric, count]) => `- ${METRIC_LABELS[metric]}：${count}`) : ['- 本期无记录']),
      '',
    );
  }
  lines.push('## 活动明细', '');
  for (const entry of report.entries) {
    lines.push(
      `- ${entry.precision === 'month' ? entry.date.slice(0, 7) : entry.date} · ${METRIC_LABELS[entry.metric]} · ${singleLine(entry.title)}${entry.historical ? '（历史补入）' : ''}`,
    );
  }
  if (report.detailTotal > report.entries.length)
    lines.push('', `明细仅展示最近 ${report.entries.length} 条，共 ${report.detailTotal} 条；上方统计包含全量记录。`);
  if (notes.length) lines.push('', '## 统计说明', '', ...notes.map((note) => `- ${note}`));
  return lines.join('\n') + '\n';
}
