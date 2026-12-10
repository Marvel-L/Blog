import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ChevronLeft, ChevronRight, Search } from 'lucide-react';
import { Link } from 'react-router-dom';
import {
  GROUPS,
  METRIC_LABELS,
  activityTotal,
  groupFor,
  isPrimaryMetric,
  reportBuckets,
  type ActivityReport,
  type ReportEntry,
} from './model';

const numbers = new Intl.NumberFormat('zh-CN');
const SUMMARY = { id: 'summary', title: '本期总结' };
const moduleKey = (user: string) => `d-blog-report-module-v1:${user}`;

export function ReportBook({ report, userId }: { report: ActivityReport; userId: string }) {
  const pages = useMemo(
    () => [...GROUPS.filter((group) => group.id !== 'repo' || report.repositoryOwner), SUMMARY],
    [report.repositoryOwner],
  );
  const [selected, setSelected] = useState('planner');
  const [storageError, setStorageError] = useState('');
  const root = useRef<HTMLElement>(null);
  const turned = useRef(false);
  const touch = useRef<{ x: number; y: number } | null>(null);
  useEffect(() => {
    try {
      const saved = localStorage.getItem(moduleKey(userId));
      setSelected(saved && pages.some((page) => page.id === saved) ? saved : 'planner');
      setStorageError('');
    } catch {
      setSelected('planner');
      setStorageError('浏览器无法恢复上次阅读的模块。');
    }
  }, [userId, pages]);
  const index = Math.max(
    0,
    pages.findIndex((page) => page.id === selected),
  );
  const current = pages[index];
  useEffect(() => {
    if (!turned.current) return;
    turned.current = false;
    if (root.current && root.current.getBoundingClientRect().top < 80) {
      root.current.scrollIntoView({ block: 'start', behavior: 'auto' });
    }
  }, [current.id]);
  const select = (id: string) => {
    if (!pages.some((page) => page.id === id)) return;
    turned.current = id !== current.id;
    setSelected(id);
    try {
      localStorage.setItem(moduleKey(userId), id);
      setStorageError('');
    } catch {
      setStorageError('浏览器无法保存阅读位置，仍可继续翻页。');
    }
  };
  const flip = (direction: number) => {
    const next = pages[index + direction];
    if (next) select(next.id);
  };
  const keyDown = (event: KeyboardEvent<HTMLElement>) => {
    const target = event.target as HTMLElement;
    if (
      event.altKey ||
      event.ctrlKey ||
      event.metaKey ||
      target.closest('input,select,textarea,[contenteditable="true"]')
    )
      return;
    if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      event.preventDefault();
      flip(event.key === 'ArrowLeft' ? -1 : 1);
    }
  };
  return (
    <section
      ref={root}
      className="report-book"
      aria-label="按模块阅读报告"
      aria-keyshortcuts="ArrowLeft ArrowRight"
      tabIndex={0}
      onKeyDown={keyDown}
    >
      <div className="report-book-toolbar">
        <p className="report-page-position" aria-live="polite">
          {String(index + 1).padStart(2, '0')} <span>/ {String(pages.length).padStart(2, '0')}</span>
        </p>
        <select aria-label="选择统计模块" value={current.id} onChange={(event) => select(event.target.value)}>
          {pages.map((page) => (
            <option key={page.id} value={page.id}>
              {page.title}
            </option>
          ))}
        </select>
      </div>
      <div
        className="report-reading"
        onTouchStart={(event) => {
          touch.current = null;
          if ((event.target as HTMLElement).closest('button,a,input,select,textarea,summary,[contenteditable="true"]'))
            return;
          const point = event.touches[0];
          touch.current = point ? { x: point.clientX, y: point.clientY } : null;
        }}
        onTouchEnd={(event) => {
          const start = touch.current;
          const end = event.changedTouches[0];
          touch.current = null;
          if (!start || !end) return;
          const dx = end.clientX - start.x,
            dy = end.clientY - start.y;
          if (Math.abs(dx) >= 55 && Math.abs(dx) > Math.abs(dy) * 1.4) flip(dx < 0 ? 1 : -1);
        }}
        onTouchCancel={() => {
          touch.current = null;
        }}
      >
        {current.id === 'summary' ? (
          <ReportSummary key={`summary:${report.period}:${report.anchor}`} report={report} onSelect={select} />
        ) : (
          <ModulePage key={`${current.id}:${report.period}:${report.anchor}`} id={current.id} report={report} />
        )}
      </div>
      <nav className="report-page-navigation" aria-label="模块翻页">
        <button
          className="report-page-arrow"
          aria-label="上一模块"
          title={pages[index - 1]?.title}
          disabled={index === 0}
          onClick={() => flip(-1)}
        >
          <ChevronLeft size={18} aria-hidden="true" />
          <span>{pages[index - 1]?.title ?? '第一页'}</span>
        </button>
        <div className="report-page-dots">
          {pages.map((page) => (
            <button
              key={page.id}
              aria-label={`查看${page.title}`}
              aria-current={current.id === page.id ? 'page' : undefined}
              onClick={() => select(page.id)}
            >
              <span />
            </button>
          ))}
        </div>
        <button
          className="report-page-arrow"
          aria-label="下一模块"
          title={pages[index + 1]?.title}
          disabled={index === pages.length - 1}
          onClick={() => flip(1)}
        >
          <span>{pages[index + 1]?.title ?? '最后一页'}</span>
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </nav>
      {storageError && (
        <p className="report-preview-note" role="status">
          {storageError}
        </p>
      )}
    </section>
  );
}

function ModulePage({ id, report }: { id: string; report: ActivityReport }) {
  const group = GROUPS.find((entry) => entry.id === id)!;
  const [bucket, setBucket] = useState('');
  const [search, setSearch] = useState('');
  const [visible, setVisible] = useState(5);
  const scoped = useMemo(() => {
    const matches = (metric: string) => groupFor(metric)?.id === id;
    const filter = (metrics: Record<string, number>) =>
      Object.fromEntries(Object.entries(metrics).filter(([metric]) => matches(metric)));
    return {
      ...report,
      metrics: filter(report.metrics),
      buckets: report.buckets.map((entry) => ({ ...entry, metrics: filter(entry.metrics) })),
      entries: report.entries.filter((entry) => matches(entry.metric)),
    };
  }, [report, id]);
  const total = activityTotal(scoped.metrics);
  const metricKeys = [...group.metrics];
  const filtered = useMemo(
    () =>
      scoped.entries.filter(
        (entry) =>
          (!bucket || entry.date.startsWith(bucket)) &&
          (!search.trim() ||
            `${entry.title} ${METRIC_LABELS[entry.metric]}`
              .toLocaleLowerCase()
              .includes(search.trim().toLocaleLowerCase())),
      ),
    [scoped, bucket, search],
  );
  return (
    <article className="report-module-page" aria-label={`${group.title}统计`}>
      <header className="report-module-heading">
        <div>
          <p className="report-module-eyebrow">本期记录</p>
          <h2>{group.title}</h2>
        </div>
        <p className="report-module-total">
          <strong>{numbers.format(total)}</strong>
          <span>次操作</span>
        </p>
      </header>
      <dl className={`report-module-metrics${metricKeys.length > 3 ? ' report-module-metrics-many' : ''}`}>
        {metricKeys.map((metric) => (
          <div key={metric}>
            <dt>{METRIC_LABELS[metric]}</dt>
            <dd>{numbers.format(report.metrics[metric] ?? 0)}</dd>
          </div>
        ))}
      </dl>
      {id === 'anki' && total > 0 && (
        <p className="report-rating-note">
          ✅ 正确 {report.metrics['anki.correct'] ?? 0} · ❌ 忘记 {report.metrics['anki.hard'] ?? 0} · 😩 错误{' '}
          {report.metrics['anki.wrong'] ?? 0} · 自定义 {report.metrics['anki.custom'] ?? 0}
        </p>
      )}
      {total > 0 ? (
        <ActivityChart
          report={scoped}
          selected={bucket}
          onSelect={(date) => {
            setBucket((value) => (value === date ? '' : date));
            setVisible(5);
          }}
        />
      ) : (
        <div className="report-module-empty">
          <span className="report-empty-line" />
          <p>本期还没有{group.title}记录</p>
        </div>
      )}
      <details className="report-module-details">
        <summary>
          查看本模块明细 <span>{numbers.format(total)} 条</span>
        </summary>
        <div className="report-filters">
          <label className="report-search">
            <Search size={14} aria-hidden="true" />
            <input
              aria-label="搜索活动明细"
              placeholder="搜索本模块内容"
              value={search}
              onChange={(event) => {
                setSearch(event.target.value);
                setVisible(5);
              }}
            />
          </label>
          {bucket && (
            <button className="report-button" onClick={() => setBucket('')}>
              {bucket} ×
            </button>
          )}
        </div>
        {total > scoped.entries.length && (
          <p className="report-preview-note">已加载 {scoped.entries.length} 条明细，统计包含本模块全部记录。</p>
        )}
        {filtered.length ? (
          <EntryList entries={filtered.slice(0, visible)} />
        ) : (
          <p className="report-no-records">{search || bucket ? '没有匹配的活动记录' : '本期暂无活动记录'}</p>
        )}
        {filtered.length > visible && (
          <button className="report-button report-more" onClick={() => setVisible((value) => value + 5)}>
            再看 5 条（剩余 {filtered.length - visible} 条）
          </button>
        )}
      </details>
    </article>
  );
}

function ReportSummary({ report, onSelect }: { report: ActivityReport; onSelect: (id: string) => void }) {
  const count = (metric: string) => report.metrics[metric] ?? 0;
  const completed = count('planner_daily.completed') + count('planner_monthly.completed');
  const groups = GROUPS.filter((group) => group.id !== 'repo' || report.repositoryOwner);
  return (
    <article className="report-summary-page" aria-label="报告总结">
      <header className="report-module-heading">
        <div>
          <p className="report-module-eyebrow">回顾全部模块</p>
          <h2>本期总结</h2>
        </div>
        <span className="report-summary-mark">Review</span>
      </header>
      <div className="report-overview">
        {[
          { label: '记录操作', value: activityTotal(report.metrics) },
          { label: '活跃天数', value: report.activeDates.length },
          { label: '完成任务', value: completed },
          { label: '阅读次数', value: count('reading.completed') },
        ].map((item) => (
          <div key={item.label}>
            <span>{item.label}</span>
            <strong>{numbers.format(item.value)}</strong>
          </div>
        ))}
      </div>
      <div className="report-summary-prose">
        <p>
          计划推进：新增 {count('planner_daily.created') + count('planner_monthly.created')} 项任务，完成 {completed}{' '}
          项。
        </p>
        <p>
          创作与记录：新增 {count('drafts.created')} 篇定稿、{count('posts.created')} 篇文章、{count('journal.created')}{' '}
          天周记、{count('thoughts.created')} 条随想与 {count('shuoshuo.created')} 条说说。
        </p>
        <p>
          学习与阅读：Anki 新增 {count('anki.created')} 张卡片，评价 {count('anki.reviewed')} 次；阅读{' '}
          {count('reading.unique')} 篇文章，共 {count('reading.completed')} 次。
          {report.repositoryOwner && `仓库提交 ${count('repo.committed')} 次。`}
        </p>
      </div>
      <table className="report-summary-table">
        <caption className="sr-only">全部模块汇总</caption>
        <tbody>
          {groups.map((group) => {
            const metrics = Object.entries(report.metrics).filter(([metric]) => groupFor(metric)?.id === group.id);
            const keys = [
              ...new Set([
                ...group.metrics,
                ...metrics.filter(([metric]) => isPrimaryMetric(metric)).map(([metric]) => metric),
              ]),
            ];
            return (
              <tr key={group.id}>
                <th scope="row">
                  <button onClick={() => onSelect(group.id)}>
                    {group.title}
                    <ChevronRight size={12} aria-hidden="true" />
                  </button>
                </th>
                <td>{keys.map((metric) => `${METRIC_LABELS[metric]} ${numbers.format(count(metric))}`).join(' · ')}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <details className="report-module-details">
        <summary>查看整体活动趋势</summary>
        <ActivityChart report={report} selected="" onSelect={() => {}} interactive={false} />
      </details>
    </article>
  );
}

function EntryList({ entries }: { entries: ReportEntry[] }) {
  return (
    <ol className="report-entries">
      {entries.map((entry) => (
        <li key={entry.id}>
          <time dateTime={entry.date}>
            {entry.precision === 'month' ? entry.date.slice(0, 7) : entry.date.slice(5)}
          </time>
          <span className="report-entry-kind">{METRIC_LABELS[entry.metric]}</span>
          {entry.href.startsWith('/') ? (
            <Link to={entry.href}>{entry.title}</Link>
          ) : (
            <a href={entry.href} target="_blank" rel="noreferrer">
              {entry.title}
            </a>
          )}
          {entry.historical && <span className="report-history-label">历史</span>}
        </li>
      ))}
    </ol>
  );
}

function ActivityChart({
  report,
  selected,
  onSelect,
  interactive = true,
}: {
  report: ActivityReport;
  selected: string;
  onSelect: (date: string) => void;
  interactive?: boolean;
}) {
  const buckets = useMemo(() => reportBuckets(report), [report]);
  const maximum = Math.max(1, ...buckets.map((bucket) => activityTotal(bucket.metrics)));
  return (
    <section className="report-chart" aria-label="活动趋势">
      <div className="report-chart-heading">
        <span>{report.period === 'year' ? '按月' : '按天'}的活动节奏</span>
        <span>{interactive ? '点击日期筛选明细' : '全部模块'}</span>
      </div>
      <div className="report-chart-plot">
        <div className="report-chart-axis">
          <span>{numbers.format(maximum)}</span>
          <span>0</span>
        </div>
        <div className="report-chart-bars">
          {buckets.map((bucket, index) => {
            const total = activityTotal(bucket.metrics),
              future = bucket.date > report.today.slice(0, bucket.date.length);
            const label = `${bucket.date}：${total} 次操作`;
            const bars = (
              <span
                className="report-bar-stack"
                style={{ height: `${Math.max(total ? 3 : 0, (total / maximum) * 100)}%` }}
              >
                {GROUPS.map((group) => {
                  const value = Object.entries(bucket.metrics).reduce(
                    (sum, [metric, count]) =>
                      sum + (groupFor(metric)?.id === group.id && isPrimaryMetric(metric) ? count : 0),
                    0,
                  );
                  return value > 0 ? (
                    <span key={group.id} style={{ height: `${(value / total) * 100}%`, background: group.color }} />
                  ) : null;
                })}
              </span>
            );
            return (
              <div className={`report-chart-column${future ? ' report-future' : ''}`} key={bucket.date}>
                {interactive ? (
                  <button
                    aria-label={label}
                    aria-pressed={selected === bucket.date}
                    title={label}
                    disabled={future}
                    onClick={() => onSelect(bucket.date)}
                  >
                    {bars}
                  </button>
                ) : (
                  <div className="report-chart-static" role="img" aria-label={label}>
                    {bars}
                  </div>
                )}
                <span className="report-chart-tick">
                  {report.period === 'year'
                    ? `${Number(bucket.date.slice(5))}月`
                    : index === 0 || index === buckets.length - 1 || index % (buckets.length > 14 ? 5 : 1) === 0
                      ? bucket.date.slice(8)
                      : ''}
                </span>
              </div>
            );
          })}
        </div>
      </div>
    </section>
  );
}
