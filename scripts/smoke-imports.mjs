// 真实数据冒烟：导入视造 Playwright 报告 + CSV，导出报告 Word/Markdown
const BASE = process.argv[2] || 'http://localhost:5180';
const SHIZAO = 'D:/WorkFile/测试/用例/Vspace/视造';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let token = '';

async function call(path, opts = {}) {
  const res = await fetch(BASE + '/api' + path, {
    method: opts.method || 'GET',
    headers: {
      ...(opts.body ? { 'Content-Type': 'application/json' } : {}),
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
  });
  const ct = res.headers.get('content-type') || '';
  const data = ct.includes('application/json') ? await res.json() : Buffer.from(await res.arrayBuffer());
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${path} → ${res.status} ${data?.error || ''}`);
  return data;
}

for (let i = 0; i < 60; i++) {
  try { const r = await fetch(BASE + '/api/health'); if (r.ok) break; } catch { /* retry */ }
  await sleep(500);
}
token = (await call('/auth/login', { method: 'POST', body: { username: 'admin', password: 'admin123' } })).token;

// 1. Playwright HTML 报告（本机路径，目录形式）
const pw = await call('/imports', { method: 'POST', body: { source: 'playwright', mode: 'path', path: `${SHIZAO}/playwright-report/vspace` } });
console.log('PASS Playwright 报告导入:', `${pw.name} · ${pw.kind} · 共 ${pw.total} · 通过 ${pw.passed} / 失败 ${pw.failed} / 跳过 ${pw.skipped}`);

// 2. CSV（本机路径）
const csv = await call('/imports', { method: 'POST', body: { source: 'csv', mode: 'path', path: `${SHIZAO}/测试报告/Shizao预扣积分校验-2026-12-17-11-27-37.csv` } });
console.log('PASS CSV 导入:', `${csv.name} · ${csv.kind} · 共 ${csv.total} · 通过 ${csv.passed} / 失败 ${csv.failed} / 跳过 ${csv.skipped}`);

// 3. 执行记录列表
const runs = await call('/case-runs?limit=5');
console.log('执行记录统计:', JSON.stringify(runs.stats));
console.log('最新记录示例:', JSON.stringify(runs.items[0], null, 0).slice(0, 320));

// 4. 报告导出
const reports = await call('/reports');
if (reports.items.length) {
  const id = reports.items[0].id;
  const md = await call(`/reports/${id}/export?format=md`);
  console.log('PASS 导出 Markdown:', md.toString('utf8').split('\n')[0].slice(0, 80), '| 字节', md.length);
  const docx = await call(`/reports/${id}/export?format=docx`);
  console.log('PASS 导出 Word:', 'PK头=' + docx.subarray(0, 2).toString(), '| 字节', docx.length);
} else {
  console.log('（库里还没有报告，跳过导出；测试套件已覆盖导出逻辑）');
}
console.log('DONE');
