import { api } from '../api';
import { Badge, tone, useLoad } from '../components';
import type { HomeData } from '../types';
import { fmtDate, navigate } from '../util';

const QUICK_ENTRIES = [
  { label: '生成测试用例', sub: '将需求拆解为可执行用例', icon: '☰', go: () => navigate('quick', { preset: 'case_gen' }) },
  { label: 'Bug 分析', sub: '定位现象、证据和回归范围', icon: '◉', go: () => navigate('analysis/bug_analysis') },
  { label: '日志分析', sub: '还原调用链与异常节点', icon: '▤', go: () => navigate('analysis/log_analysis') },
  { label: 'SQL 分析', sub: '检查正确性、性能和一致性', icon: '▦', go: () => navigate('analysis/sql_analysis') },
  { label: '生成回归清单', sub: '从改动与历史风险生成范围', icon: '☑', go: () => navigate('quick', { preset: 'regression_plan' }) },
  { label: '生成测试报告', sub: '汇总多来源形成质量结论', icon: '▥', go: () => navigate('reports') },
];

export default function Home() {
  const { data, error, loading, reload } = useLoad(() => api<HomeData>('/home'));

  if (loading && !data) return <div className="empty">加载中…</div>;
  if (error) return <div className="card">加载失败：{error} <button className="btn btn-sm" onClick={reload}>重试</button></div>;
  if (!data) return null;

  const statCards = [
    { label: '待补充', value: data.stats.pendingFill, sub: '缺少必要信息', cls: 'yellow' },
    { label: '待审核', value: data.stats.pendingReview, sub: '需要人工确认', cls: 'yellow' },
    { label: '执行中', value: data.stats.inProgress, sub: '回归与全链路', cls: 'blue' },
    { label: '阻塞', value: data.stats.blocked, sub: '需要优先处理', cls: 'red' },
    { label: '高风险', value: data.stats.highRisk, sub: 'P0 任务与用例', cls: 'red' },
    { label: '不可上线', value: data.stats.cannotRelease, sub: '当前质量结论', cls: 'red' },
  ];

  return (
    <div className="page-wrap">
      <div className="banner">
        <div>
          <div className="banner-kicker">GOOD DAY · QA</div>
          <div className="banner-title">今天从哪里开始？</div>
          <div className="banner-sub">任务、用例、知识与质量结论都在一个工作台内完成。</div>
        </div>
        <button className="btn btn-dark" onClick={() => navigate('quick')}>✦ 创建智能任务</button>
      </div>

      <div className="stats-grid">
        {statCards.map((s) => (
          <div key={s.label} className={`stat ${s.cls}`}>
            <div className="stat-label">{s.label}</div>
            <div className="stat-num">{s.value}</div>
            <div className="stat-sub">{s.sub}</div>
          </div>
        ))}
      </div>

      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">快捷入口</div>
              <div className="card-sub" style={{ marginBottom: 0 }}>每项任务都内置智能输入</div>
            </div>
            <a className="muted" href="#/quick">查看全部 ›</a>
          </div>
          <div className="quick-grid">
            {QUICK_ENTRIES.map((q) => (
              <button key={q.label} className="quick-item" onClick={q.go}>
                <span className="quick-ico">{q.icon}</span>
                <span style={{ flex: 1 }}>
                  <b>{q.label}</b>
                  <span className="muted">{q.sub}</span>
                </span>
                <span className="muted">›</span>
              </button>
            ))}
          </div>
        </div>

        <div className="card">
          <div className="card-head">
            <div>
              <div className="card-title">数据资产</div>
              <div className="card-sub" style={{ marginBottom: 0 }}>SQLite 实时统计</div>
            </div>
          </div>
          {[
            { label: '测试用例', value: data.assets.cases, to: 'cases' },
            { label: '任务记录', value: data.assets.tasks, to: 'tasks' },
            { label: '知识条目', value: data.assets.knowledge, to: 'knowledge' },
            { label: '测试报告', value: data.assets.reports, to: 'reports' },
          ].map((a) => (
            <div key={a.label} className="asset-row" onClick={() => navigate(a.to)}>
              <span>{a.label}</span>
              <span><b>{a.value}</b> <span className="muted">›</span></span>
            </div>
          ))}
        </div>
      </div>

      <div className="card mt16">
        <div className="card-head">
          <div>
            <div className="card-title">最近任务</div>
            <div className="card-sub" style={{ marginBottom: 0 }}>点击查看详情</div>
          </div>
        </div>
        <div className="table-wrap">
          <table className="tbl">
            <thead>
              <tr><th>任务</th><th>类型</th><th>模块</th><th>风险</th><th>审核</th><th>更新时间</th></tr>
            </thead>
            <tbody>
              {data.recentTasks.map((t) => (
                <tr key={t.id} className="clickable" onClick={() => navigate('tasks', { open: t.id })}>
                  <td>
                    <div className="cell-title">{t.title}</div>
                    <div className="cell-sub">task_{t.id}</div>
                  </td>
                  <td>{t.typeLabel}</td>
                  <td>{t.nodePath || <span className="muted">未分类</span>}</td>
                  <td><Badge>{t.risk}</Badge></td>
                  <td><Badge value={t.status}>{t.status}</Badge></td>
                  <td className="muted">{fmtDate(t.updatedAt)}</td>
                </tr>
              ))}
              {data.recentTasks.length === 0 && (
                <tr><td colSpan={6} className="empty">还没有任务，去「快捷任务」创建第一个吧</td></tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {data.latestReport && (
        <div className={`card mt16`} style={{ borderLeft: `4px solid var(--${tone(data.latestReport.conclusion) === 'red' ? 'red' : 'yellow-dark'})` }}>
          <div className="row">
            <b>最新测试报告：</b>
            <a href={`#/reports?open=${data.latestReport.id}`}>{data.latestReport.title}</a>
            <Badge value={data.latestReport.conclusion || ''}>{data.latestReport.conclusion || '待定'}</Badge>
            <span className="muted">{fmtDate(data.latestReport.createdAt)}</span>
          </div>
        </div>
      )}
    </div>
  );
}
