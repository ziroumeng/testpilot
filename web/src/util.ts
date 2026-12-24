export const fmtDate = (s?: string | null) => {
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s).slice(0, 10);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export const fmtDateTime = (s?: string | null) => {
  if (!s) return '';
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return String(s);
  return `${fmtDate(s)} ${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
};

export function navigate(path: string, params?: Record<string, string | number | undefined | null>) {
  const entries = params ? Object.entries(params).filter(([, v]) => v !== undefined && v !== null && v !== '') : [];
  const qs = entries.length ? '?' + new URLSearchParams(entries.map(([k, v]) => [k, String(v)])).toString() : '';
  window.location.hash = `#/${path}${qs}`;
}

export function parseHash(): { path: string; params: URLSearchParams } {
  const h = window.location.hash.replace(/^#\/?/, '');
  const [p, q] = h.split('?');
  return { path: p || 'home', params: new URLSearchParams(q || '') };
}

export const errMsg = (e: unknown) => (e instanceof Error ? e.message : String(e));

// 从任务输出里解析 JSON，失败返回 null
export function tryParse(output?: string | null): any {
  if (!output) return null;
  try { return JSON.parse(output); } catch { return null; }
}
