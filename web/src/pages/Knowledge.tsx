import { useEffect, useState } from 'react';
import { api } from '../api';
import { Badge, Modal, NodeSelect } from '../components';
import type { KnowledgeItem, NodeItem } from '../types';
import { errMsg, fmtDate } from '../util';

interface FormState {
  title: string; category: string; nodeId: number | null; risk: string; content: string; status: string;
}
const empty: FormState = { title: '', category: '历史 Bug 库', nodeId: null, risk: 'P1', content: '', status: '待审核' };

export default function Knowledge() {
  const [items, setItems] = useState<KnowledgeItem[]>([]);
  const [categories, setCategories] = useState<string[]>([]);
  const [stats, setStats] = useState<{ total: number; valid: number; pending: number; coveredCategories: number; categoryCount: number }>({ total: 0, valid: 0, pending: 0, coveredCategories: 0, categoryCount: 0 });
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [editing, setEditing] = useState<KnowledgeItem | null>(null);
  const [viewing, setViewing] = useState<KnowledgeItem | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<FormState>(empty);

  const load = () => api<any>('/knowledge', { query: { search, category, status } })
    .then((r) => { setItems(r.items); setCategories(r.categories); setStats(r.stats); setError(''); })
    .catch((e) => setError(errMsg(e)));

  useEffect(() => { load(); }, [search, category, status]);
  useEffect(() => { api<{ flat: NodeItem[] }>('/nodes').then((r) => setNodes(r.flat)).catch(() => {}); }, []);

  const openEdit = (k: KnowledgeItem) => {
    setViewing(null); setEditing(k);
    setForm({ title: k.title, category: k.category, nodeId: k.nodeId, risk: k.risk, content: k.content || '', status: k.status });
  };

  const save = async () => {
    try {
      if (editing) await api(`/knowledge/${editing.id}`, { method: 'PUT', body: form });
      else await api('/knowledge', { method: 'POST', body: form });
      setEditing(null); setCreating(false); setForm(empty); load();
    } catch (e) { setError(errMsg(e)); }
  };

  const quickStatus = async (k: KnowledgeItem, s: string) => {
    try { await api(`/knowledge/${k.id}`, { method: 'PUT', body: { status: s } }); setViewing(null); load(); } catch (e) { setError(errMsg(e)); }
  };

  const remove = async (k: KnowledgeItem) => {
    if (!window.confirm(`确认删除知识「${k.title}」？`)) return;
    try { await api(`/knowledge/${k.id}`, { method: 'DELETE' }); setViewing(null); load(); } catch (e) { setError(errMsg(e)); }
  };

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">知识库中心</h2>
          <div className="page-desc">点击任意记录查看正文、版本、来源、审核和引用关系。</div>
        </div>
        <button className="btn btn-primary" onClick={() => { setForm(empty); setCreating(true); }}>＋ 新增知识</button>
      </div>

      <div className="stats-grid" style={{ gridTemplateColumns: 'repeat(4, 1fr)' }}>
        <div className="stat green"><div className="stat-label">有效知识</div><div className="stat-num">{stats.valid}</div><div className="stat-sub">已发布</div></div>
        <div className="stat yellow"><div className="stat-label">待审核</div><div className="stat-num">{stats.pending}</div><div className="stat-sub">需要人工确认</div></div>
        <div className="stat blue"><div className="stat-label">分类覆盖</div><div className="stat-num">{stats.coveredCategories}/{stats.categoryCount}</div><div className="stat-sub">有有效知识的分类</div></div>
        <div className="stat"><div className="stat-label">知识总量</div><div className="stat-num">{stats.total}</div><div className="stat-sub">全部条目</div></div>
      </div>

      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error} <button className="btn-icon" onClick={() => setError('')}>✕</button></div>}

      <div className="card" style={{ padding: 12, marginBottom: 14 }}>
        <div className="row">
          <input type="text" style={{ flex: 2, minWidth: 220 }} placeholder="搜索标题、正文和分类" value={search} onChange={(e) => setSearch(e.target.value)} />
          <select style={{ flex: 1 }} value={category} onChange={(e) => setCategory(e.target.value)}>
            <option value="">全部分类</option>
            {categories.map((c) => <option key={c} value={c}>{c}</option>)}
          </select>
          <select style={{ flex: 1 }} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">全部状态</option>
            {['待审核', '已发布', '已撤销'].map((s) => <option key={s} value={s}>{s}</option>)}
          </select>
        </div>
      </div>

      <div className="card">
        <div className="table-wrap">
          <table className="tbl">
            <thead><tr><th>知识标题</th><th>分类</th><th>模块</th><th>风险</th><th>版本</th><th>状态</th><th>更新时间</th><th /></tr></thead>
            <tbody>
              {items.map((k) => (
                <tr key={k.id} className="clickable" onClick={() => setViewing(k)}>
                  <td><div className="cell-title">{k.title}</div><div className="cell-sub">{k.code}</div></td>
                  <td>{k.category}</td>
                  <td className="muted">{k.nodePath || '未分类'}</td>
                  <td><Badge>{k.risk}</Badge></td>
                  <td>v{k.version}</td>
                  <td><Badge value={k.status}>{k.status}</Badge></td>
                  <td className="muted">{fmtDate(k.updatedAt)}</td>
                  <td><button className="btn btn-sm" onClick={(e) => { e.stopPropagation(); setViewing(k); }}>查看 ›</button></td>
                </tr>
              ))}
              {items.length === 0 && <tr><td colSpan={8} className="empty">没有符合条件的知识条目</td></tr>}
            </tbody>
          </table>
        </div>
      </div>

      {viewing && (
        <Modal title={`知识详情 ${viewing.code || ''}`} onClose={() => setViewing(null)} wide>
          <div className="row" style={{ marginBottom: 10 }}>
            <b style={{ fontSize: 17 }}>{viewing.title}</b>
            <Badge value={viewing.status}>{viewing.status}</Badge>
            <Badge>{viewing.risk}</Badge>
            <span className="muted">v{viewing.version}</span>
          </div>
          <div className="kv"><b>分类</b><span>{viewing.category}</span></div>
          <div className="kv"><b>模块</b><span>{viewing.nodePath || '未分类'}</span></div>
          <div className="kv"><b>来源</b><span>{viewing.sourceTaskId ? `分析任务 #${viewing.sourceTaskId}` : '手动创建'}</span></div>
          <div className="kv"><b>更新时间</b><span>{fmtDate(viewing.updatedAt)}</span></div>
          <div className="divider" />
          <div className="out-card" style={{ whiteSpace: 'pre-wrap', lineHeight: 1.7 }}>{viewing.content || <span className="muted">（暂无正文）</span>}</div>
          <div className="row mt12">
            {viewing.status !== '已发布' && <button className="btn btn-primary" onClick={() => quickStatus(viewing, '已发布')}>发布</button>}
            {viewing.status === '已发布' && <button className="btn" onClick={() => quickStatus(viewing, '已撤销')}>撤销</button>}
            <button className="btn" onClick={() => openEdit(viewing)}>编辑</button>
            <span className="spacer" />
            <button className="btn btn-danger" onClick={() => remove(viewing)}>删除</button>
          </div>
        </Modal>
      )}

      {(creating || editing) && (
        <Modal title={editing ? `编辑知识 ${editing.code || ''}` : '新增知识'} onClose={() => { setCreating(false); setEditing(null); }} wide>
          <label className="field">
            <span className="req">知识标题</span>
            <input type="text" value={form.title} onChange={(e) => setForm({ ...form, title: e.target.value })} placeholder="例如：支付回调重复消费导致重复扣款" />
          </label>
          <div className="form-row">
            <label className="field">
              <span>分类</span>
              <select value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })}>
                {categories.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </label>
            <label className="field">
              <span>模块</span>
              <NodeSelect nodes={nodes} value={form.nodeId} onChange={(v) => setForm({ ...form, nodeId: v })} placeholder="未分类" />
            </label>
            <label className="field" style={{ maxWidth: 110 }}>
              <span>风险</span>
              <select value={form.risk} onChange={(e) => setForm({ ...form, risk: e.target.value })}>
                {['P0', 'P1', 'P2', 'P3'].map((p) => <option key={p} value={p}>{p}</option>)}
              </select>
            </label>
            {editing && (
              <label className="field" style={{ maxWidth: 130 }}>
                <span>状态</span>
                <select value={form.status} onChange={(e) => setForm({ ...form, status: e.target.value })}>
                  {['待审核', '已发布', '已撤销'].map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </label>
            )}
          </div>
          <label className="field">
            <span>正文</span>
            <textarea rows={8} value={form.content} onChange={(e) => setForm({ ...form, content: e.target.value })} placeholder="现象、原因、结论、可复用的排查方法…" />
          </label>
          <div className="row">
            <button className="btn" onClick={() => { setCreating(false); setEditing(null); }}>取消</button>
            <span className="spacer" />
            <button className="btn btn-primary" onClick={save}>{editing ? '保存修改' : '创建知识'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
