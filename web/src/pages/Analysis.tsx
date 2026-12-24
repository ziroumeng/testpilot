import { useEffect, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, CompletenessPanel, NodeSelect, OutputView, usePoll } from '../components';
import type { CheckResult, KnowledgeItem, NodeItem, Task } from '../types';
import { errMsg, fmtDateTime } from '../util';

const META: Record<string, {
  title: string; desc: string; placeholder: string; titlePlaceholder: string; category: string; outputs: string[];
}> = {
  bug_analysis: {
    title: 'Bug 分析', desc: '定位现象、证据和回归范围',
    placeholder: '粘贴 Bug 现象、复现步骤、实际/预期结果、相关改动…',
    titlePlaceholder: '例如：支付成功订单未同步',
    category: '历史 Bug 库',
    outputs: ['影响模块', '证据链', '可能原因', '排查路径', '回归范围'],
  },
  log_analysis: {
    title: '日志分析', desc: '还原调用链与异常节点',
    placeholder: '粘贴发生时间、环境、traceId、上下文日志和预期行为…',
    titlePlaceholder: '例如：支付回调消费超时',
    category: '日志规律库',
    outputs: ['异常摘要', '关键时间线', '错误片段', '可能原因', '排查建议'],
  },
  sql_analysis: {
    title: 'SQL 分析', desc: '检查正确性、性能和一致性',
    placeholder: '粘贴 SQL、表结构、执行计划、实际结果和预期结果…',
    titlePlaceholder: '例如：订单与流水一致性检查',
    category: 'SQL 经验库',
    outputs: ['SQL 正确性', '性能风险', '影响范围', '优化建议', '审核结论'],
  },
};

export default function Analysis({ type, params }: { type: string; params: URLSearchParams }) {
  const meta = META[type];
  const [tab, setTab] = useState<'new' | 'list' | 'kb'>('new');
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [title, setTitle] = useState('');
  const [nodeId, setNodeId] = useState<number | null>(null);
  const [risk, setRisk] = useState('P1');
  const [input, setInput] = useState('');
  const [check, setCheck] = useState<CheckResult | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const [tasks, setTasks] = useState<Task[]>([]);
  const [selected, setSelected] = useState<Task | null>(null);
  const [editInput, setEditInput] = useState('');
  const [editTitle, setEditTitle] = useState('');
  const [editing, setEditing] = useState(false);
  const [kb, setKb] = useState<KnowledgeItem[]>([]);
  const [notice, setNotice] = useState('');
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (!meta) return;
    api<{ flat: NodeItem[] }>('/nodes').then((r) => setNodes(r.flat)).catch(() => {});
    setTab('new'); setTitle(''); setNodeId(null); setRisk('P1'); setInput(''); setCheck(null); setSelected(null); setError(''); setNotice('');
    const open = params.get('task');
    if (open) {
      setTab('list');
      api<Task>(`/tasks/${open}`).then((t) => { setSelected(t); setEditInput(t.input || ''); setEditTitle(t.title); }).catch(() => {});
    }
  }, [type]);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => {
      if (!meta) return;
      api<CheckResult>('/tasks/check', { method: 'POST', body: { type, input, title } }).then(setCheck).catch(() => {});
    }, 300);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [input, title, type]);

  const loadTasks = () => api<{ items: Task[] }>('/tasks', { query: { type } }).then((r) => {
    setTasks(r.items);
    setSelected((cur) => (cur ? r.items.find((t) => t.id === cur.id) || cur : cur));
  }).catch((e) => setError(errMsg(e)));

  const loadKb = () => api<{ items: KnowledgeItem[] }>('/knowledge', { query: { category: meta?.category } }).then((r) => setKb(r.items)).catch(() => {});

  useEffect(() => { if (tab === 'list') loadTasks(); }, [tab]);
  useEffect(() => { if (tab === 'kb') loadKb(); }, [tab]);

  usePoll(() => {
    if (!selected) return;
    api<Task>(`/tasks/${selected.id}`).then((t) => setSelected(t)).catch(() => {});
  }, selected?.status === '执行中');

  if (!meta) return <div className="card">未知的分析类型：{type}</div>;

  const openTask = (t: Task) => {
    setSelected(t); setEditInput(t.input || ''); setEditTitle(t.title); setEditing(false); setNotice('');
    api<Task>(`/tasks/${t.id}`).then((x) => setSelected(x)).catch(() => {});
  };

  const startAnalyze = async () => {
    setBusy(true); setError('');
    try {
      const t = await api<Task>('/tasks', { method: 'POST', body: { type, title: title.trim() || undefined, nodeId, risk, input } });
      setSelected(t); setEditInput(t.input || ''); setEditTitle(t.title); setEditing(false);
      setTab('list');
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  const saveEdit = async (thenRun: boolean) => {
    if (!selected) return;
    try {
      const updated = await api<Task>(`/tasks/${selected.id}`, { method: 'PUT', body: { title: editTitle, input: editInput } });
      setEditing(false);
      setSelected(updated);
      if (thenRun) {
        const run = await api<Task>(`/tasks/${selected.id}/run`, { method: 'POST' });
        setSelected(run);
        setNotice('已开始分析');
      }
      loadTasks();
    } catch (e) { setError(errMsg(e)); }
  };

  const rerun = async () => {
    if (!selected) return;
    try { const run = await api<Task>(`/tasks/${selected.id}/run`, { method: 'POST' }); setSelected(run); setNotice('已开始分析'); } catch (e) { setError(errMsg(e)); }
  };

  const review = async (approve: boolean) => {
    if (!selected) return;
    try { const t = await api<Task>(`/tasks/${selected.id}/review`, { method: 'POST', body: { approve } }); setSelected(t); loadTasks(); } catch (e) { setError(errMsg(e)); }
  };

  const toKnowledge = async () => {
    if (!selected) return;
    try {
      const k = await api<KnowledgeItem>(`/tasks/${selected.id}/to-knowledge`, { method: 'POST', body: {} });
      setNotice(`已入库为「${k.category}」经验（${k.code}，待审核）`);
    } catch (e) { setError(errMsg(e)); }
  };

  const remove = async () => {
    if (!selected || !window.confirm(`确认删除任务「${selected.title}」？`)) return;
    try { await api(`/tasks/${selected.id}`, { method: 'DELETE' }); setSelected(null); loadTasks(); } catch (e) { setError(errMsg(e)); }
  };

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">{meta.title}</h2>
          <div className="page-desc">{meta.desc}</div>
        </div>
        <button className="btn btn-primary" onClick={() => { setTab('new'); setSelected(null); }}>＋ 新建分析</button>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'new' ? 'active' : ''}`} onClick={() => setTab('new')}>新建分析</button>
        <button className={`tab ${tab === 'list' ? 'active' : ''}`} onClick={() => setTab('list')}>任务列表</button>
        <button className={`tab ${tab === 'kb' ? 'active' : ''}`} onClick={() => setTab('kb')}>已入库经验</button>
      </div>

      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error} <button className="btn-icon" onClick={() => setError('')}>✕</button></div>}

      {tab === 'new' && (
        <div className="grid-2">
          <div className="card">
            <div className="card-title">{meta.title} · 智能输入</div>
            <div className="card-sub">支持粘贴文本，也可逐项补充</div>
            <label className="field">
              <span className="req">任务标题</span>
              <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder={meta.titlePlaceholder} />
            </label>
            <div className="form-row">
              <label className="field">
                <span>模块</span>
                <NodeSelect nodes={nodes} value={nodeId} onChange={setNodeId} placeholder="未分类" />
              </label>
              <label className="field" style={{ maxWidth: 120 }}>
                <span>风险</span>
                <select value={risk} onChange={(e) => setRisk(e.target.value)}>
                  {['P0', 'P1', 'P2', 'P3'].map((p) => <option key={p} value={p}>{p}</option>)}
                </select>
              </label>
            </div>
            <label className="field">
              <span className="req">问题上下文</span>
              <textarea rows={10} value={input} onChange={(e) => setInput(e.target.value)} placeholder={meta.placeholder} />
            </label>
            <button className="btn btn-primary" onClick={startAnalyze} disabled={busy}>✦ 开始分析</button>
            <span className="muted" style={{ marginLeft: 10 }}>信息不全时任务会进入「待补充」，不会强行让 AI 编造</span>
          </div>
          <CompletenessPanel
            check={check}
            extra={(
              <div style={{ marginTop: 14 }}>
                <div className="muted" style={{ marginBottom: 6 }}>输出结构</div>
                {meta.outputs.map((o) => <div key={o} className="check-row"><span>✓</span><span>{o}</span></div>)}
              </div>
            )}
          />
        </div>
      )}

      {tab === 'list' && (
        <div className="grid-2">
          <div>
            {tasks.length === 0 && <div className="card empty">还没有{meta.title}任务</div>}
            {tasks.map((t) => (
              <div key={t.id} className={`task-card ${selected?.id === t.id ? 'active' : ''}`} onClick={() => openTask(t)}>
                <div className="row">
                  <b style={{ flex: 1 }}>{t.title}</b>
                  <Badge>{t.risk}</Badge>
                  <Badge value={t.status}>{t.status}</Badge>
                </div>
                <div className="muted mt8">{t.nodePath || '未分类'} · 完整度 {t.completeness}% · {fmtDateTime(t.updatedAt)}</div>
              </div>
            ))}
          </div>

          <div className="card">
            {!selected && <div className="empty">从左侧选择一个任务查看分析结果</div>}
            {selected && (
              <>
                <div className="card-head">
                  <div>
                    <div className="card-title">{selected.title}</div>
                    <div className="card-sub" style={{ marginBottom: 0 }}>task_{selected.id} · {selected.nodePath || '未分类'} · {fmtDateTime(selected.updatedAt)}</div>
                  </div>
                  <div className="row"><Badge>{selected.risk}</Badge><Badge value={selected.status}>{selected.status}</Badge></div>
                </div>
                {notice && <div className="hint-box" style={{ marginBottom: 10 }}>{notice}</div>}

                {editing ? (
                  <>
                    <label className="field">
                      <span>任务标题</span>
                      <input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} />
                    </label>
                    <label className="field">
                      <span>问题上下文</span>
                      <textarea rows={8} value={editInput} onChange={(e) => setEditInput(e.target.value)} placeholder={meta.placeholder} />
                    </label>
                    <div className="row">
                      <button className="btn btn-primary" onClick={() => saveEdit(true)}>保存并开始分析</button>
                      <button className="btn" onClick={() => saveEdit(false)}>仅保存</button>
                      <button className="btn" onClick={() => setEditing(false)}>取消</button>
                    </div>
                  </>
                ) : (
                  <>
                    <div className="out-card">
                      <div className="muted" style={{ marginBottom: 4 }}>输入上下文</div>
                      <div style={{ whiteSpace: 'pre-wrap', lineHeight: 1.65 }}>{selected.input || <span className="muted">（无）</span>}</div>
                    </div>
                    {selected.error && <div className="form-error" style={{ marginBottom: 10 }}>分析失败：{selected.error}</div>}
                    {selected.status === '执行中' && <div className="muted">AI 正在分析，请稍候…</div>}
                    {selected.status === '待补充' && <div className="hint-box">信息不完整（完整度 {selected.completeness}%），请编辑上下文补充后再分析。</div>}
                    {selected.output && <OutputView output={selected.output} type={selected.type} />}

                    <div className="row mt16">
                      {selected.status === '待补充' && <button className="btn btn-primary" onClick={() => setEditing(true)}>补充信息</button>}
                      {(selected.status === '待审核' || selected.status === '已退回' || selected.status === '失败') && (
                        <>
                          <button className="btn btn-primary" onClick={() => review(true)}>审核通过</button>
                          <button className="btn" onClick={() => review(false)}>退回</button>
                          <button className="btn" onClick={rerun}>重新分析</button>
                          <button className="btn" onClick={() => setEditing(true)}>编辑上下文</button>
                        </>
                      )}
                      {selected.status === '已完成' && (
                        <>
                          <span className="muted">已审核通过</span>
                          <button className="btn" onClick={rerun}>重新分析</button>
                        </>
                      )}
                      {selected.output && <button className="btn" onClick={toKnowledge}>入库为经验</button>}
                      <span className="spacer" />
                      <button className="btn btn-danger btn-sm" onClick={remove}>删除</button>
                    </div>
                  </>
                )}
              </>
            )}
          </div>
        </div>
      )}

      {tab === 'kb' && (
        <div className="card">
          <div className="card-title">已入库经验 · {meta.category}</div>
          <div className="card-sub">从任务「入库为经验」的知识条目，发布后可用于回归清单与报告</div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>知识标题</th><th>模块</th><th>风险</th><th>版本</th><th>状态</th><th>更新时间</th></tr></thead>
              <tbody>
                {kb.map((k) => (
                  <tr key={k.id}>
                    <td><div className="cell-title">{k.title}</div><div className="cell-sub">{k.code}</div></td>
                    <td className="muted">{k.nodePath || '未分类'}</td>
                    <td><Badge>{k.risk}</Badge></td>
                    <td>v{k.version}</td>
                    <td><Badge value={k.status}>{k.status}</Badge></td>
                    <td className="muted">{fmtDateTime(k.updatedAt)}</td>
                  </tr>
                ))}
                {kb.length === 0 && <tr><td colSpan={6} className="empty">还没有入库经验，可在任务详情中点击「入库为经验」</td></tr>}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
