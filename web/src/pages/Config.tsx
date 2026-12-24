import { useEffect, useState, type ReactNode } from 'react';
import { api } from '../api';
import { Badge, NodeSelect } from '../components';
import type { NodeItem } from '../types';
import { errMsg } from '../util';

const ROLE_LABEL: Record<number, string> = { 1: '项目', 2: '模块', 3: '子模块' };

const MODEL_KEYS: { key: string; label: string; hint: string }[] = [
  { key: 'default', label: '默认模型', hint: '未单独指定的任务类型使用' },
  { key: 'case_gen', label: '生成测试用例', hint: '结构化 JSON 输出' },
  { key: 'bug_analysis', label: 'Bug 分析', hint: '根因分析，建议用更强模型' },
  { key: 'log_analysis', label: '日志分析', hint: '调用链还原' },
  { key: 'sql_analysis', label: 'SQL 分析', hint: '审核结论' },
  { key: 'regression_plan', label: '生成回归清单', hint: '回归范围拆解' },
  { key: 'report', label: '生成测试报告', hint: '多来源汇总，输出较长' },
  { key: 'check', label: '轻量校验（预留）', hint: '简单判断类任务' },
];

const OUTPUT_TEMPLATES: { type: string; label: string; fields: string[] }[] = [
  { type: 'case_gen', label: '生成测试用例', fields: ['用例标题', '优先级 P0-P3', '类型', '前置条件', '步骤', '预期结果'] },
  { type: 'bug_analysis', label: 'Bug 分析', fields: ['影响模块', '证据链', '可能原因', '排查路径', '回归范围'] },
  { type: 'log_analysis', label: '日志分析', fields: ['异常摘要', '关键时间线', '错误片段', '可能原因', '排查建议'] },
  { type: 'sql_analysis', label: 'SQL 分析', fields: ['SQL 正确性', '性能风险', '影响范围', '优化建议', '审核结论'] },
  { type: 'regression_plan', label: '生成回归清单', fields: ['回归项标题', '优先级', '类型（核心用例/历史Bug/关联功能）', '回归原因'] },
  { type: 'report', label: '生成测试报告', fields: ['概述', '测试范围', '用例与执行情况', '缺陷与分析结论', '回归测试结果', '风险与遗留问题', '上线结论'] },
];

export default function Config() {
  const [tab, setTab] = useState<'modules' | 'ai' | 'templates'>('modules');
  const [tree, setTree] = useState<NodeItem[]>([]);
  const [flat, setFlat] = useState<NodeItem[]>([]);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [parentId, setParentId] = useState<number | null>(null);
  const [newName, setNewName] = useState('');

  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [models, setModels] = useState<Record<string, string>>({});
  const [modelList, setModelList] = useState<string[]>([]);
  const [modelsError, setModelsError] = useState('');
  const [saving, setSaving] = useState(false);

  const loadNodes = () => api<{ tree: NodeItem[]; flat: NodeItem[] }>('/nodes').then((r) => { setTree(r.tree); setFlat(r.flat); }).catch((e) => setError(errMsg(e)));
  const loadCfg = () => api<{ aiBaseUrl: string; aiApiKey: string; aiModels: Record<string, string> }>('/config')
    .then((r) => { setBaseUrl(r.aiBaseUrl); setApiKey(r.aiApiKey); setModels(r.aiModels || {}); })
    .catch((e) => setError(errMsg(e)));

  useEffect(() => { loadNodes(); loadCfg(); }, []);

  const addNode = async () => {
    setError(''); setNotice('');
    try {
      await api('/nodes', { method: 'POST', body: { parentId, name: newName } });
      setNewName(''); setParentId(null);
      setNotice('模块已添加');
      loadNodes();
    } catch (e) { setError(errMsg(e)); }
  };

  const toggleNode = async (n: NodeItem) => {
    try { await api(`/nodes/${n.id}`, { method: 'PUT', body: { enabled: !n.enabled } }); loadNodes(); } catch (e) { setError(errMsg(e)); }
  };

  const removeNode = async (n: NodeItem) => {
    if (!window.confirm(`确认删除「${n.name}」？`)) return;
    try { await api(`/nodes/${n.id}`, { method: 'DELETE' }); setNotice('模块已删除'); loadNodes(); } catch (e) { setError(errMsg(e)); }
  };

  const fetchModels = async () => {
    setModelsError('');
    try {
      const r = await api<{ models: string[] }>('/config/models');
      setModelList(r.models);
      setNotice(`已拉取 ${r.models.length} 个模型`);
    } catch (e) { setModelsError(errMsg(e)); }
  };

  const saveAi = async () => {
    setSaving(true); setError(''); setNotice('');
    try {
      const r = await api<{ aiBaseUrl: string; aiApiKey: string; aiModels: Record<string, string> }>('/config', { method: 'PUT', body: { aiBaseUrl: baseUrl, aiApiKey: apiKey, aiModels: models } });
      setBaseUrl(r.aiBaseUrl); setApiKey(r.aiApiKey); setModels(r.aiModels);
      setNotice('大模型配置已保存');
    } catch (e) { setError(errMsg(e)); } finally { setSaving(false); }
  };

  const renderNode = (n: NodeItem): ReactNode => (
    <div key={n.id}>
      <div className="row" style={{ padding: '7px 0', borderBottom: '1px solid #f2f1ea', paddingLeft: (n.level - 1) * 22 }}>
        <span style={{ width: 6, height: 6, borderRadius: '50%', background: n.enabled ? 'var(--yellow-dark)' : '#ccc', flex: '0 0 6px' }} />
        <b style={{ fontWeight: n.level === 1 ? 800 : 600 }}>{n.name}</b>
        <Badge value={n.enabled ? '启用' : '停用'}>{ROLE_LABEL[n.level]}</Badge>
        <span className="spacer" />
        <button className="btn btn-sm" onClick={() => toggleNode(n)}>{n.enabled ? '停用' : '启用'}</button>
        <button className="btn btn-sm" onClick={() => removeNode(n)}>删除</button>
      </div>
      {n.children?.map(renderNode)}
    </div>
  );

  const parentOptions = flat.filter((n) => n.enabled && n.level < 3);

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">配置中心</h2>
          <div className="page-desc">配置三级模块、模型厂商、输出模板和任务关联规则。</div>
        </div>
      </div>

      <div className="tabs">
        <button className={`tab ${tab === 'modules' ? 'active' : ''}`} onClick={() => setTab('modules')}>项目与模块</button>
        <button className={`tab ${tab === 'ai' ? 'active' : ''}`} onClick={() => setTab('ai')}>大模型</button>
        <button className={`tab ${tab === 'templates' ? 'active' : ''}`} onClick={() => setTab('templates')}>格式模板</button>
      </div>

      {error && <div className="card" style={{ color: 'var(--red)', marginBottom: 12 }}>{error} <button className="btn-icon" onClick={() => setError('')}>✕</button></div>}
      {notice && <div className="card" style={{ marginBottom: 12 }}>{notice} <button className="btn-icon" onClick={() => setNotice('')}>✕</button></div>}

      {tab === 'modules' && (
        <div className="grid-2">
          <div className="card">
            <div className="card-title">三级模块结构</div>
            <div className="card-sub">停用后不再出现在新建表单中，历史数据保留</div>
            {tree.length === 0 && <div className="empty">还没有模块，在右侧添加第一个项目</div>}
            {tree.map(renderNode)}
          </div>
          <div className="card">
            <div className="card-title">新增模块</div>
            <div className="card-sub">项目 → 模块 → 子模块</div>
            <label className="field">
              <span>上级（不选则新建项目）</span>
              <select value={parentId ?? ''} onChange={(e) => setParentId(e.target.value ? Number(e.target.value) : null)}>
                <option value="">（新建项目）</option>
                {parentOptions.map((n) => (
                  <option key={n.id} value={n.id}>{'　'.repeat(Math.max(0, n.level - 1))}{n.name}（新建{ROLE_LABEL[n.level + 1]}）</option>
                ))}
              </select>
            </label>
            <label className="field">
              <span className="req">名称</span>
              <input type="text" value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="例如：支付中心" />
            </label>
            <button className="btn btn-primary" onClick={addNode} disabled={!newName.trim()}>＋ 添加{parentId ? ROLE_LABEL[(flat.find((f) => f.id === parentId)?.level || 1) + 1] : '项目'}</button>
          </div>
        </div>
      )}

      {tab === 'ai' && (
        <div className="grid-2-even">
          <div className="card">
            <div className="card-title">接口配置</div>
            <div className="card-sub">OpenAI 兼容协议（/v1/chat/completions），保存后立即生效</div>
            <label className="field">
              <span className="req">接口地址</span>
              <input type="text" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="https://test.apiqik-kratos.apiqik.com" />
            </label>
            <label className="field">
              <span>API Key</span>
              <input type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="sk-…" />
            </label>
            <div className="muted">默认值来自 .env；这里保存的配置写入数据库并优先生效。</div>
            <div className="row mt16">
              <button className="btn btn-primary" onClick={saveAi} disabled={saving}>{saving ? '保存中…' : '保存配置'}</button>
              <button className="btn" onClick={fetchModels}>拉取模型列表</button>
            </div>
            {modelsError && <div className="form-error">拉取失败：{modelsError}</div>}
            {modelList.length > 0 && (
              <details className="mt12">
                <summary className="muted">网关可用模型（{modelList.length}）</summary>
                <div className="row mt8" style={{ maxHeight: 180, overflowY: 'auto' }}>
                  {modelList.filter((m) => /claude|gpt|gemini|deepseek/i.test(m)).map((m) => <span key={m} className="badge badge-gray">{m}</span>)}
                </div>
              </details>
            )}
          </div>
          <div className="card">
            <div className="card-title">按任务类型选择模型</div>
            <div className="card-sub">留空则回退到默认模型；修改后点击左侧「保存配置」</div>
            <datalist id="model-options">
              {modelList.map((m) => <option key={m} value={m} />)}
            </datalist>
            {MODEL_KEYS.map((m) => (
              <label key={m.key} className="field">
                <span>{m.label} <span className="muted" style={{ fontWeight: 400 }}>· {m.hint}</span></span>
                <input
                  type="text"
                  list="model-options"
                  value={models[m.key] || ''}
                  onChange={(e) => setModels({ ...models, [m.key]: e.target.value })}
                  placeholder="例如：claude-sonnet-5-5"
                />
              </label>
            ))}
          </div>
        </div>
      )}

      {tab === 'templates' && (
        <div className="card">
          <div className="card-title">输出模板</div>
          <div className="card-sub">每类任务的固定输出结构，由后端提示词模板统一约束（server/prompts.ts）</div>
          <div className="table-wrap">
            <table className="tbl">
              <thead><tr><th>任务类型</th><th>标识</th><th>输出结构</th></tr></thead>
              <tbody>
                {OUTPUT_TEMPLATES.map((t) => (
                  <tr key={t.type}>
                    <td className="cell-title">{t.label}</td>
                    <td><code>{t.type}</code></td>
                    <td>
                      <div className="row">{t.fields.map((f) => <span key={f} className="badge badge-yellow">{f}</span>)}</div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
}
