import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import { api, download } from '../api';
import { Badge, Modal, NodeSelect, OutputView, usePoll } from '../components';
import type { CaseItem, CaseRun, ImportBatch, NodeItem, Task } from '../types';
import { errMsg, fmtDate, fmtDateTime } from '../util';

const PRIORITIES = ['P0', 'P1', 'P2', 'P3'];
const CASE_TYPES = ['功能', '接口', '异常', '边界', '回归', '性能', '安全'];
const CASE_STATUSES = ['未执行', '通过', '失败', '阻塞'];

interface FormState {
  title: string; nodeId: number | null; priority: string; type: string;
  precondition: string; steps: string; expected: string; version: string;
}
const emptyForm: FormState = { title: '', nodeId: null, priority: 'P1', type: '功能', precondition: '', steps: '', expected: '', version: 'v1' };

export default function Cases({ params }: { params: URLSearchParams }) {
  const [tab, setTab] = useState<'lib' | 'ai' | 'runs'>('lib');
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [tree, setTree] = useState<NodeItem[]>([]);
  const [search, setSearch] = useState('');
  const [nodeId, setNodeId] = useState<number | null>(null);
  const [priority, setPriority] = useState('');
  const [status, setStatus] = useState('');
  const [items, setItems] = useState<CaseItem[]>([]);
  const [stats, setStats] = useState<{ total: number; priority: Record<string, number> }>({ total: 0, priority: {} });
  const [error, setError] = useState('');
  const [msg, setMsg] = useState('');
  const [editing, setEditing] = useState<CaseItem | null>(null);
  const [editForm, setEditForm] = useState<FormState>(emptyForm);
  const [creating, setCreating] = useState(false);

  const loadNodes = () => api<{ tree: NodeItem[]; flat: NodeItem[] }>('/nodes').then((r) => { setNodes(r.flat); setTree(r.tree); }).catch(() => {});

  const load = () => api<any>('/cases', { query: { search, nodeId, priority, status } })
    .then((r) => { setItems(r.items); setStats(r.stats); setError(''); })
    .catch((e) => setError(errMsg(e)));

  useEffect(() => { loadNodes(); }, []);
  useEffect(() => { load(); }, [search, nodeId, priority, status]);

  const parentOf = useMemo(() => new Map(nodes.map((n) => [n.id, n.parentId])), [nodes]);
  const countOf = (id: number) => items.filter((c) => {
    let cur = c.nodeId;
    let guard = 0;
    while (cur != null && guard++ < 10) {
      if (cur === id) return true;
      cur = parentOf.get(cur) ?? null;
    }
    return false;
  }).length;

  const openEdit = (c: CaseItem) => {
    setEditing(c);
    setEditForm({
      title: c.title, nodeId: c.nodeId, priority: c.priority, type: c.type,
      precondition: c.precondition || '', steps: c.steps || '', expected: c.expected || '', version: c.version || 'v1',
    });
  };

  const saveEdit = async () => {
    if (!editing) return;
    try {
      await api(`/cases/${editing.id}`, { method: 'PUT', body: editForm });
      setEditing(null);
      setMsg('用例已更新');
      load();
    } catch (e) { setError(errMsg(e)); }
  };

  const createCase = async () => {
    try {
      await api('/cases', { method: 'POST', body: editForm });
      setCreating(false);
      setEditForm(emptyForm);
      setMsg('用例已创建');
      load();
    } catch (e) { setError(errMsg(e)); }
  };

  const removeCase = async (c: CaseItem) => {
    if (!window.confirm(`确认删除用例「${c.title}」？`)) return;
    try { await api(`/cases/${c.id}`, { method: 'DELETE' }); setEditing(null); load(); } catch (e) { setError(errMsg(e)); }
  };

  const changeStatus = async (c: CaseItem, s: string) => {
    try { await api(`/cases/${c.id}/runs`, { method: 'POST', body: { status: s } }); load(); } catch (e) { setError(errMsg(e)); }
  };

  const treeNode = (n: NodeItem, depth: number): ReactNode => (
    <div key={n.id}>
      <div
        className={`tree-item ${nodeId === n.id ? 'active' : ''}`}
        style={{ paddingLeft: 10 + depth * 14 }}
        onClick={() => setNodeId(nodeId === n.id ? null : n.id)}
      >
        <span>{n.name}</span>
        {(n.children?.length || countOf(n.id) > 0) && <span className="tree-count">{countOf(n.id)}</span>}
      </div>
      {n.children?.map((c) => treeNode(c, depth + 1))}
    </div>
  );

  const exportXlsx = () => download('/cases/export', { search, nodeId, priority, status }, '测试用例.xlsx').catch((e) => setError(errMsg(e)));

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">测试用例资产库</h2>
          <div className="page-desc">按项目、模块、子模块组织，可编辑、执行、关联 Bug、生成回归与报告。</div>
        </div>
        <div className="row">
          <button className="btn" onClick={exportXlsx}>⤓ 导出 XLSX</button>
          <button className="btn btn-primary" onClick={() => { setEditForm({ ...emptyForm, nodeId }); setCreating(true); }}>＋ 新增用例</button>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'lib' ? 'active' : ''}`} onClick={() => setTab('lib')}>用例库</button>
        <button className={`tab ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>新增 · 智能生成</button>
        <button className={`tab ${tab === 'runs' ? 'active' : ''}`} onClick={() => setTab('runs')}>执行记录</button>
      </div>

      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error}</div>}
      {msg && <div className="card" style={{ marginBottom: 12 }}>{msg} <button className="btn-icon" onClick={() => setMsg('')}>✕</button></div>}

      {tab === 'lib' && (
        <>
          <div className="card" style={{ padding: 12, marginBottom: 14 }}>
            <div className="row">
              <input type="text" style={{ flex: 2, minWidth: 220 }} placeholder="搜索编号、标题或关键词" value={search} onChange={(e) => setSearch(e.target.value)} />
              <select style={{ flex: 1 }} value={priority} onChange={(e) => setPriority(e.target.value)}>
                <option value="">全部优先级</option>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
              <select style={{ flex: 1 }} value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">全部状态</option>
                {CASE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <button className="btn" onClick={() => { setSearch(''); setNodeId(null); setPriority(''); setStatus(''); }}>重置</button>
            </div>
          </div>

          <div className="grid-2" style={{ gridTemplateColumns: '260px 1fr' }}>
            <div className="card" style={{ padding: 14 }}>
              <div className="card-title" style={{ fontSize: 15 }}>模块树</div>
              <div className="card-sub">显示当前筛选数据</div>
              <div className="tree">
                <div className={`tree-item ${nodeId === null ? 'active' : ''}`} onClick={() => setNodeId(null)}>
                  <span>全部用例</span><span className="tree-count">{items.length}</span>
                </div>
                {tree.map((n) => treeNode(n, 1))}
              </div>
            </div>

            <div className="card">
              <div className="card-head">
                <div className="muted">共 {stats.total} 条{stats.priority?.P0 ? ` · P0 ${stats.priority.P0}` : ''}</div>
              </div>
              <div className="table-wrap">
                <table className="tbl">
                  <thead>
                    <tr><th>用例</th><th>模块</th><th>优先级</th><th>类型</th><th>步骤</th><th>状态</th><th>生成日期</th><th>版本</th><th /></tr>
                  </thead>
                  <tbody>
                    {items.map((c) => (
                      <tr key={c.id} className="clickable" onClick={() => openEdit(c)}>
                        <td>
                          <div className="cell-title">{c.title}</div>
                          <div className="cell-sub">{c.code}</div>
                        </td>
                        <td style={{ maxWidth: 200 }}><div className="muted" style={{ fontSize: 12.5 }}>{c.nodePath || '未分类'}</div></td>
                        <td><Badge>{c.priority}</Badge></td>
                        <td style={{ whiteSpace: 'nowrap' }}>{c.type}</td>
                        <td>{(c.steps || '').split('\n').filter((x) => x.trim()).length}</td>
                        <td onClick={(e) => e.stopPropagation()}>
                          <select value={c.status} onChange={(e) => changeStatus(c, e.target.value)} style={{ padding: '4px 8px', fontSize: 12, minWidth: 82 }}>
                            {CASE_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                          </select>
                        </td>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDate(c.createdAt)}</td>
                        <td className="muted" style={{ whiteSpace: 'nowrap' }}>{c.version}</td>
                        <td><button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); openEdit(c); }}>编辑</button></td>
                      </tr>
                    ))}
                    {items.length === 0 && <tr><td colSpan={9} className="empty">没有符合条件的用例</td></tr>}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </>
      )}

      {tab === 'ai' && <AiGenerateTab nodes={nodes} defaultNodeId={nodeId} onDone={() => { load(); setTab('lib'); }} />}
      {tab === 'runs' && <RunsTab nodes={nodes} />}

      {(editing || creating) && (
        <Modal title={editing ? `编辑用例 ${editing.code || ''}` : '新增用例'} onClose={() => { setEditing(null); setCreating(false); }} wide>
          <label className="field">
            <span className="req">用例标题</span>
            <input type="text" value={editForm.title} onChange={(e) => setEditForm({ ...editForm, title: e.target.value })} placeholder="用动词开头，可执行、可验证" />
          </label>
          <div className="form-row">
            <label className="field">
              <span>模块</span>
              <NodeSelect nodes={nodes} value={editForm.nodeId} onChange={(v) => setEditForm({ ...editForm, nodeId: v })} placeholder="未分类" />
            </label>
            <label className="field">
              <span>优先级</span>
              <select value={editForm.priority} onChange={(e) => setEditForm({ ...editForm, priority: e.target.value })}>
                {PRIORITIES.map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            <label className="field">
              <span>类型</span>
              <select value={editForm.type} onChange={(e) => setEditForm({ ...editForm, type: e.target.value })}>
                {CASE_TYPES.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
            </label>
            <label className="field">
              <span>版本</span>
              <input type="text" value={editForm.version} onChange={(e) => setEditForm({ ...editForm, version: e.target.value })} />
            </label>
          </div>
          <label className="field">
            <span>前置条件</span>
            <textarea rows={2} value={editForm.precondition} onChange={(e) => setEditForm({ ...editForm, precondition: e.target.value })} />
          </label>
          <label className="field">
            <span>步骤（每行一步）</span>
            <textarea rows={5} value={editForm.steps} onChange={(e) => setEditForm({ ...editForm, steps: e.target.value })} />
          </label>
          <label className="field">
            <span>预期结果</span>
            <textarea rows={3} value={editForm.expected} onChange={(e) => setEditForm({ ...editForm, expected: e.target.value })} />
          </label>
          <div className="row">
            {editing && <button className="btn btn-danger" onClick={() => removeCase(editing)}>删除</button>}
            {editing && editing.sourceTaskId && <span className="muted">来源任务 #{editing.sourceTaskId}</span>}
            <span className="spacer" />
            <button className="btn" onClick={() => { setEditing(null); setCreating(false); }}>取消</button>
            <button className="btn btn-primary" onClick={editing ? saveEdit : createCase}>{editing ? '保存修改' : '创建用例'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function AiGenerateTab({ nodes, defaultNodeId, onDone }: { nodes: NodeItem[]; defaultNodeId: number | null; onDone: () => void }) {
  const [nodeId, setNodeId] = useState<number | null>(defaultNodeId);
  const [title, setTitle] = useState('');
  const [input, setInput] = useState('');
  const [task, setTask] = useState<Task | null>(null);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  usePoll(() => {
    if (!task || task.status !== '执行中') return;
    api<Task>(`/tasks/${task.id}`).then(setTask).catch(() => {});
  }, task?.status === '执行中');

  const generate = async () => {
    setBusy(true); setError('');
    try {
      const t = await api<Task>('/tasks', { method: 'POST', body: { type: 'case_gen', title: title.trim() || undefined, nodeId, input } });
      setTask(t);
    } catch (e) { setError(errMsg(e)); } finally { setBusy(false); }
  };

  return (
    <div className="grid-2">
      <div className="card">
        <div className="card-title">智能生成用例</div>
        <div className="card-sub">粘贴需求或功能描述，AI 生成后可审核并自动写入用例库</div>
        <label className="field">
          <span>任务标题（可选）</span>
          <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：优惠券叠加规则用例生成" />
        </label>
        <label className="field">
          <span>项目 / 模块 / 子模块</span>
          <NodeSelect nodes={nodes} value={nodeId} onChange={setNodeId} placeholder="未分类" />
        </label>
        <label className="field">
          <span className="req">需求描述</span>
          <textarea rows={8} value={input} onChange={(e) => setInput(e.target.value)} placeholder="描述要测的功能、页面或改动点，以及需要覆盖的场景（正常流/异常流/边界值等）" />
        </label>
        {error && <div className="form-error">{error}</div>}
        <div className="row">
          <button className="btn btn-primary" onClick={generate} disabled={busy || task?.status === '执行中'}>
            {task?.status === '执行中' ? 'AI 生成中…' : '✦ 智能生成用例'}
          </button>
          {task && task.status !== '执行中' && <button className="btn" onClick={onDone}>去用例库查看 ›</button>}
        </div>
      </div>
      <div className="card">
        <div className="card-title">生成结果</div>
        {!task && <div className="muted">还没有生成任务</div>}
        {task && (
          <>
            <div className="row" style={{ marginBottom: 10 }}>
              <Badge value={task.status}>{task.status}</Badge>
              <span className="muted">完整度 {task.completeness}%</span>
              {task.status === '待审核' && <button className="btn btn-sm" onClick={() => api(`/tasks/${task.id}/review`, { method: 'POST', body: { approve: true } }).then(() => setTask({ ...task, status: '已完成' }))}>审核通过</button>}
              {task.status === '待补充' && <span className="muted">信息不完整，请补充需求描述或覆盖范围后重新生成</span>}
              {(task.status === '待补充' || task.status === '失败' || task.status === '已退回') && (
                <button className="btn btn-sm" onClick={() => api<Task>(`/tasks/${task.id}/run`, { method: 'POST' }).then(setTask).catch((e) => setError(errMsg(e)))}>重新分析</button>
              )}
            </div>
            {task.error && <div className="form-error">分析失败：{task.error}</div>}
            {task.output && <OutputView output={task.output} type="case_gen" />}
            {task.status === '执行中' && <div className="muted">AI 正在生成，请稍候…</div>}
          </>
        )}
      </div>
    </div>
  );
}

const RUN_SOURCES = ['手工', '回归测试', 'Playwright', 'CSV'];
const RUN_STATUSES = ['通过', '失败', '阻塞', '跳过', '未执行'];

function RunsTab({ nodes }: { nodes: NodeItem[] }) {
  const [items, setItems] = useState<CaseRun[]>([]);
  const [stats, setStats] = useState<{ total: number; status: Record<string, number>; source: Record<string, number> }>({ total: 0, status: {}, source: {} });
  const [imports, setImports] = useState<ImportBatch[]>([]);
  const [source, setSource] = useState('');
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [expanded, setExpanded] = useState<number | null>(null);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showImport, setShowImport] = useState(false);
  const [impSource, setImpSource] = useState<'playwright' | 'csv'>('playwright');
  const [impMode, setImpMode] = useState<'path' | 'content'>('path');
  const [impPath, setImpPath] = useState('');
  const [impFile, setImpFile] = useState<{ name: string; content: string } | null>(null);
  const [impNode, setImpNode] = useState<number | null>(null);
  const [impProject, setImpProject] = useState('');
  const [impError, setImpError] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api<any>('/case-runs', { query: { source, status, search, limit: 300 } })
    .then((r) => { setItems(r.items); setStats(r.stats); })
    .catch((e) => setError(errMsg(e)));
  const loadImports = () => api<{ items: ImportBatch[] }>('/imports').then((r) => setImports(r.items)).catch(() => {});

  useEffect(() => { load(); }, [source, status, search]);
  useEffect(() => { loadImports(); }, []);

  const openImport = () => {
    setImpError(''); setNotice('');
    setShowImport(true);
  };

  const pickFile = async (file: File | null) => {
    if (!file) { setImpFile(null); return; }
    const content = await file.text();
    setImpFile({ name: file.name, content });
  };

  const submitImport = async () => {
    setBusy(true); setImpError('');
    try {
      const body: any = { source: impSource, mode: impMode, nodeId: impNode };
      if (impMode === 'path') {
        if (!impPath.trim()) throw new Error('请填写本机文件路径');
        body.path = impPath.trim();
      } else {
        if (!impFile) throw new Error('请先选择要上传的文件');
        body.content = impFile.content;
        body.fileName = impFile.name;
      }
      if (impSource === 'playwright' && impProject.trim()) body.projectName = impProject.trim();
      const r = await api<ImportBatch & { linkedCases: number }>('/imports', { method: 'POST', body });
      setShowImport(false); setImpPath(''); setImpFile(null); setImpProject('');
      setSource(''); setStatus(''); setSearch('');
      setNotice(`导入成功：${r.name}（${r.kind}）共 ${r.total} 条 —— 通过 ${r.passed} / 失败 ${r.failed} / 跳过 ${r.skipped}${r.linkedCases ? `，自动关联用例 ${r.linkedCases} 条并同步状态` : ''}`);
      loadImports(); load();
    } catch (e) { setImpError(errMsg(e)); } finally { setBusy(false); }
  };

  const removeImport = async (imp: ImportBatch) => {
    if (!window.confirm(`确认删除导入批次「${imp.name}」及其 ${imp.total} 条执行记录？`)) return;
    try { await api(`/imports/${imp.id}`, { method: 'DELETE' }); loadImports(); load(); setNotice('已删除导入批次'); } catch (e) { setError(errMsg(e)); }
  };

  return (
    <>
      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error} <button className="btn-icon" onClick={() => setError('')}>✕</button></div>}
      {notice && <div className="card" style={{ marginBottom: 12 }}>{notice} <button className="btn-icon" onClick={() => setNotice('')}>✕</button></div>}

      <div className="card">
        <div className="card-head">
          <div>
            <div className="card-title">执行记录</div>
            <div className="card-sub" style={{ marginBottom: 0 }}>
              共 {stats.total} 条 · 通过 {stats.status['通过'] || 0} · 失败 {stats.status['失败'] || 0} · 阻塞 {stats.status['阻塞'] || 0} · 跳过 {stats.status['跳过'] || 0}（含手工记录、回归联动、Playwright / CSV 导入）
            </div>
          </div>
          <button className="btn btn-primary" onClick={openImport}>⇪ 导入执行结果</button>
        </div>

        <div className="row" style={{ marginBottom: 12 }}>
          <input type="text" style={{ flex: 2, minWidth: 200 }} placeholder="搜索用例标题、编号或来源文件" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select style={{ flex: 1 }} value={source} onChange={(e) => setSource(e.target.value)}>
            <option value="">全部来源</option>
            {RUN_SOURCES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
          <select style={{ flex: 1 }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部结果</option>
            {RUN_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>

        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>用例</th><th>结果</th><th>来源</th><th>备注 / 详情</th><th>时间</th><th /></tr></thead>
            <tbody>
              {items.map((r) => (
                <Fragment key={r.id}>
                  <tr className="clickable" onClick={() => setExpanded(expanded === r.id ? null : r.id)}>
                    <td>
                      <div className="cell-title">{r.caseTitle}</div>
                      <div className="cell-sub">{r.caseCode || (r.caseId ? '' : '未关联本地用例')}{r.suite ? ` · ${r.suite}` : ''}</div>
                    </td>
                    <td><Badge value={r.status}>{r.status}</Badge></td>
                    <td><Badge value={r.source === '回归测试' ? '通过' : ''}>{r.source || '手工'}</Badge>{r.regressionId ? <span className="muted" style={{ marginLeft: 6 }}>回归 #{r.regressionId}</span> : null}</td>
                    <td className="cell-ellipsis">{r.detail || r.note || <span className="muted">—</span>}</td>
                    <td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(r.createdAt)}</td>
                    <td className="muted">{expanded === r.id ? '收起' : '详情'}</td>
                  </tr>
                  {expanded === r.id && (
                    <tr>
                      <td colSpan={6} style={{ background: '#fbfaf5' }}>
                        <div className="kv"><b>模块</b><span>{r.nodePath || '未分类'}</span></div>
                        <div className="kv"><b>来源</b><span>{r.source || '手工'}{r.suite ? ` · ${r.suite}` : ''}{r.importId ? ` · 导入批次 #${r.importId}` : ''}{r.regressionId ? ` · 回归清单 #${r.regressionId}` : ''}</span></div>
                        {r.duration != null && <div className="kv"><b>耗时</b><span>{(r.duration / 1000).toFixed(1)} 秒</span></div>}
                        {r.note && <div className="kv"><b>备注</b><span style={{ whiteSpace: 'pre-wrap' }}>{r.note}</span></div>}
                        <div className="kv"><b>详情</b><span style={{ whiteSpace: 'pre-wrap' }}>{r.detail || '—'}</span></div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              ))}
              {items.length === 0 && <tr><td colSpan={6} className="empty">还没有执行记录，点击右上角「导入执行结果」导入 Playwright 报告或 CSV</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      <div className="card mt16">
        <div className="card-head">
          <div>
            <div className="card-title">导入批次</div>
            <div className="card-sub" style={{ marginBottom: 0 }}>每次导入生成一个批次，可按批删除（同时移除该批执行记录）</div>
          </div>
          <button className="btn btn-sm" onClick={loadImports}>刷新</button>
        </div>
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>文件 / 报告</th><th>来源</th><th>类型</th><th>总数</th><th>通过</th><th>失败</th><th>跳过</th><th>导入时间</th><th /></tr></thead>
            <tbody>
              {imports.map((b) => (
                <tr key={b.id}>
                  <td><div className="cell-title">{b.name}</div><div className="cell-sub">#{b.id}</div></td>
                  <td>{b.source === 'playwright' ? 'Playwright' : 'CSV'}</td>
                  <td>{b.kind || '—'}</td>
                  <td>{b.total}</td>
                  <td style={{ color: 'var(--green)' }}>{b.passed}</td>
                  <td style={{ color: b.failed ? 'var(--red)' : undefined }}>{b.failed}</td>
                  <td className="muted">{b.skipped}</td>
                  <td className="muted" style={{ whiteSpace: 'nowrap' }}>{fmtDateTime(b.createdAt)}</td>
                  <td><button className="btn btn-sm" onClick={() => removeImport(b)}>删除</button></td>
                </tr>
              ))}
              {imports.length === 0 && <tr><td colSpan={9} className="empty">还没有导入过执行结果</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {showImport && (
        <Modal title="导入执行结果" onClose={() => setShowImport(false)}>
          <div className="row" style={{ marginBottom: 12 }}>
            <button className={`btn btn-sm ${impSource === 'playwright' ? 'btn-primary' : ''}`} onClick={() => { setImpSource('playwright'); setImpFile(null); setImpError(''); }}>Playwright 报告</button>
            <button className={`btn btn-sm ${impSource === 'csv' ? 'btn-primary' : ''}`} onClick={() => { setImpSource('csv'); setImpFile(null); setImpError(''); }}>CSV 文件</button>
            <span className="muted">{impSource === 'playwright' ? 'Playwright HTML 报告的 index.html（或所在目录）/ report.json' : '视造「测试报告」目录里的结果 CSV（预扣校验 / 实扣抽测 / 计费校验）'}</span>
          </div>
          <div className="row" style={{ marginBottom: 12 }}>
            <button className={`btn btn-sm ${impMode === 'path' ? 'btn-primary' : ''}`} onClick={() => setImpMode('path')}>本机路径</button>
            <button className={`btn btn-sm ${impMode === 'content' ? 'btn-primary' : ''}`} onClick={() => setImpMode('content')}>上传文件</button>
          </div>
          {impMode === 'path' ? (
            <label className="field">
              <span>本机文件路径</span>
              <input
                type="text"
                value={impPath}
                onChange={(e) => setImpPath(e.target.value)}
                placeholder={impSource === 'playwright'
                  ? '例如：D:\\WorkFile\\测试\\用例\\Vspace\\视造\\playwright-report\\vspace\\index.html（或该目录）'
                  : '例如：D:\\WorkFile\\测试\\用例\\Vspace\\视造\\测试报告\\Shizao预扣积分校验-2026-12-17-11-27-37.csv'}
              />
            </label>
          ) : (
            <label className="field">
              <span>选择文件（{impSource === 'playwright' ? 'index.html / report.json' : '.csv'}）</span>
              <input type="file" accept={impSource === 'playwright' ? '.html,.htm,.json' : '.csv'} onChange={(e) => pickFile(e.target.files?.[0] || null)} />
              {impFile && <div className="muted mt8">已读取：{impFile.name}（{Math.round(impFile.content.length / 1024)} KB）</div>}
            </label>
          )}
          {impSource === 'playwright' && (
            <label className="field">
              <span>按 project 过滤（可选）</span>
              <input type="text" value={impProject} onChange={(e) => setImpProject(e.target.value)} placeholder="例如：pricing / charge；留空则导入报告内全部测试" />
            </label>
          )}
          <label className="field">
            <span>归属模块（可选）</span>
            <NodeSelect nodes={nodes} value={impNode} onChange={setImpNode} placeholder="未分类" />
          </label>
          <div className="muted">标题与本地用例完全一致的记录会自动关联并同步用例状态；其余记录以快照标题保存在执行记录中，不影响用例库。</div>
          {impError && <div className="form-error">{impError}</div>}
          <div className="row mt12">
            <span className="spacer" />
            <button className="btn" onClick={() => setShowImport(false)}>取消</button>
            <button className="btn btn-primary" onClick={submitImport} disabled={busy}>{busy ? '导入中…' : '开始导入'}</button>
          </div>
        </Modal>
      )}
    </>
  );
}
