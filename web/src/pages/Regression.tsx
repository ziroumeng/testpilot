import { useEffect, useState } from 'react';
import { api, download } from '../api';
import { Badge, Modal, NodeSelect } from '../components';
import type { NodeItem, Regression } from '../types';
import { errMsg, fmtDate } from '../util';

const STATUSES = ['未执行', '通过', '失败', '阻塞'];

export default function Regression() {
  const [tab, setTab] = useState<'list' | 'done'>('list');
  const [items, setItems] = useState<Regression[]>([]);
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [showGen, setShowGen] = useState(false);
  const [genVersion, setGenVersion] = useState('');
  const [genNode, setGenNode] = useState<number | null>(null);
  const [genTitle, setGenTitle] = useState('');
  const [busy, setBusy] = useState(false);

  const load = () => api<{ items: Regression[] }>('/regressions').then((r) => { setItems(r.items); setError(''); }).catch((e) => setError(errMsg(e)));

  useEffect(() => {
    load();
    api<{ flat: NodeItem[] }>('/nodes').then((r) => setNodes(r.flat)).catch(() => {});
  }, []);

  const generate = async () => {
    setBusy(true); setError('');
    try {
      const reg = await api<Regression>('/regressions/generate', { method: 'POST', body: { version: genVersion.trim() || undefined, nodeId: genNode, title: genTitle.trim() || undefined } });
      setShowGen(false); setGenVersion(''); setGenNode(null); setGenTitle('');
      setNotice(`已生成回归清单「${reg.title}」，共 ${reg.stats.total} 项`);
      setTab('list');
      load();
    } catch (e) { setError(errMsg(e)); setShowGen(false); } finally { setBusy(false); }
  };

  const setStatus = async (itemId: number, status: string) => {
    try { await api(`/regressions/items/${itemId}`, { method: 'PUT', body: { status } }); load(); } catch (e) { setError(errMsg(e)); }
  };

  const remove = async (reg: Regression) => {
    if (!window.confirm(`确认删除回归清单「${reg.title}」？`)) return;
    try { await api(`/regressions/${reg.id}`, { method: 'DELETE' }); load(); } catch (e) { setError(errMsg(e)); }
  };

  const copyList = (reg: Regression) => {
    const text = [
      `${reg.title}${reg.version ? `（${reg.version}）` : ''}`,
      ...reg.items.map((it, i) => `${i + 1}. [${it.priority}][${it.status}] ${it.title}${it.reason ? ` —— ${it.reason}` : ''}`),
    ].join('\n');
    navigator.clipboard?.writeText(text).then(() => setNotice('清单已复制到剪贴板')).catch(() => setNotice('复制失败，请手动复制'));
  };

  const exportXlsx = (reg: Regression) => download(`/regressions/${reg.id}/export`, undefined, `回归清单-${reg.title}.xlsx`).catch((e) => setError(errMsg(e)));

  const active = items.filter((r) => r.stats.untested > 0);
  const done = items.filter((r) => r.stats.total > 0 && r.stats.untested === 0);
  const shown = tab === 'list' ? active : done;

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">回归测试清单</h2>
          <div className="page-desc">从高风险用例、历史 Bug 和变更模块生成可执行清单。</div>
        </div>
        <div className="row">
          {shown[0] && <button className="btn" onClick={() => exportXlsx(shown[0])}>⤓ 下载 XLSX</button>}
          <button className="btn btn-primary" onClick={() => setShowGen(true)}>＋ 生成清单</button>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'list' ? 'active' : ''}`} onClick={() => setTab('list')}>回归清单（{active.length}）</button>
        <button className={`tab ${tab === 'done' ? 'active' : ''}`} onClick={() => setTab('done')}>完成记录（{done.length}）</button>
      </div>

      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error} <button className="btn-icon" onClick={() => setError('')}>✕</button></div>}
      {notice && <div className="card" style={{ marginBottom: 12 }}>{notice} <button className="btn-icon" onClick={() => setNotice('')}>✕</button></div>}

      {shown.length === 0 && (
        <div className="card empty">
          {tab === 'list' ? '还没有进行中的回归清单，点击右上角「生成清单」从 P0/P1 用例与已发布的历史 Bug 生成。' : '还没有已完成的回归清单'}
        </div>
      )}

      {shown.map((reg) => (
        <div key={reg.id} className="card" style={{ marginBottom: 16 }}>
          <div className="card-head" style={{ alignItems: 'flex-start' }}>
            <div>
              <div className="row">
                <span className="card-title" style={{ marginBottom: 0 }}>{reg.title}</span>
                <Badge value={reg.stats.untested > 0 ? '执行中' : '已完成'}>{reg.stats.untested > 0 ? '执行中' : '已完成'}</Badge>
              </div>
              <div className="muted mt8">{reg.version || '未填版本'} · {fmtDate(reg.createdAt)} · {reg.stats.total} 项{reg.note ? ` · ${reg.note}` : ''}</div>
            </div>
            <div className="row">
              <div className="ring" style={{ background: `conic-gradient(var(--yellow-dark) ${reg.stats.progress}%, #efeee8 0)` }}>
                <div className="ring-inner">{reg.stats.progress}%</div>
              </div>
            </div>
          </div>

          <div>
            {reg.items.map((it) => (
              <div key={it.id} className="reg-item">
                <Badge>{it.priority}</Badge>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div className="cell-title">{it.title}</div>
                  <div className="cell-sub">{(it.nodePath || '未分类')} · {it.reason || '手动添加'}</div>
                </div>
                <select value={it.status} onChange={(e) => setStatus(it.id, e.target.value)} style={{ width: 96, padding: '6px 8px' }}>
                  {STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}
                </select>
              </div>
            ))}
          </div>

          <div className="row mt12">
            <span className="muted">{reg.stats.passed} 通过 · {reg.stats.failed} 失败 · {reg.stats.blocked} 阻塞 · {reg.stats.untested} 未执行</span>
            <span className="spacer" />
            <button className="btn btn-sm" onClick={() => copyList(reg)}>复制清单</button>
            <button className="btn btn-sm" onClick={() => exportXlsx(reg)}>下载 XLSX</button>
            <button className="btn btn-sm" onClick={() => remove(reg)}>删除</button>
          </div>
        </div>
      ))}

      {showGen && (
        <Modal title="生成回归清单" onClose={() => setShowGen(false)}>
          <div className="muted" style={{ marginBottom: 12 }}>规则：取该范围内优先级 P0/P1 的用例 + 已发布的历史 Bug / 回归规则类知识，去重后生成可执行清单。</div>
          <label className="field">
            <span>清单标题（可选）</span>
            <input type="text" value={genTitle} onChange={(e) => setGenTitle(e.target.value)} placeholder="例如：V2.9.0 上线前回归" />
          </label>
          <div className="form-row">
            <label className="field">
              <span>版本</span>
              <input type="text" value={genVersion} onChange={(e) => setGenVersion(e.target.value)} placeholder="例如：v2.9.0" />
            </label>
            <label className="field">
              <span>限定模块（可选）</span>
              <NodeSelect nodes={nodes} value={genNode} onChange={setGenNode} placeholder="全部模块" />
            </label>
          </div>
          <div className="row">
            <span className="spacer" />
            <button className="btn" onClick={() => setShowGen(false)}>取消</button>
            <button className="btn btn-primary" onClick={generate} disabled={busy}>{busy ? '生成中…' : '生成清单'}</button>
          </div>
        </Modal>
      )}
    </div>
  );
}
