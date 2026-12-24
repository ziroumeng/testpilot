// 真实 AI 端到端冒烟：登录 → 生成用例 → Bug 分析 → 回归清单 → 测试报告 → 首页看板
// 用法：先启动服务（npm start），再执行 node scripts/smoke-ai.mjs [baseUrl]
const BASE = process.argv[2] || process.env.SMOKE_BASE || 'http://localhost:5180';
const USER = process.env.ADMIN_USERNAME || 'admin';
const PASS = process.env.ADMIN_PASSWORD || 'admin123';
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
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${opts.method || 'GET'} ${path} → ${res.status} ${data.error || ''}`);
  return data;
}

async function waitHealth() {
  for (let i = 0; i < 60; i++) {
    try { const r = await fetch(BASE + '/api/health'); if (r.ok) return; } catch { /* retry */ }
    await sleep(500);
  }
  throw new Error(`服务未启动：${BASE}`);
}

async function waitTask(id, timeoutMs = 240000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const t = await call(`/tasks/${id}`);
    if (t.status !== '执行中') return t;
    await sleep(1500);
  }
  throw new Error(`任务 #${id} 等待超时`);
}

const results = [];
function check(name, ok, detail = '') {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? ' — ' + detail : ''}`);
}

await waitHealth();
console.log('服务已就绪：', BASE);

const login = await call('/auth/login', { method: 'POST', body: { username: USER, password: PASS } });
token = login.token;
check('登录', !!token);

const nodes = await call('/nodes');
const leaf = nodes.flat.find((n) => n.level === 3);
console.log('使用模块：', leaf.path);

// 1. 生成测试用例
const caseTask = await call('/tasks', {
  method: 'POST',
  body: {
    type: 'case_gen', title: '优惠券叠加规则用例生成', nodeId: leaf.id,
    input: '优惠券功能：订单结算页支持选择多张优惠券。满 100 减 10 的券可与满 200 减 30 的券叠加使用，同类型券不可叠加；过期券不可选；订单金额刚好等于门槛时可用。需要覆盖正常叠加、过期券、金额边界等场景。',
  },
});
const caseDone = await waitTask(caseTask.id);
const caseOutput = JSON.parse(caseDone.output || '{}');
const cases = caseDone.type === 'case_gen' ? (await call('/cases?search=')).items.filter((c) => c.sourceTaskId === caseDone.id) : [];
check('生成测试用例（AI 返回 JSON 并写入用例库）', caseDone.status === '待审核' && Array.isArray(caseOutput.cases) && cases.length > 0,
  `status=${caseDone.status}, 用例 ${cases.length} 条${caseDone.error ? ', error=' + caseDone.error : ''}`);
if (cases[0]) console.log('   示例：', cases[0].code, cases[0].title, `[${cases[0].priority}/${cases[0].type}]`);

// 2. Bug 分析
const bugTask = await call('/tasks', {
  method: 'POST',
  body: {
    type: 'bug_analysis', title: '支付成功后订单状态未同步', nodeId: leaf.id, risk: 'P0',
    input: '支付成功后订单状态没有同步，一直显示待支付。复现步骤：1. 进入支付页选择套餐点击支付；2. 完成支付后返回订单列表；3. 订单状态仍为待支付。预期结果：支付成功后订单状态应变为已支付。实际结果：等待 1 分钟后仍未更新。',
  },
});
const bugDone = await waitTask(bugTask.id);
const bugOut = JSON.parse(bugDone.output || '{}');
check('Bug 分析（结构化输出）', bugDone.status === '待审核' && !!bugOut.summary && Array.isArray(bugOut.possibleCauses) && bugOut.possibleCauses.length > 0,
  `status=${bugDone.status}, 字段=${Object.keys(bugOut).join(',')}${bugDone.error ? ', error=' + bugDone.error : ''}`);

// 3. 回归清单
const regTask = await call('/tasks', {
  method: 'POST',
  body: {
    type: 'regression_plan', title: '支付回调优化回归范围', nodeId: leaf.id,
    input: '本次改动支付回调逻辑，涉及支付中心/订单同步/积分发放模块，版本 v2.9.0。历史易回归点：重复回调导致重复加积分、订单状态不同步。',
  },
});
const regDone = await waitTask(regTask.id);
const regOut = JSON.parse(regDone.output || '{}');
const imported = regDone.status === '待审核' && regOut.items?.length
  ? await call('/regressions/from-task', { method: 'POST', body: { taskId: regDone.id, version: 'v2.9.0' } })
  : null;
check('生成回归清单并导入', !!imported && imported.items.length > 0, `status=${regDone.status}, 回归项 ${imported?.items?.length ?? 0} 条${regDone.error ? ', error=' + regDone.error : ''}`);

// 4. 测试报告
let report = null;
try {
  report = await call('/reports', {
    method: 'POST',
    body: {
      title: 'v2.9.0 上线前回归测试报告', version: 'v2.9.0', conclusion: '待定',
      sources: [
        ...cases.slice(0, 3).map((c) => ({ type: 'case', id: c.id })),
        { type: 'task', id: bugDone.id },
        ...(imported ? [{ type: 'regression', id: imported.id }] : []),
      ],
    },
  });
} catch (e) { console.log('   生成报告失败：', e.message); }
check('测试报告（AI 汇总）', !!report && (report.content || '').length > 200 && /上线结论/.test(report.content || ''),
  report ? `status=${report.id ? 'ok' : '?'}, 长度 ${report.content.length}` : '未生成');
if (report) console.log('   报告节选：\n' + report.content.split('\n').slice(0, 12).map((l) => '     ' + l).join('\n'));

// 5. 首页看板
const home = await call('/home');
check('首页看板统计', typeof home.stats.highRisk === 'number' && home.assets.cases >= cases.length,
  `assets=${JSON.stringify(home.assets)} stats=${JSON.stringify(home.stats)}`);

const failed = results.filter((r) => !r.ok);
console.log(`\n结果：${results.length - failed.length}/${results.length} 通过`);
process.exit(failed.length ? 1 : 0);
