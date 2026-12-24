import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../api';
import { Badge, CompletenessPanel, NodeSelect, OutputView, usePoll } from '../components';
import type { CheckResult, NodeItem, Task } from '../types';
import { errMsg, fmtDate, navigate } from '../util';

const TYPES = [
  { type: 'case_gen', label: '生成测试用例', short: '将需求拆解为可执行用例' },
  { type: 'bug_analysis', label: 'Bug 分析', short: '定位现象、证据和回归范围' },
  { type: 'log_analysis', label: '日志分析', short: '还原调用链与异常节点' },
  { type: 'sql_analysis', label: 'SQL 分析', short: '检查正确性、性能和一致性' },
  { type: 'regression_plan', label: '生成回归清单', short: '从改动与历史风险生成范围' },
];

const SAMPLES: Record<string, string> = {
  case_gen: '优惠券功能：订单结算页支持选择多张优惠券。需求：满 100 减 10 的券可与满 200 减 30 的券叠加使用，同类型券不可叠加；过期券不可选。需要覆盖正常叠加、过期券、金额边界、并发提交等场景。',
  bug_analysis: '支付成功后订单状态没有同步，一直显示待支付。复现步骤：1. 进入支付页选择套餐点击支付；2. 完成支付后返回订单列表；3. 订单状态仍为待支付。预期结果：支付成功后订单状态应变为已支付。实际结果：等待 1 分钟后仍未更新。',
  log_analysis: '2026-12-18 10:20 环境：staging，traceId=abc123。日志上下文：10:20:01 创建支付单 order=1001；10:20:02 发起回调 requestId=r-9f2；10:20:05 回调下游超时 timeout after 3000ms；10:20:06 重试第 1 次；10:20:09 回调成功但订单状态仍为待支付。预期行为：回调成功后订单状态应更新为已支付。',
  sql_analysis: 'SQL：select id, order_no, status, updated_at from orders where user_id = 10086 order by created_at desc limit 20。表结构：orders(id, user_id, order_no, status, created_at, updated_at)，数据量约 500 万行。分析目标：检查 SQL 正确性和性能风险，确认索引是否合理，以及分页查询结果是否一致。',
  regression_plan: '本次改动支付回调逻辑，涉及支付中心/订单同步/积分发放模块，版本 v2.9.0。历史易回归点：重复回调导致重复加积分、订单状态不同步、优惠券重复核销。',
};

const SAMPLE_NAME: Record<string, string> = {
  case_gen: '优惠券叠加规则',
  bug_analysis: '支付成功后订单状态未同步',
  log_analysis: '支付回调超时排查',
  sql_analysis: '订单查询 SQL 审核',
  regression_plan: '支付回调优化回归',
};

export default function QuickTask({ params }: { params: URLSearchParams }) {
  const preset = params.get('preset');
  const [nodes, setNodes] = useState<NodeItem[]>([]);
  const [selected, setSelected] = useState<string[]>(preset && TYPES.some((t) => t.type === preset) ? [preset] : []);
  const [nodeId, setNodeId] = useState<number | null>(null);
  const [title, setTitle] = useState('');
  const [input, setInput] = useState('');
  const [checks, setChecks] = useState<Record<string, CheckResult>>({});
  const [error, setError] = useState('');
  const [creating, setCreating] = useState(false);
  const [result, setResult] = useState<Task | null>(null);
  const [children, setChildren] = useState<Task[]>([]);
  const [expanded, setExpanded] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    api<{ flat: NodeItem[] }>('/nodes').then((r) => setNodes(r.flat)).catch(() => {});
  }, []);

  const selectedKey = selected.join(',');
  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    if (selected.length === 0) { setChecks({}); return; }
    timer.current = setTimeout(() => {
      Promise.all(selected.map((t) =>
        api<CheckResult>('/tasks/check', { method: 'POST', body: { type: t, input, title } }).then((c) => [t, c] as const),
      )).then((pairs) => setChecks(Object.fromEntries(pairs))).catch(() => {});
    }, 350);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [input, title, selectedKey]);

  const running = result?.status === '执行中' || children.some((c) => c.status === '执行中');
  usePoll(() => {
    if (!result) return;
    api<Task>(`/tasks/${result.id}`).then((t) => { setResult(t); setChildren(t.children || []); }).catch(() => {});
  }, running);

  const toggle = (type: string) => {
    setSelected((s) => (s.includes(type) ? s.filter((x) => x !== type) : [...s, type]));
  };

  const loadSample = () => {
    const types = selected.length ? selected : ['bug_analysis'];
    const text = types.map((t) => SAMPLES[t]).filter(Boolean).join('\n\n');
    setInput(text);
    if (!title) {
      setTitle(types.length === 1 ? SAMPLE_NAME[types[0]] : `组合任务 · ${types.length} 项`);
    }
  };

  const create = async () => {
    if (selected.length === 0) { setError('请至少勾选一种任务类型'); return; }
    setCreating(true);
    setError('');
    try {
      const r = await api<{ task: Task; children: Task[] }>('/tasks/quick', {
        method: 'POST',
        body: { types: selected, nodeId, title: title.trim() || undefined, input },
      });
      setResult(r.task);
      setChildren(r.children);
      setExpanded(r.children[0]?.id ?? r.task.id);
    } catch (e) {
      setError(errMsg(e));
    } finally {
      setCreating(false);
    }
  };

  const selectedLabels = useMemo(() => selected.map((t) => TYPES.find((x) => x.type === t)?.label || t), [selected]);
  const overallScore = selected.length ? Math.round(selected.reduce((s, t) => s + (checks[t]?.score ?? 0), 0) / selected.length) : 0;
  const missingCount = selected.reduce((s, t) => s + (checks[t]?.missing.length ?? 0), 0);

  return (
    <div className="page-wrap">
      <div className="page-head">
        <div>
          <h2 className="page-title">快速创建任务</h2>
          <div className="page-desc">勾选单项或组合任务，共享上下文并自动拆解为独立子任务。</div>
        </div>
      </div>

      <div className="type-grid">
        {TYPES.map((t) => (
          <button key={t.type} className={`type-card ${selected.includes(t.type) ? 'active' : ''}`} onClick={() => toggle(t.type)}>
            <span className="type-check">{selected.includes(t.type) ? '✓' : ''}</span>
            <b>{t.label}</b>
            <span className="muted">{t.short}</span>
          </button>
        ))}
        <button className="type-card" onClick={() => navigate('reports')}>
          <b>生成测试报告</b>
          <span className="muted">汇总多来源形成质量结论（到测试报告页生成）</span>
        </button>
      </div>

      <div className="grid-2 mt16">
        <div className="card">
          <div className="card-title">智能输入</div>
          <div className="card-sub">文本一次输入，按任务模板分别创建子任务{selectedLabels.length > 0 ? `（已选：${selectedLabels.join('、')}）` : ''}</div>
          <label className="field">
            <span>任务标题（可选，多个子任务共用）</span>
            <input type="text" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="例如：支付回调组合排查" />
          </label>
          <label className="field">
            <span>项目 / 模块 / 子模块</span>
            <NodeSelect nodes={nodes} value={nodeId} onChange={setNodeId} placeholder="未分类" />
          </label>
          <label className="field">
            <span>完整上下文</span>
            <textarea rows={8} value={input} onChange={(e) => setInput(e.target.value)} placeholder="粘贴 Bug 现象、复现步骤、实际/预期结果、相关改动…" />
          </label>
          {error && <div className="form-error">{error}</div>}
          <div className="row mt8">
            <button className="btn btn-primary" onClick={create} disabled={creating || selected.length === 0}>
              {creating ? '创建中…' : '✦ 检查信息并创建任务'}
            </button>
            <button className="btn" onClick={loadSample}>载入示例</button>
            {selected.length > 0 && <span className="muted">已选 {selected.length} 种任务</span>}
          </div>
        </div>

        <div className="stack">
          <div className="card">
            <div className="card-title">创建前检查</div>
            <div className="card-sub">{selected.length} 个任务 · {missingCount} 个待补项</div>
            {selected.length === 0 && <div className="muted">先勾选任务类型，这里会提示每个任务缺少哪些信息。</div>}
            {selected.map((t) => {
              const def = TYPES.find((x) => x.type === t)!;
              const check = checks[t];
              return (
                <div key={t} className="out-card" style={{ marginBottom: 8 }}>
                  <div className="out-card-head">
                    <b>{def.label}</b>
                    <span className="spacer" />
                    <Badge value={!check ? '待审核' : check.score >= 60 ? '通过' : '待补充'}>
                      {!check ? '检查中…' : check.score >= 60 ? '信息完整' : '待补充'}
                    </Badge>
                  </div>
                  {check && check.missing.length > 0 ? (
                    <div className="hint-box" style={{ marginTop: 4 }}>
                      <b>建议补充</b>
                      <ul>{check.missing.map((m) => <li key={m.label}>{m.label}：{m.hint}</li>)}</ul>
                    </div>
                  ) : (
                    <div className="muted">{check ? '必填信息已齐，可直接创建并开始分析' : '正在检查输入…'}</div>
                  )}
                </div>
              );
            })}
            {selected.length > 0 && (
              <div className="muted mt8">组合任务会保存为一个父任务，子任务分别进入对应列表，便于独立审核和重试。当前平均完整度：{overallScore}%</div>
            )}
          </div>
          {selected.length > 1 && (
            <CompletenessPanel check={null} extra={<div className="muted mt8">每个任务类型的完整度见上方卡片</div>} />
          )}
        </div>
      </div>

      {result && (
        <div className="card mt16">
          <div className="card-head">
            <div>
              <div className="card-title">{result.title}</div>
              <div className="card-sub" style={{ marginBottom: 0 }}>
                {result.type === 'composite' ? `组合任务 · ${children.length} 个子任务` : '任务'} · 创建于 {fmtDate(result.createdAt)}
              </div>
            </div>
            <div className="row">
              <Badge value={result.status}>{result.status}</Badge>
              <button className="btn btn-sm" onClick={() => navigate('tasks', { open: result.id })}>查看详情 ›</button>
            </div>
          </div>

          {(result.type === 'composite' ? children : [result]).map((c) => (
            <div key={c.id} className={`task-card ${expanded === c.id ? 'active' : ''}`} onClick={() => setExpanded(expanded === c.id ? null : c.id)}>
              <div className="row">
                <Badge>{c.risk}</Badge>
                <b>{c.typeLabel || c.type}</b>
                <span className="muted">{c.title}</span>
                <span className="spacer" />
                {c.completeness < 60 && c.status === '待补充' && <span className="muted">完整度 {c.completeness}%</span>}
                <Badge value={c.status}>{c.status}</Badge>
              </div>
              {expanded === c.id && (
                <div className="mt12" onClick={(e) => e.stopPropagation()}>
                  {c.error && <div className="form-error">分析失败：{c.error}</div>}
                  {c.status === '待补充' && (
                    <div className="hint-box">
                      信息不完整（{c.completeness}%），请到任务详情补充上下文后重新分析。
                      <button className="btn btn-sm" style={{ marginLeft: 8 }} onClick={() => navigate('tasks', { open: c.id })}>去补充</button>
                    </div>
                  )}
                  {c.output && <OutputView output={c.output} type={c.type} />}
                  {!c.output && c.status === '执行中' && <div className="muted">AI 正在分析，请稍候…</div>}
                </div>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
