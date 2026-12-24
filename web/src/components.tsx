import { useEffect, useRef, useState, type ReactNode } from 'react';
import type { CheckResult, NodeItem } from './types';
import { tryParse } from './util';

export function NodeSelect({
  nodes, value, onChange, placeholder = '全部模块', allowEmpty = true,
}: {
  nodes: NodeItem[];
  value: number | null;
  onChange: (v: number | null) => void;
  placeholder?: string;
  allowEmpty?: boolean;
}) {
  const visible = nodes.filter((n) => n.enabled);
  return (
    <select value={value ?? ''} onChange={(e) => onChange(e.target.value ? Number(e.target.value) : null)}>
      {allowEmpty && <option value="">{placeholder}</option>}
      {visible.map((n) => (
        <option key={n.id} value={n.id}>
          {'　'.repeat(Math.max(0, n.level - 1))}{n.name}
        </option>
      ))}
    </select>
  );
}

export function tone(v?: string | null) {
  if (!v) return 'gray';
  if (['通过', '已完成', '已发布', '可上线'].includes(v)) return 'green';
  if (['失败', '已退回', '不可上线', 'P0'].includes(v)) return 'red';
  if (['阻塞', '有条件上线'].includes(v)) return 'orange';
  if (['待审核', '待补充', 'P1', '执行中', '启用'].includes(v)) return 'yellow';
  if (['未执行', 'P2', '待定', '停用'].includes(v)) return 'gray';
  if (v === 'P3') return 'blue';
  return 'gray';
}

export function Badge({ children, value }: { children: ReactNode; value?: string }) {
  return <span className={`badge badge-${tone(value ?? String(children))}`}>{children}</span>;
}

const FIELD_LABELS: Record<string, string> = {
  summary: '摘要', impactModule: '影响模块', riskLevel: '风险等级', evidence: '证据链',
  possibleCauses: '可能原因', troubleshooting: '排查路径', regressionScope: '回归范围', suggestedFix: '修复建议',
  timeline: '关键时间线', errorSnippets: '错误片段', suggestions: '排查建议',
  correctness: 'SQL 正确性', performanceRisks: '性能风险', impactScope: '影响范围', optimizations: '优化建议', conclusion: '审核结论',
  items: '回归项', cases: '用例', title: '标题', priority: '优先级', type: '类型', reason: '原因',
  precondition: '前置条件', steps: '步骤', expected: '预期结果',
};

function scalar(v: unknown): ReactNode {
  if (v === null || v === undefined || v === '') return <span className="muted">—</span>;
  if (typeof v === 'boolean') return String(v);
  return String(v);
}

function ValueView({ value, depth = 0 }: { value: unknown; depth?: number }) {
  if (value === null || value === undefined || value === '') return <span className="muted">—</span>;
  if (typeof value !== 'object') return <span>{String(value)}</span>;
  if (Array.isArray(value)) {
    if (value.length === 0) return <span className="muted">—</span>;
    return (
      <ul className="out-list">
        {value.map((x, i) => (
          <li key={i}><ValueView value={x} depth={depth + 1} /></li>
        ))}
      </ul>
    );
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== null && v !== undefined && v !== '');
  return (
    <div className="out-obj">
      {entries.map(([k, v]) => (
        <div key={k} className="out-row">
          <div className="out-key">{FIELD_LABELS[k] || k}</div>
          <div className="out-val"><ValueView value={v} depth={depth + 1} /></div>
        </div>
      ))}
    </div>
  );
}

export function OutputView({ output, type }: { output?: string | null; type?: string }) {
  if (!output) return <div className="muted">暂无输出</div>;
  const parsed = tryParse(output);
  if (parsed === null) return <pre className="pre">{output}</pre>;

  // 生成用例 / 回归清单：列表型输出，渲染成紧凑列表
  if (type === 'case_gen' && Array.isArray(parsed.cases)) {
    return (
      <div>
        <div className="muted" style={{ marginBottom: 8 }}>共生成 {parsed.cases.length} 条用例（已写入用例库，待审核）</div>
        {parsed.cases.map((c: any, i: number) => (
          <div key={i} className="out-card">
            <div className="out-card-head">
              <Badge>{c.priority || 'P1'}</Badge>
              <b>{c.title}</b>
              <span className="muted">{c.type}</span>
            </div>
            <ValueView value={Object.fromEntries(Object.entries(c).filter(([k]) => !['title', 'priority', 'type'].includes(k)))} />
          </div>
        ))}
      </div>
    );
  }
  if (type === 'regression_plan' && Array.isArray(parsed.items)) {
    return (
      <div>
        {parsed.items.map((it: any, i: number) => (
          <div key={i} className="out-card">
            <div className="out-card-head">
              <Badge>{it.priority || 'P1'}</Badge>
              <b>{it.title}</b>
              <span className="muted">{it.type}</span>
            </div>
            {it.reason && <div className="muted">{it.reason}</div>}
          </div>
        ))}
      </div>
    );
  }
  if (Array.isArray(parsed)) return <ValueView value={parsed} />;
  if (typeof parsed === 'object') return <ValueView value={parsed} />;
  return <pre className="pre">{output}</pre>;
}

// 轻量 Markdown 渲染（标题 / 列表 / 粗体 / 行内代码）
export function Markdown({ text }: { text: string }) {
  const lines = String(text || '').split('\n');
  const blocks: ReactNode[] = [];
  let list: string[] = [];
  const flush = () => {
    if (list.length) {
      const items = list;
      blocks.push(<ul key={`ul-${blocks.length}`}>{items.map((l, i) => <li key={i}>{inline(l)}</li>)}</ul>);
      list = [];
    }
  };
  lines.forEach((raw) => {
    const line = raw.replace(/\r$/, '');
    if (/^\s*[-*]\s+/.test(line)) { list.push(line.replace(/^\s*[-*]\s+/, '')); return; }
    flush();
    if (/^###\s+/.test(line)) blocks.push(<h4 key={blocks.length}>{inline(line.replace(/^###\s+/, ''))}</h4>);
    else if (/^##\s+/.test(line)) blocks.push(<h3 key={blocks.length}>{inline(line.replace(/^##\s+/, ''))}</h3>);
    else if (/^#\s+/.test(line)) blocks.push(<h2 key={blocks.length}>{inline(line.replace(/^#\s+/, ''))}</h2>);
    else if (!line.trim()) { /* skip */ }
    else blocks.push(<p key={blocks.length}>{inline(line)}</p>);
  });
  flush();
  return <div className="md">{blocks}</div>;
}

function inline(s: string): ReactNode {
  const parts = s.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <b key={i}>{p.slice(2, -2)}</b>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    return <span key={i}>{p}</span>;
  });
}

export function Modal({ title, onClose, children, wide }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean }) {
  return (
    <div className="modal-mask" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={`modal ${wide ? 'modal-wide' : ''}`}>
        <div className="modal-head">
          <b>{title}</b>
          <button className="btn-icon" onClick={onClose}>✕</button>
        </div>
        <div className="modal-body">{children}</div>
      </div>
    </div>
  );
}

// 输入完整度面板
export function CompletenessPanel({ check, extra }: { check: CheckResult | null; extra?: ReactNode }) {
  const score = check?.score ?? 0;
  return (
    <div className="card">
      <div className="card-title">输入完整度</div>
      <div className="muted" style={{ marginBottom: 10 }}>不会编造缺失内容</div>
      <div className="score-row">
        <span className="score-num">{score}%</span>
        <span className="muted">当前输入完整度</span>
      </div>
      <div className="bar"><div className="bar-fill" style={{ width: `${score}%` }} /></div>
      <div style={{ marginTop: 14 }}>
        {(check?.items || []).map((it) => (
          <div key={it.label} className="check-row">
            <span>{it.ok ? '✓' : '⚠'}</span>
            <span className={it.ok ? '' : 'check-miss'}>{it.label}</span>
            <span className="muted" style={{ marginLeft: 'auto' }}>{it.ok ? '已填写' : '建议补充'}</span>
          </div>
        ))}
      </div>
      {check && check.missing.length > 0 && (
        <div className="hint-box">
          <b>建议补充</b>
          <ul>{check.missing.map((m) => <li key={m.label}>{m.label}：{m.hint}</li>)}</ul>
        </div>
      )}
      {extra}
    </div>
  );
}

// 轮询：active 为 true 时每隔 ms 调用 fn
export function usePoll(fn: () => void, active: boolean, ms = 1500) {
  const ref = useRef(fn);
  ref.current = fn;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => ref.current(), ms);
    return () => clearInterval(t);
  }, [active, ms]);
}

export function useLoad<T>(loader: () => Promise<T>, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const reload = () => {
    setLoading(true);
    loader().then((d) => { setData(d); setError(''); }).catch((e) => setError(e instanceof Error ? e.message : String(e))).finally(() => setLoading(false));
  };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  useEffect(() => { reload(); }, deps);
  return { data, error, loading, reload, setData };
}
