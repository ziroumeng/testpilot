import { useEffect, useMemo, useState } from 'react';
import { api, download } from '../api';
import { Badge, Markdown } from '../components';
import type { CaseItem, KnowledgeItem, Regression, ReportItem, Task } from '../types';
import { errMsg, fmtDateTime } from '../util';

const CONCLUSIONS = ['可上线', '有条件上线', '不可上线', '待定'];

type Src = { type: 'case' | 'task' | 'regression' | 'knowledge'; id: number; title: string; sub: string; priority?: string };

export default function Reports({ params }: { params: URLSearchParams }) {
  const [tab, setTab] = useState<'list' | 'create'>('list');
  const [reports, setReports] = useState<ReportItem[]>([]);
  const [detail, setDetail] = useState<ReportItem | null>(null);
  const [sources, setSources] = useState<Src[]>([]);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [title, setTitle] = useState('');
  const [version, setVersion] = useState('');
  const [conclusion, setConclusion] = useState('待定');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  const loadList = () => api<{ items: ReportItem[] }>('/reports').then((r) => setReports(r.items)).catch((e) => setError(errMsg(e)));

  const openReport = (id: number | string) => {
    api<ReportItem>(`/reports/${id}`).then((r) => { setDetail(r); setTab('list'); }).catch((e) => setError(errMsg(e)));
  };

  useEffect(() => {
    loadList();
    const open = params.get('open');
    if (open) openReport(open);
  }, []);

  const loadSources = async () => {
    try {
      const [cs, ts, rs, ks] = await Promise.all([
        api<{ items: CaseItem[] }>('/cases'),
        api<{ items: Task[] }>('/tasks'),
        api<{ items: Regression[] }>('/regressions'),
        api<{ items: KnowledgeItem[] }>('/knowledge'),
      ]);
      const list: Src[] = [
        ...cs.items.map((c) => ({ type: 'case' as const, id: c.id, title: c.title, sub: `用例 · ${c.nodePath || '未分类'} · 状态：${c.status}`, priority: c.priority })),
        ...ts.items.map((t) => ({ type: 'task' as const, id: t.id, title: t.title, sub: `${t.typeLabel} · ${t.nodePath || '未分类'} · ${t.status}`, priority: t.risk })),
        ...rs.items.map((r) => ({ type: 'regression' as const, id: r.id, title: r.title, sub: `回归清单 · ${r.stats.passed} 通过 / ${r.stats.failed} 失败 / ${r.stats.untested} 未执行`, priority: r.stats.failed > 0 ? 'P0' : 'P1' })),
        ...ks.items.map((k) => ({ type: 'knowledge' as const, id: k.id, title: k.title, sub: `知识 · ${k.category} · ${k.status}`, priority: k.risk })),
      ];
      setSources(list);
    } catch (e) { setError(errMsg(e)); }
  };

  useEffect(() => { if (tab === 'create') loadSources(); }, [tab]);

  const grouped = useMemo(() => {
    const groups: { label: string; items: Src[] }[] = [
      { label: '测试用例', items: sources.filter((s) => s.type === 'case') },
      { label: '分析任务（Bug / 日志 / SQL / 回归范围）', items: sources.filter((s) => s.type === 'task') },
      { label: '回归清单', items: sources.filter((s) => s.type === 'regression') },
      { label: '知识库', items: sources.filter((s) => s.type === 'knowledge') },
    ];
    return groups.filter((g) => g.items.length > 0);
  }, [sources]);

  const toggle = (key: string) => {
    setPicked((p) => { const n = new Set(p); if (n.has(key)) n.delete(key); else n.add(key); return n; });
  };

  const generate = async () => {
    if (!title.trim()) { setError('请填写报告标题'); return; }
    if (picked.size === 0) { setError('请至少勾选一个报告来源'); return; }
    setBusy(true); setError('');
    try {
      const body = {
        title: title.trim(), version: version.trim() || undefined, conclusion,
        sources: [...picked].map((k) => { const [type, id] = k.split(':'); return { type, id: Number(id) }; }),
      };
      const r = await api<ReportItem>('/reports', { method: 'POST', body });
      setDetail(r); setTab('list'); setTitle(''); setVersion(''); setPicked(new Set());
      loadList();
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const remove = async (r: ReportItem) => {
    if (!window.confirm(`确认删除报告「${r.title}」？`)) return;
    try { await api(`/reports/${r.id}`, { method: 'DELETE' }); setDetail(null); loadList(); } catch (e) { setError(errMsg(e)); }
  };

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">测试报告</h2>
          <div className="page-desc">勾选用例、Bug、分析任务和回归结果，输出统一质量结论。</div>
        </div>
        <button className="btn btn-primary" onClick={() => { setTab('create'); setDetail(null); }}>＋ 生成报告</button>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'list' ? 'active' : ''}`} onClick={() => { setTab('list'); }}>报告列表</button>
        <button className={`tab ${tab === 'create' ? 'active' : ''}`} onClick={() => { setTab('create'); setDetail(null); }}>生成报告</button>
      </div>

      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error} <button className="btn-icon" onClick={() => setError('')}>✕</button></div>}

      {tab === 'create' && (
        <div className="grid-2">
          <div className="card">
            <div className="card-title">报告信息</div>
            <div className="card-sub">统一模板 v1.0 · 由 AI 按统一结构汇总来源数据</div>
            <label className="field">
              <span className="req">报告标题</span>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：V2.9.0 上线前回归测试报告" />
            </label>
            <div className="form-row">
              <label className="field">
                <span>发布版本</span>
                <input type="text" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="例如：v2.9.0" />
              </label>
              <label className="field">
                <span>上线结论（人工填写）</span>
                <select value={conclusion} onChange={(e) => setConclusion(e.target.value)}>
                  {CONCLUSIONS.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
            </div>
            <div className="muted" style={{ marginBottom: 12 }}>AI 会根据来源数据在报告最后一节给出建议结论，并与你填写的结论一起留档。</div>
            <button className="btn btn-primary" onClick={generate} disabled={busy}>{busy ? 'AI 正在汇总，请稍候…' : '▥ 生成统一报告'}</button>
          </div>

          <div className="card">
            <div className="card-head">
              <div>
                <div className="card-title">选择报告来源</div>
                <div className="card-sub" style={{ marginBottom: 0 }}>已选 {picked.size} 项</div>
              </div>
              {picked.size > 0 && <button className="btn btn-sm" onClick={() => setPicked(new Set())}>清空</button>}
            </div>
            <div className="source-list">
              {grouped.map((g) => (
                <div key={g.label}>
                  <div className="source-group">{g.label}（{g.items.length}）</div>
                  {g.items.map((s) => {
                    const key = `${s.type}:${s.id}`;
                    return (
                      <label key={key} className="source-item">
                        <input type="checkbox" checked={picked.has(key)} onChange={() => toggle(key)} />
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div className="cell-title" style={{ whiteSpace: 'normal' }}>{s.title}</div>
                          <div className="cell-sub">{s.sub}</div>
                        </div>
                        {s.priority && <Badge>{s.priority}</Badge>}
                      </label>
                    );
                  })}
                </div>
              ))}
              {grouped.length === 0 && <div className="empty">暂无可选来源，请先在用例库 / 分析 / 回归 / 知识库中产生数据</div>}
            </div>
          </div>
        </div>
      )}

      {tab === 'list' && !detail && (
        <div className="card">
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>报告标题</th><th>版本</th><th>上线结论</th><th>来源数</th><th>生成时间</th><th /></tr></thead>
              <tbody>
                {reports.map((r) => (
                  <tr key={r.id} className="clickable" onClick={() => openReport(r.id)}>
                    <td><div className="cell-title">{r.title}</div></td>
                    <td>{r.version || <span className="muted">—</span>}</td>
                    <td><Badge value={r.conclusion || ''}>{r.conclusion || '待定'}</Badge></td>
                    <td>{r.sourceCount}</td>
                    <td className="muted">{fmtDateTime(r.createdAt)}</td>
                    <td><button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); openReport(r.id); }}>查看</button></td>
                  </tr>
                ))}
                {reports.length === 0 && <tr><td colSpan={6} className="empty">还没有生成过测试报告</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'list' && detail && (
        <div className="card">
          <div className="card-head">
            <div>
              <div className="row">
                <span className="card-title" style={{ marginBottom: 0 }}>{detail.title}</span>
                <Badge value={detail.conclusion || ''}>{detail.conclusion || '待定'}</Badge>
              </div>
              <div className="muted mt8">
                {detail.version ? `版本 ${detail.version} · ` : ''}生成于 {fmtDateTime(detail.createdAt)} · 来源 {detail.sources?.length ?? 0} 项
              </div>
            </div>
            <div className="row">
              <button className="btn btn-primary btn-sm" onClick={() => download(`/reports/${detail.id}/export`, { format: 'docx' }, `${detail.title}.docx`).catch((e) => setError(errMsg(e)))}>⤓ 导出 Word</button>
              <button className="btn btn-sm" onClick={() => download(`/reports/${detail.id}/export`, { format: 'md' }, `${detail.title}.md`).catch((e) => setError(errMsg(e)))}>⤓ 导出 Markdown</button>
              <button className="btn btn-sm" onClick={() => setDetail(null)}>‹ 返回列表</button>
              <button className="btn btn-danger btn-sm" onClick={() => remove(detail)}>删除</button>
            </div>
          </div>
          {detail.sources && detail.sources.length > 0 && (
            <div className="row" style={{ marginBottom: 14 }}>
              {detail.sources.map((s, i) => <span key={i} className="badge badge-gray">{s.title}</span>)}
            </div>
          )}
          <div className="out-card" style={{ padding: '18px 22px' }}>
            <Markdown text={detail.content || ''} />
          </div>
        </div>
      )}
    </div>
  );
}
