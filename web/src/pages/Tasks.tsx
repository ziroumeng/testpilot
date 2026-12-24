import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, NodeSelect, OutputView, usePoll } from '../components';
import type { NodeItem, Task } from '../types';
import { errMsg, fmtDateTime, navigate } from '../util';

export default function Tasks({ params }: { params: URLSearchParams }) {
  const [tree, setTree] = useState<Task[]>([]);
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [selected, setSelected] = useState<Task | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(false);
  const [editTitle, setEditTitle] = useState('');
  const [editInput, setEditInput] = useState('');
  const [editNode, setEditNode] = useState<number | null>(null);
  const [editRisk, setEditRisk] = useState('P1');

  const loadTree = () => api<{ items: Task[] }>('/tasks', { query: { tree: 1 } }).then((r) => setTree(r.items)).catch((e) => setError(errMsg(e)));

  const openTask = (id: number) => {
    api<Task>(`/tasks/${id}`).then((t) => { setSelected(t); setEditing(false); setNotice(''); }).catch((e) => setError(errMsg(e)));
    navigate('tasks', { open: id });
  };

  useEffect(() => {
    loadTree();
    api<{ flat: NodeItem[] }>('/nodes').then((r) => setNodes(r.flat)).catch(() => {});
    const open = params.get('open');
    if (open) api<Task>(`/tasks/${open}`).then(setSelected).catch(() => {});
  }, []);

  usePoll(() => {
    if (!selected) return;
    api<Task>(`/tasks/${selected.id}`).then((t) => { setSelected(t); if (t.status !== '执行中') loadTree(); }).catch(() => {});
  }, selected?.status === '执行中' || (selected?.children || []).some((c) => c.status === '执行中'));

  const startEdit = () => {
    if (!selected) return;
    setEditTitle(selected.title); setEditInput(selected.input || ''); setEditNode(selected.nodeId); setEditRisk(selected.risk); setEditing(true);
  };

  const saveEdit = async (thenRun: boolean) => {
    if (!selected) return;
    try {
      await api(`/tasks/${selected.id}`, { method: 'PUT', body: { title: editTitle, input: editInput, nodeId: editNode, risk: editRisk } });
      setEditing(false);
      if (thenRun) await api(`/tasks/${selected.id}/run`, { method: 'POST' });
      const t = await api<Task>(`/tasks/${selected.id}`);
      setSelected(t); loadTree();
    } catch (e) { setError(errMsg(e)); }
  };

  const rerun = async () => {
    if (!selected) return;
    try { await api(`/tasks/${selected.id}/run`, { method: 'POST' }); const t = await api<Task>(`/tasks/${selected.id}`); setSelected(t); } catch (e) { setError(errMsg(e)); }
  };

  const review = async (approve: boolean) => {
    if (!selected) return;
    try { await api(`/tasks/${selected.id}/review`, { method: 'POST', body: { approve } }); const t = await api<Task>(`/tasks/${selected.id}`); setSelected(t); loadTree(); } catch (e) { setError(errMsg(e)); }
  };

  const toKnowledge = async () => {
    if (!selected) return;
    try {
      const k = await api<any>(`/tasks/${selected.id}/to-knowledge`, { method: 'POST', body: {} });
      setNotice(`已入库为「${k.category}」经验（${k.code}，待审核）`);
    } catch (e) { setError(errMsg(e)); }
  };

  const toRegression = async () => {
    if (!selected) return;
    try {
      const reg = await api<any>('/regressions/from-task', { method: 'POST', body: { taskId: selected.id } });
      setNotice(`已导入为回归清单「${reg.title}」，共 ${reg.items.length} 项`);
    } catch (e) { setError(errMsg(e)); }
  };

  const remove = async () => {
    if (!selected || !window.confirm(`确认删除任务「${selected.title}」${selected.children?.length ? '及其全部子任务' : ''}？`)) return;
    try { await api(`/tasks/${selected.id}`, { method: 'DELETE' }); setSelected(null); navigate('tasks'); loadTree(); } catch (e) { setError(errMsg(e)); }
  };

  const isComposite = selected?.type === 'composite';

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">全链路任务</h2>
          <div className="page-desc">父任务与子任务的全链路视图：输入上下文、分析结论、审核与流转在这里统一处理。</div>
        </div>
        <button className="btn btn-primary" onClick={() => navigate('quick')}>＋ 新建任务</button>
      </div>

      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error} <button className="btn-icon" onClick={() => setError('')}>✕</button></div>}

      <div className="grid-2">
        <div>
          {tree.length === 0 && <div className="card empty">还没有任务，去「快捷任务」创建第一个吧</div>}
          {tree.map((p) => (
            <div key={p.id} className={`task-card ${selected?.id === p.id ? 'active' : ''}`} onClick={() => openTask(p.id)}>
              <div className="row">
                <Badge>{p.risk}</Badge>
                <b style={{ flex: 1 }}>{p.title}</b>
                <Badge value={p.status}>{p.status}</Badge>
              </div>
              <div className="muted mt8">
                {p.typeLabel}{p.children?.length ? ` · ${p.children.length} 个子任务` : ''} · {p.nodePath || '未分类'} · {fmtDateTime(p.updatedAt)}
              </div>
              {p.children && p.children.length > 0 && (
                <div className="row mt8" onClick={(e) => e.stopPropagation()}>
                  {p.children.map((c) => (
                    <button key={c.id} className="btn btn-sm" onClick={() => openTask(c.id)}>
                      {c.typeLabel} <Badge value={c.status}>{c.status}</Badge>
                    </button>
                  ))}
                </div>
              )}
            </div>
          ))}
        </div>

        <div className="card">
          {!selected && <div className="empty">从左侧选择一个任务查看详情</div>}
          {selected && (
            <>
              <div className="card-head">
                <div>
                  <div className="card-title">{selected.title}</div>
                  <div className="card-sub" style={{ marginBottom: 0 }}>
                    task_{selected.id} · {selected.typeLabel} · {selected.nodePath || '未分类'} · {fmtDateTime(selected.updatedAt)}
                  </div>
                </div>
                <div className="row"><Badge>{selected.risk}</Badge><Badge value={selected.status}>{selected.status}</Badge></div>
              </div>

              {selected.parent && (
                <div className="muted" style={{ marginBottom: 10 }}>
                  所属父任务：<a href="#" onClick={(e) => { e.preventDefault(); openTask(selected.parent!.id); }} style={{ textDecoration: 'underline' }}>{selected.parent.title}</a>
                </div>
              )}
              {notice && <div className="hint-box" style={{ marginBottom: 10 }}>{notice}</div>}

              {isComposite && selected.children && (
                <div style={{ marginBottom: 14 }}>
                  <div className="muted" style={{ marginBottom: 6 }}>子任务（点击查看各自结论）</div>
                  {selected.children.map((c) => (
                    <div key={c.id} className="task-card" onClick={() => openTask(c.id)}>
                      <div className="row">
                        <b style={{ flex: 1 }}>{c.typeLabel}</b>
                        {c.completeness < 60 && <span className="muted">完整度 {c.completeness}%</span>}
                        <Badge value={c.status}>{c.status}</Badge>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {editing ? (
                <>
                  <label className="field"><span>任务标题</span><input type="text" value={editTitle} onChange={(e) => setEditTitle(e.target.value)} /></label>
                  <div className="form-row">
                    <label className="field"><span>模块</span><NodeSelect nodes={nodes} value={editNode} onChange={setEditNode} placeholder="未分类" /></label>
                    <label className="field" style={{ maxWidth: 110 }}><span>风险</span>
                      <select value={editRisk} onChange={(e) => setEditRisk(e.target.value)}>{['P0', 'P1', 'P2', 'P3'].map((p) => <option key={p} value={p}>{p}</option>)}</select>
                    </label>
                  </div>
                  <label className="field"><span>输入上下文</span><textarea rows={8} value={editInput} onChange={(e) => setEditInput(e.target.value)} /></label>
                  <div className="row">
                    {!isComposite && <button className="btn btn-primary" onClick={() => saveEdit(true)}>保存并开始分析</button>}
                    <button className="btn" onClick={() => saveEdit(false)}>仅保存</button>
                    <button className="btn" onClick={() => setEditing(false)}>取消</button>
                  </div>
                </>
              ) : (
                <>
                  {!isComposite && (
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
                        {selected.status === '待补充' && <button className="btn btn-primary" onClick={startEdit}>补充信息</button>}
                        {selected.status === '待审核' && (
                          <>
                            <button className="btn btn-primary" onClick={() => review(true)}>审核通过</button>
                            <button className="btn" onClick={() => review(false)}>退回</button>
                          </>
                        )}
                        {(selected.status === '失败' || selected.status === '已退回' || selected.status === '已完成') && (
                          <button className="btn" onClick={rerun}>重新分析</button>
                        )}
                        {selected.status !== '待补充' && <button className="btn" onClick={startEdit}>编辑上下文</button>}
                        {selected.output && <button className="btn" onClick={toKnowledge}>入库为经验</button>}
                        {selected.type === 'regression_plan' && selected.output && <button className="btn" onClick={toRegression}>导入为回归清单</button>}
                      </div>
                    </>
                  )}
                  <div className="row mt16">
                    <span className="spacer" />
                    <button className="btn btn-danger btn-sm" onClick={remove}>删除任务</button>
                  </div>
                </>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
}
