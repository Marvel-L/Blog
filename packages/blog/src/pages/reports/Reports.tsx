import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useSearchParams } from 'react-router-dom';
import { ChevronLeft, ChevronRight, Cloud, Copy, Download, LockKeyhole, RefreshCw } from 'lucide-react';
import { Seo } from '@/components/Seo';
import { downloadBlob } from '@/utils/download';
import { useReports } from './useReports';
import { ReportBook } from './ReportBook';
import { PERIODS, isReportPeriod, reportMarkdown, shiftPeriod, validReportDate, type ReportPeriod } from './model';
import './reports.css';

const STORAGE_KEY = 'd-blog-report-selection-v1';

export default function Reports() {
  const [params, setParams] = useSearchParams();
  const rawPeriod = params.get('period') ?? '';
  const rawDate = params.get('date') ?? '';
  const restored = useRef(false);
  const [selection, setSelection] = useState<{ period: ReportPeriod; date: string } | null>(null);
  const [localError, setLocalError] = useState('');
  useEffect(() => {
    let period: ReportPeriod = isReportPeriod(rawPeriod) ? rawPeriod : 'week';
    let date = validReportDate(rawDate) ? rawDate : '';
    if (!restored.current && !rawPeriod && !rawDate) {
      try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null') as {
          period?: string;
          date?: string;
        } | null;
        if (saved?.period && isReportPeriod(saved.period)) period = saved.period;
        if (saved?.date && validReportDate(saved.date)) date = saved.date;
      } catch {
        setLocalError('无法恢复上次选择，已打开本周报告。');
      }
    }
    restored.current = true;
    setSelection((previous) => (previous?.period === period && previous.date === date ? previous : { period, date }));
  }, [rawPeriod, rawDate]);
  const { phase, data, repository, error, reload } = useReports(selection);
  const report = data?.report;
  const [notice, setNotice] = useState('');
  const [copying, setCopying] = useState(false);
  const [portalReady, setPortalReady] = useState(false);
  const mounted = useRef(false);
  const exportEpoch = useRef(0);
  useEffect(() => {
    const generation = exportEpoch;
    mounted.current = true;
    setPortalReady(true);
    return () => {
      mounted.current = false;
      ++generation.current;
    };
  }, []);
  useEffect(() => {
    ++exportEpoch.current;
    setCopying(false);
    setNotice('');
    if (report) {
      try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify({ period: report.period, date: report.anchor }));
      } catch {
        setLocalError('浏览器无法保存报告选择，仍可正常查看。');
      }
    }
  }, [report]);
  const notes = useMemo(() => {
    if (!report) return [];
    const since = report.trackingSince
      ? new Date(report.trackingSince).toLocaleDateString('sv-SE', { timeZone: 'Asia/Shanghai' })
      : '';
    return [
      `Planner、Trend、定稿和周记的操作记录${since ? `自 ${since} 起` : ''}按成功保存统计；未同步的本地改动暂不计入。`,
      '历史每日任务、周记和随想按已有日期补入；历史月任务只精确到月份，计入月报和年报，不计入周报。旧 Trend 和定稿缺少完整操作日期，无法还原此前的新增、编辑次数。',
      'Planner 完成按任务去重，撤销完成后不再计入；已删除任务的新增与完成记录保留。定稿编辑按一次成功保存中的实际内容变化计数。',
      'Anki 评价次数包含重复练习；练习卡片数在整个报告周期去重。文章阅读按未撤销的阅读记录统计，阅读文章数按文章去重。',
      'Repo 提交、仓库文章和说说统一归入 GzzhM。仓库数据截至本次站点构建，文章编辑按提交统计，纯文件移动不算编辑；仓库提交与内容变化分别计数。',
      ...(repository && !repository.complete
        ? [
            repository.reason === 'shallow'
              ? '当前仓库为浅克隆，仓库统计仅包含已获取的提交历史。'
              : '当前构建没有 Git 历史，仓库统计暂不可用。',
          ]
        : []),
    ];
  }, [report, repository]);
  const choose = (period: ReportPeriod, date: string) => {
    if (!validReportDate(date)) return;
    setLocalError('');
    setParams({ period, date }, { replace: true });
  };
  const copy = async () => {
    if (!data || copying) return;
    const current = ++exportEpoch.current;
    setCopying(true);
    setNotice('');
    try {
      await navigator.clipboard.writeText(reportMarkdown(data, notes));
      if (mounted.current && current === exportEpoch.current) setNotice('报告已复制');
    } catch {
      if (mounted.current && current === exportEpoch.current) setNotice('复制失败，请下载 Markdown');
    } finally {
      if (mounted.current && current === exportEpoch.current) setCopying(false);
    }
  };
  const download = () => {
    if (!data) return;
    try {
      downloadBlob(
        new Blob([reportMarkdown(data, notes)], { type: 'text/markdown;charset=utf-8' }),
        `${PERIODS[data.report.period]}-${data.report.start}.md`,
      );
      setNotice('报告已下载');
    } catch {
      setNotice('下载失败，请重试或复制报告');
    }
  };
  return (
    <div className="reports-page">
      <Seo title="周报 · 月报 · 年报" description="按账号回顾计划、创作、学习与仓库活动。" url="/reports" noindex />
      <h1 className="sr-only">周报、月报、年报</h1>
      {phase === 'unauthorized' ? (
        <div className="reports-empty">
          <LockKeyhole size={24} aria-hidden="true" />
          <p>登录后查看你的周报、月报和年报</p>
          <button className="report-button" onClick={() => window.dispatchEvent(new Event('dblog-account-open'))}>
            登录账号
          </button>
        </div>
      ) : phase === 'error' ? (
        <div className="reports-empty">
          <p role="alert">{error}</p>
          <button className="report-button" onClick={() => void reload()}>
            重新加载
          </button>
        </div>
      ) : !report || !data ? (
        <div className="reports-empty" role="status">
          <RefreshCw size={20} className="report-spinning" aria-hidden="true" />
          <p>正在整理报告…</p>
        </div>
      ) : (
        <>
          <div className="report-toolbar">
            <div className="report-periods" aria-label="报告周期">
              {(Object.keys(PERIODS) as ReportPeriod[]).map((period) => (
                <button
                  key={period}
                  aria-pressed={report.period === period}
                  onClick={() => choose(period, report.anchor)}
                >
                  {PERIODS[period]}
                </button>
              ))}
            </div>
            <div className="report-export">
              <button className="report-button" disabled={copying} onClick={() => void copy()}>
                <Copy size={14} aria-hidden="true" />
                {copying ? '复制中…' : '复制'}
              </button>
              <button className="report-button" onClick={download}>
                <Download size={14} aria-hidden="true" />
                Markdown
              </button>
            </div>
          </div>
          <div className="report-heading">
            <div>
              <p className="report-account">
                {data.user.username || data.user.login} <span> / {PERIODS[report.period]}</span>
              </p>
              <p className="report-date-title">
                {report.period === 'year'
                  ? `${report.start.slice(0, 4)} 年`
                  : report.period === 'month'
                    ? `${report.start.slice(0, 4)} 年 ${Number(report.start.slice(5, 7))} 月`
                    : `${report.start.slice(5).replace('-', '.')} — ${report.end.slice(5).replace('-', '.')}`}
              </p>
              <p className="report-date-caption">
                {report.start} — {report.end}
              </p>
            </div>
            <div className="report-date-controls">
              <button
                className="report-icon-button"
                aria-label="上一期"
                disabled={report.start <= '1970-01-01'}
                onClick={() => choose(report.period, shiftPeriod(report, -1))}
              >
                <ChevronLeft size={17} />
              </button>
              {report.period === 'year' ? (
                <input
                  aria-label="报告年份"
                  type="number"
                  min="1970"
                  max={report.today.slice(0, 4)}
                  value={report.anchor.slice(0, 4)}
                  onChange={(event) => {
                    if (/^\d{4}$/.test(event.target.value) && event.target.value <= report.today.slice(0, 4))
                      choose('year', `${event.target.value}-01-01`);
                  }}
                />
              ) : (
                <input
                  aria-label={report.period === 'month' ? '报告月份' : '报告日期'}
                  type={report.period === 'month' ? 'month' : 'date'}
                  min={report.period === 'month' ? '1970-01' : '1970-01-01'}
                  max={report.today.slice(0, report.period === 'month' ? 7 : 10)}
                  value={report.anchor.slice(0, report.period === 'month' ? 7 : 10)}
                  onChange={(event) =>
                    choose(report.period, `${event.target.value}${report.period === 'month' ? '-01' : ''}`)
                  }
                />
              )}
              <button
                className="report-icon-button"
                aria-label="下一期"
                disabled={shiftPeriod(report, 1) > report.today}
                onClick={() => choose(report.period, shiftPeriod(report, 1))}
              >
                <ChevronRight size={17} />
              </button>
              <button className="report-button" onClick={() => choose(report.period, report.today)}>
                本{report.period === 'week' ? '周' : report.period === 'month' ? '月' : '年'}
              </button>
            </div>
          </div>
          <div className="report-status" role="status" aria-live="polite">
            {notice || localError}
          </div>
          <ReportBook report={report} userId={data.user.id} />
          <details className="report-notes">
            <summary>统计口径与历史数据</summary>
            <ul>
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
            {repository?.head && <p>仓库版本：{repository.head.slice(0, 7)}</p>}
          </details>
        </>
      )}
      {portalReady &&
        phase !== 'unauthorized' &&
        createPortal(
          <div className="report-floating">
            <button
              className="report-refresh"
              aria-label="刷新报告"
              title="重新读取云端报告"
              disabled={phase === 'loading'}
              onClick={() => void reload()}
            >
              {phase === 'loading' ? <RefreshCw size={19} className="report-spinning" /> : <Cloud size={21} />}
            </button>
          </div>,
          document.body,
        )}
    </div>
  );
}
