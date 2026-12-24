import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import JSZip from 'jszip';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AiClient } from '../server/ai';

const TEST_DB = 'file:./test.db';

let request: any;
let app: any;
let db: any;
let token = '';
let login: any;
const aiCalls: { model: string; system: string }[] = [];

const fakeAi: AiClient = {
  async callLLM({ model, system }) {
    aiCalls.push({ model, system });
    if (system.includes('设计可执行的测试用例')) {
      return '```json\n' + JSON.stringify({
        cases: [
          { title: '验证优惠券叠加计算', priority: 'P1', type: '功能', precondition: '已登录', steps: ['进入订单页', '选择两张优惠券'], expected: '按规则叠加抵扣' },
          { title: '验证过期优惠券不可用', priority: 'P2', type: '异常', precondition: '', steps: ['选择过期券'], expected: '置灰不可选' },
          { title: '非法数据', steps: ['x'] }, // 没有 priority / expected，也应容错
        ],
      }) + '\n```';
    }
    if (system.includes('缺陷分析与根因定位')) {
      return JSON.stringify({ summary: '支付成功但订单未同步', impactModule: '订单同步', riskLevel: 'P0', evidence: ['订单状态仍为待支付'], possibleCauses: ['回调丢失'], troubleshooting: ['查回调日志'], regressionScope: ['订单同步'], suggestedFix: '增加重试' });
    }
    if (system.includes('通过日志排查问题')) {
      return JSON.stringify({ summary: '回调超时', timeline: ['10:00 发起支付', '10:01 回调超时'], errorSnippets: ['timeout'], possibleCauses: ['下游超时'], suggestions: ['查看下游'], riskLevel: 'P1' });
    }
    if (system.includes('制定回归测试范围')) {
      return JSON.stringify({ items: [{ title: '回归支付回调主流程', priority: 'P0', type: '核心用例', reason: '本次改动了回调' }] });
    }
    if (system.includes('测试负责人')) {
      return '# 回归测试报告\n\n## 一、概述\n共汇总来源若干。\n\n## 七、上线结论\n有条件上线。';
    }
    return '{}';
  },
  async listModels() {
    return ['claude-haiku-5-5', 'claude-opus-5-5', 'claude-sonnet-5-5'];
  },
};

const auth = () => ({ Authorization: `Bearer ${token}` });
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function waitTask(id: number, until: string[] = ['待审核', '失败', '待补充', '已完成']) {
  for (let i = 0; i < 100; i++) {
    const r = await request(app).get(`/api/tasks/${id}`).set(auth());
    if (until.includes(r.body.status)) return r.body;
    await sleep(20);
  }
  throw new Error(`等待任务 #${id} 状态超时`);
}

beforeAll(async () => {
  process.env.DATABASE_URL = TEST_DB;
  // 每次测试从空库开始：直接删除专用测试库文件后重新建表（不触碰 data/testpilot.db）
  for (const suffix of ['', '-journal', '-wal', '-shm']) {
    const file = `prisma/test.db${suffix}`;
    if (existsSync(file)) rmSync(file);
  }
  execSync('npx prisma db push --skip-generate', {
    cwd: process.cwd(),
    env: { ...process.env, DATABASE_URL: TEST_DB },
    stdio: 'ignore',
  });
  request = (await import('supertest')).default;
  db = (await import('../server/prisma')).prisma;
  const { ensureSeed } = await import('../server/seed');
  await ensureSeed(db);
  const { createApp } = await import('../server/app');
  app = createApp({ db, ai: fakeAi });
  const r = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
  token = r.body.token;
});

afterAll(async () => {
  await db?.$disconnect();
});

describe('鉴权', () => {
  it('健康检查无需登录', async () => {
    const r = await request(app).get('/api/health');
    expect(r.status).toBe(200);
    expect(r.body.ok).toBe(true);
  });

  it('未带 token 访问业务接口返回 401', async () => {
    const r = await request(app).get('/api/home');
    expect(r.status).toBe(401);
  });

  it('密码错误返回 401', async () => {
    const r = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'wrong' });
    expect(r.status).toBe(401);
  });

  it('登录成功返回 token 和用户信息', async () => {
    const r = await request(app).post('/api/auth/login').send({ username: 'admin', password: 'admin123' });
    expect(r.status).toBe(200);
    expect(r.body.token).toBeTruthy();
    expect(r.body.user.username).toBe('admin');
  });
});

describe('模块树', () => {
  it('返回种子模块树（项目 → 模块 → 子模块）', async () => {
    const r = await request(app).get('/api/nodes').set(auth());
    expect(r.status).toBe(200);
    expect(r.body.tree.length).toBe(1);
    const project = r.body.tree[0];
    expect(project.level).toBe(1);
    expect(project.children.length).toBe(4);
    expect(project.children[0].children.length).toBe(3);
    const leaf = project.children[0].children[0];
    expect(leaf.path).toBe('视造创作平台 / 积分与计费 / 预扣积分校验');
  });

  it('可以新增子模块，超过三级报错', async () => {
    const nodes = (await request(app).get('/api/nodes').set(auth())).body.tree;
    const project = nodes[0];
    const mod = project.children[0];
    const leaf = mod.children[0];
    const ok = await request(app).post('/api/nodes').set(auth()).send({ parentId: mod.id, name: '新增子模块' });
    expect(ok.status).toBe(201);
    expect(ok.body.level).toBe(3);
    const bad = await request(app).post('/api/nodes').set(auth()).send({ parentId: leaf.id, name: '四级模块' });
    expect(bad.status).toBe(400);
    const del = await request(app).delete(`/api/nodes/${ok.body.id}`).set(auth());
    expect(del.status).toBe(200);
    const delParent = await request(app).delete(`/api/nodes/${mod.id}`).set(auth());
    expect(delParent.status).toBe(400);
  });

  it('名称为空校验失败返回 400', async () => {
    const r = await request(app).post('/api/nodes').set(auth()).send({ name: '   ' });
    expect(r.status).toBe(400);
    expect(r.body.error).toBeTruthy();
  });

  it('不存在的模块返回 404', async () => {
    const r = await request(app).post('/api/nodes').set(auth()).send({ parentId: 99999, name: 'x' });
    expect(r.status).toBe(404);
  });
});

let leafId = 0;
let bugTaskId = 0;

describe('任务与分析', () => {
  it('创建前检查：信息不完整时给出缺失项', async () => {
    const r = await request(app).post('/api/tasks/check').set(auth()).send({ type: 'bug_analysis', input: '支付成功后订单状态没有同步' });
    expect(r.status).toBe(200);
    expect(r.body.score).toBeLessThan(60);
    expect(r.body.missing.map((m: any) => m.label)).toEqual(['复现步骤', '预期结果']);
  });

  it('信息完整时完整度为 100', async () => {
    const r = await request(app).post('/api/tasks/check').set(auth()).send({
      type: 'bug_analysis',
      input: '支付成功后订单状态没有同步，复现步骤：进入支付页点击支付完成，预期结果：订单状态变为已支付',
    });
    expect(r.body.score).toBe(100);
    expect(r.body.missing).toEqual([]);
  });

  it('未知任务类型返回 400', async () => {
    const r = await request(app).post('/api/tasks/check').set(auth()).send({ type: 'nope', input: 'x' });
    expect(r.status).toBe(400);
  });

  it('信息不完整时创建为「待补充」且不调用 AI', async () => {
    const before = aiCalls.length;
    const r = await request(app).post('/api/tasks').set(auth()).send({ type: 'bug_analysis', title: '支付成功后订单状态没有同步', input: '支付后没同步' });
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('待补充');
    expect(r.body.completeness).toBeLessThan(60);
    expect(aiCalls.length).toBe(before);
    bugTaskId = r.body.id;
  });

  it('信息不完整时不能直接运行，返回缺失项', async () => {
    const r = await request(app).post(`/api/tasks/${bugTaskId}/run`).set(auth());
    expect(r.status).toBe(400);
    expect(r.body.missing.length).toBeGreaterThan(0);
  });

  it('补充信息后运行：调用 AI 并解析 JSON，状态变为待审核', async () => {
    const nodes = (await request(app).get('/api/nodes').set(auth())).body.tree;
    leafId = nodes[0].children[0].children[0].id;
    const input = '支付成功后订单状态没有同步，复现步骤：进入支付页点击支付完成，预期结果：订单状态变为已支付';
    const up = await request(app).put(`/api/tasks/${bugTaskId}`).set(auth()).send({ input, nodeId: leafId, risk: 'P0' });
    expect(up.status).toBe(200);
    expect(up.body.completeness).toBe(100);
    const run = await request(app).post(`/api/tasks/${bugTaskId}/run`).set(auth());
    expect(run.status).toBe(200);
    const done = await waitTask(bugTaskId, ['待审核', '失败']);
    expect(done.status).toBe('待审核');
    const output = JSON.parse(done.output);
    expect(output.summary).toBe('支付成功但订单未同步');
    expect(output.riskLevel).toBe('P0');
    expect(done.nodePath).toBe('视造创作平台 / 积分与计费 / 预扣积分校验');
    expect(aiCalls.at(-1)!.model).toBe('claude-sonnet-5-5');
  });

  it('审核通过后状态为已完成；退回为已退回', async () => {
    const rej = await request(app).post(`/api/tasks/${bugTaskId}/review`).set(auth()).send({ approve: false });
    expect(rej.body.status).toBe('已退回');
    const ok = await request(app).post(`/api/tasks/${bugTaskId}/review`).set(auth()).send({ approve: true });
    expect(ok.body.status).toBe('已完成');
  });

  it('分析结果可入库为知识（待审核）', async () => {
    const r = await request(app).post(`/api/tasks/${bugTaskId}/to-knowledge`).set(auth()).send({});
    expect(r.status).toBe(201);
    expect(r.body.status).toBe('待审核');
    expect(r.body.category).toBe('历史 Bug 库');
    expect(r.body.code).toMatch(/^KB-\d{3}$/);
    expect(r.body.content).toContain('支付成功但订单未同步');
    expect(r.body.sourceTaskId).toBe(bugTaskId);
  });

  it('组合快捷任务：拆成多个子任务并共享上下文', async () => {
    const input = '2026-12-18 10:20 支付成功后订单状态没有同步，复现步骤：进入支付页点击支付，预期结果：订单状态变为已支付。日志上下文：10:20:01 创建支付单 order=1；10:20:02 发起回调 requestId=abc；10:20:05 回调超时 timeout；10:20:06 订单状态仍为待支付，预期应变为已支付。';
    const r = await request(app).post('/api/tasks/quick').set(auth()).send({ types: ['bug_analysis', 'log_analysis'], input, title: '支付回调组合排查', risk: 'P1' });
    expect(r.status).toBe(201);
    expect(r.body.task.type).toBe('composite');
    expect(r.body.children.length).toBe(2);
    expect(r.body.children.map((c: any) => c.parentId)).toEqual([r.body.task.id, r.body.task.id]);
    for (const c of r.body.children) {
      const done = await waitTask(c.id, ['待审核', '失败']);
      expect(done.status).toBe('待审核');
    }
    const parent = await request(app).get(`/api/tasks/${r.body.task.id}`).set(auth());
    expect(parent.body.status).toBe('待审核');
    const tree = await request(app).get('/api/tasks?tree=1').set(auth());
    const p = tree.body.items.find((x: any) => x.id === r.body.task.id);
    expect(p.children.length).toBe(2);
  });

  it('单类型快捷任务不创建父任务', async () => {
    const r = await request(app).post('/api/tasks/quick').set(auth()).send({ types: ['sql_analysis'], input: 'select * from orders where id=1 检查一致性和性能' });
    expect(r.status).toBe(201);
    expect(r.body.task.type).toBe('sql_analysis');
    expect(r.body.children).toEqual([]);
    await waitTask(r.body.task.id, ['待审核', '失败']);
  });

  it('不存在的任务返回 404', async () => {
    const r = await request(app).get('/api/tasks/999999').set(auth());
    expect(r.status).toBe(404);
  });
});

let caseId = 0;

describe('用例库', () => {
  it('生成测试用例任务会自动写入用例库', async () => {
    const r = await request(app).post('/api/tasks').set(auth()).send({
      type: 'case_gen',
      title: '优惠券叠加规则用例生成',
      nodeId: leafId,
      input: '优惠券功能：订单结算页可以选择多张优惠券，需要覆盖正常叠加、过期券、异常边界场景',
    });
    expect(r.status).toBe(201);
    const done = await waitTask(r.body.id, ['待审核', '失败']);
    expect(done.status).toBe('待审核');
    const list = await request(app).get('/api/cases').set(auth());
    expect(list.status).toBe(200);
    expect(list.body.items.length).toBe(3);
    const first = list.body.items.find((c: any) => c.title === '验证优惠券叠加计算');
    expect(first.code).toMatch(/^TC-\d{4}$/);
    expect(first.sourceTaskId).toBe(r.body.id);
    expect(first.nodePath).toBe('视造创作平台 / 积分与计费 / 预扣积分校验');
    expect(first.steps).toContain('1.');
    // 模型返回缺少 priority / type 时使用默认值兜底
    const fallback = list.body.items.find((c: any) => c.title === '非法数据');
    expect(fallback.priority).toBe('P1');
    expect(fallback.type).toBe('功能');
  });

  it('可手动新增、编辑、按优先级/关键词筛选用例', async () => {
    const created = await request(app).post('/api/cases').set(auth()).send({
      title: '支付回调幂等校验', nodeId: leafId, priority: 'P0', type: '接口', steps: '1. 发起回调\n2. 重复发起', expected: '只加一次积分',
    });
    expect(created.status).toBe(201);
    expect(created.body.code).toMatch(/^TC-\d{4}$/);
    caseId = created.body.id;
    const list = await request(app).get('/api/cases?priority=P0&search=幂等').set(auth());
    expect(list.body.items.length).toBe(1);
    expect(list.body.items[0].title).toBe('支付回调幂等校验');
    const up = await request(app).put(`/api/cases/${caseId}`).set(auth()).send({ expected: '只加一次积分（重复回调不重复扣）' });
    expect(up.body.expected).toContain('重复回调不重复扣');
    const bad = await request(app).post('/api/cases').set(auth()).send({ title: 'x' });
    expect(bad.status).toBe(400);
  });

  it('记录执行结果会同步用例状态并写入执行记录', async () => {
    const r = await request(app).post(`/api/cases/${caseId}/runs`).set(auth()).send({ status: '通过', note: '手工验证' });
    expect(r.status).toBe(201);
    expect(r.body.case.status).toBe('通过');
    const runs = await request(app).get('/api/case-runs').set(auth());
    expect(runs.body.items[0].caseCode).toMatch(/^TC-/);
    expect(runs.body.items[0].status).toBe('通过');
    const bad = await request(app).post(`/api/cases/${caseId}/runs`).set(auth()).send({ status: '瞎写' });
    expect(bad.status).toBe(400);
  });

  it('导出 XLSX 返回 Excel 文件', async () => {
    const r = await request(app).get('/api/cases/export?priority=P0').set(auth()).buffer().parse((res: any, cb: any) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toContain('spreadsheetml');
    expect(r.body[0]).toBe(0x50); // 'P'（xlsx 是 zip 包 PK 开头）
    expect(r.body[1]).toBe(0x4b);
  });
});

let knowledgeId = 0;

describe('知识库', () => {
  it('新增知识默认待审核，发布后可筛选', async () => {
    const created = await request(app).post('/api/knowledge').set(auth()).send({ title: '支付回调重复消费导致重复扣款', category: '历史 Bug 库', nodeId: leafId, risk: 'P0', content: '回调未做幂等' });
    expect(created.status).toBe(201);
    expect(created.body.code).toMatch(/^KB-\d{3}$/);
    knowledgeId = created.body.id;
    const pub = await request(app).put(`/api/knowledge/${knowledgeId}`).set(auth()).send({ status: '已发布' });
    expect(pub.body.status).toBe('已发布');
    const list = await request(app).get('/api/knowledge?category=历史 Bug 库&status=已发布').set(auth());
    expect(list.body.items.some((k: any) => k.id === knowledgeId)).toBe(true);
    expect(list.body.stats.valid).toBeGreaterThanOrEqual(1);
  });

  it('修改已发布知识内容会递增版本号', async () => {
    const r = await request(app).put(`/api/knowledge/${knowledgeId}`).set(auth()).send({ content: '回调需要基于业务单号做幂等' });
    expect(r.body.version).toBe(2);
  });

  it('非法分类返回 400', async () => {
    const r = await request(app).post('/api/knowledge').set(auth()).send({ title: '测试知识', category: '乱写分类' });
    expect(r.status).toBe(400);
  });
});

describe('回归测试', () => {
  let regId = 0;

  it('从高风险用例 + 已发布历史 Bug 生成回归清单', async () => {
    const r = await request(app).post('/api/regressions/generate').set(auth()).send({ version: 'v2.9.0' });
    expect(r.status).toBe(201);
    regId = r.body.id;
    expect(r.body.stats.total).toBeGreaterThanOrEqual(2);
    expect(r.body.items.some((i: any) => i.caseId === caseId)).toBe(true);
    expect(r.body.items.some((i: any) => i.knowledgeId === knowledgeId)).toBe(true);
    expect(r.body.stats.untested).toBe(r.body.stats.total);
  });

  it('更新回归项状态会联动用例状态并累计进度', async () => {
    const detail = (await request(app).get(`/api/regressions/${regId}`).set(auth())).body;
    const caseItem = detail.items.find((i: any) => i.caseId === caseId);
    const r = await request(app).put(`/api/regressions/items/${caseItem.id}`).set(auth()).send({ status: '失败' });
    expect(r.status).toBe(200);
    const c = await request(app).get('/api/cases?search=幂等').set(auth());
    expect(c.body.items[0].status).toBe('失败');
    const after = (await request(app).get(`/api/regressions/${regId}`).set(auth())).body;
    expect(after.stats.failed).toBe(1);
    expect(after.stats.done).toBe(1);
    expect(after.stats.progress).toBeGreaterThan(0);
  });

  it('回归清单可导出 XLSX，也可从 AI 回归任务导入', async () => {
    const exp = await request(app).get(`/api/regressions/${regId}/export`).set(auth()).buffer().parse((res: any, cb: any) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(exp.status).toBe(200);
    expect(exp.headers['content-type']).toContain('spreadsheetml');

    const task = await request(app).post('/api/tasks').set(auth()).send({ type: 'regression_plan', title: 'v2.9.0 回归范围', input: '本次改动支付回调，涉及支付中心模块，版本 v2.9.0' });
    const done = await waitTask(task.body.id, ['待审核', '失败']);
    expect(done.status).toBe('待审核');
    const fromTask = await request(app).post('/api/regressions/from-task').set(auth()).send({ taskId: done.id });
    expect(fromTask.status).toBe(201);
    expect(fromTask.body.items[0].title).toBe('回归支付回调主流程');
    expect(fromTask.body.items[0].priority).toBe('P0');
  });

  it('没有来源时生成回归清单返回 400', async () => {
    // 过滤到一个没有任何用例/知识的模块
    const nodes = (await request(app).get('/api/nodes').set(auth())).body.tree;
    const empty = nodes[0].children[3].children[0].id;
    const r = await request(app).post('/api/regressions/generate').set(auth()).send({ nodeId: empty });
    expect(r.status).toBe(400);
  });
});

describe('测试报告', () => {
  let reportId = 0;

  it('未选择来源时返回 400', async () => {
    const r = await request(app).post('/api/reports').set(auth()).send({ title: 'V2.9.0 测试报告', version: 'v2.9.0', sources: [] });
    expect(r.status).toBe(400);
  });

  it('选择来源后由 AI 汇总生成报告', async () => {
    const r = await request(app).post('/api/reports').set(auth()).send({
      title: 'V2.9.0 上线前回归测试报告',
      version: 'v2.9.0',
      conclusion: '有条件上线',
      sources: [{ type: 'case', id: caseId }, { type: 'task', id: bugTaskId }, { type: 'knowledge', id: knowledgeId }],
    });
    expect(r.status).toBe(201);
    reportId = r.body.id;
    expect(r.body.content).toContain('回归测试报告');
    expect(r.body.sources.length).toBe(3);
    expect(aiCalls.at(-1)!.system).toContain('测试负责人');
    const list = await request(app).get('/api/reports').set(auth());
    expect(list.body.items[0].sourceCount).toBe(3);
    const detail = await request(app).get(`/api/reports/${reportId}`).set(auth());
    expect(detail.body.sources.length).toBe(3);
    const del = await request(app).delete(`/api/reports/${reportId}`).set(auth());
    expect(del.status).toBe(200);
  });
});

describe('配置中心与首页看板', () => {
  it('读取/修改大模型配置，并可拉取模型列表', async () => {
    const cfg = await request(app).get('/api/config').set(auth());
    expect(cfg.status).toBe(200);
    expect(cfg.body.aiBaseUrl).toContain('http');
    expect(cfg.body.aiModels.report).toBeTruthy();
    const upd = await request(app).put('/api/config').set(auth()).send({ aiModels: { ...cfg.body.aiModels, bug_analysis: 'claude-opus-5-5' } });
    expect(upd.body.aiModels.bug_analysis).toBe('claude-opus-5-5');
    const models = await request(app).get('/api/config/models').set(auth());
    expect(models.body.models).toContain('claude-opus-5-5');
    const bad = await request(app).put('/api/config').set(auth()).send({ aiBaseUrl: 'not-a-url' });
    expect(bad.status).toBe(400);
  });

  it('按任务类型选择模型', async () => {
    // 上一步把 bug_analysis 切到了 claude-opus-5-5
    const r = await request(app).post('/api/tasks').set(auth()).send({ type: 'bug_analysis', input: '支付成功后订单状态没有同步，复现步骤：进入支付页点击支付，预期结果：订单状态变为已支付' });
    await waitTask(r.body.id, ['待审核', '失败']);
    expect(aiCalls.at(-1)!.model).toBe('claude-opus-5-5');
  });

  it('首页看板返回统计与最近任务', async () => {
    const r = await request(app).get('/api/home').set(auth());
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.stats).sort()).toEqual(['blocked', 'cannotRelease', 'highRisk', 'inProgress', 'pendingFill', 'pendingReview']);
    expect(r.body.assets.cases).toBeGreaterThanOrEqual(3);
    expect(r.body.assets.knowledge).toBeGreaterThanOrEqual(2);
    expect(r.body.recentTasks.length).toBeGreaterThan(0);
    expect(r.body.recentTasks[0].output).toBeUndefined();
  });
});

// ---------------- 执行记录导入 / 报告导出 ----------------

const SAMPLE_CSV = '﻿板块,模型,规格,表格模型,期望(国内),前端显示,结果,备注,运行次数\n'
  + '"文生视频","Seedance 2.5 Flash","无输入 / 480p / 4秒","seedance-2-5-flash-480P","176","176","通过","44/秒×4","第1次"\n'
  + '"文生视频","Seedance 2.5 Flash","无输入 / 480p / 4秒","seedance-2-5-flash-480P","176","150","不一致","44/秒×4","第2次"\n'
  + '"文生图","Seedream 5.0 Pro","1:1 / 1K","doubao-seedream-5-0-pro","2","2","通过","重点模型",""\n';

async function makePwHtml(): Promise<string> {
  const zip = new JSZip();
  const report = {
    stats: { total: 4, expected: 1, unexpected: 1, flaky: 1, skipped: 1 },
    startTime: 1797575327306,
    duration: 146678,
    projectNames: ['pricing'],
    files: [{
      fileId: 'abc', fileName: 'pricing.spec.ts',
      tests: [
        { testId: 't1', title: '文生视频 - Vidu - 无输入', projectName: 'pricing', outcome: 'expected', duration: 1000, results: [] },
        { testId: 't2', title: '文生视频 - Vidu - 参考图片', projectName: 'pricing', outcome: 'unexpected', duration: 2000, results: [{ status: 'failed', error: { message: '\u001b[31mError: expect(received).toBe(expected)\u001b[0m 期望 60 实际 30' } }] },
        { testId: 't3', title: '文生视频 - 跳过用例', projectName: 'pricing', outcome: 'skipped', duration: 0, results: [] },
        { testId: 't4', title: '文生视频 - 重试通过', projectName: 'pricing', outcome: 'flaky', duration: 3000, results: [] },
      ],
    }],
  };
  zip.file('report.json', JSON.stringify(report));
  zip.file('abc.json', '{}');
  const b64 = await zip.generateAsync({ type: 'base64' });
  return `<!doctype html><html><body><img src="data:image/png;base64,iVBORw0KGgo="><script>window.playwrightReportBase64 = "data:application/zip;base64,${b64}"</script></body></html>`;
}

const binaryParser = (res: any, cb: any) => {
  const chunks: Buffer[] = [];
  res.on('data', (c: Buffer) => chunks.push(c));
  res.on('end', () => cb(null, Buffer.concat(chunks)));
};

describe('执行记录导入（CSV / Playwright）', () => {
  it('导入 CSV：识别表头、映射状态、自动关联同名用例并同步状态', async () => {
    const c = await request(app).post('/api/cases').set(auth()).send({
      title: '文生视频 · Seedance 2.5 Flash · 无输入 / 480p / 4秒 · 第1次', nodeId: leafId, priority: 'P1',
    });
    expect(c.status).toBe(201);

    const r = await request(app).post('/api/imports').set(auth()).send({
      source: 'csv', mode: 'content', fileName: 'Shizao预扣积分校验-2026-12-17-11-27-37.csv', content: SAMPLE_CSV, nodeId: leafId,
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ source: 'csv', kind: '预扣积分校验', total: 3, passed: 2, failed: 1, skipped: 0, linkedCases: 1 });
    expect(r.body.name).toBe('Shizao预扣积分校验-2026-12-17-11-27-37.csv');

    const runs = await request(app).get('/api/case-runs?source=CSV').set(auth());
    expect(runs.status).toBe(200);
    expect(runs.body.items.length).toBe(3);
    const run = runs.body.items.find((x: any) => x.title.includes('第1次'));
    expect(run.status).toBe('通过');
    expect(run.suite).toBe('Shizao预扣积分校验-2026-12-17-11-27-37');
    expect(run.caseId).toBe(c.body.id);
    expect(run.caseCode).toBe(c.body.code);
    expect(run.nodePath).toBe('视造创作平台 / 积分与计费 / 预扣积分校验');

    const fail = runs.body.items.find((x: any) => x.title.includes('第2次'));
    expect(fail.status).toBe('失败');
    expect(fail.detail).toContain('前端显示=150');
    expect(fail.note).toBe('44/秒×4');

    // 同名用例状态跟随导入结果（只有第1次同名，状态为通过）
    const cases = await request(app).get('/api/cases?search=Seedance 2.5 Flash').set(auth());
    expect(cases.body.items.find((x: any) => x.id === c.body.id).status).toBe('通过');

    // 导入批次列表 & 删除批次同时清掉该批执行记录
    const imps = await request(app).get('/api/imports').set(auth());
    expect(imps.body.items[0].id).toBe(r.body.id);
    expect(imps.body.items[0].total).toBe(3);
    const del = await request(app).delete(`/api/imports/${r.body.id}`).set(auth());
    expect(del.status).toBe(200);
    const after = await request(app).get('/api/case-runs?source=CSV').set(auth());
    expect(after.body.items.length).toBe(0);
  });

  it('CSV 其他表头变体（实扣抽测 / 计费校验）也能识别', async () => {
    const csv2 = '模型,计费项,规格,期望(海外),接口配置,结果,备注\n"GPT-6.2 Sol","输入","基础档 · 输入（积分/百万 token）","80","80","通过","单价 $4.00/百万 token"\n';
    const r = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'content', fileName: 'VSpace对话模型计费校验-2026-11-30.csv', content: csv2 });
    expect(r.status).toBe(201);
    expect(r.body.kind).toBe('对话模型计费校验');
    expect(r.body.passed).toBe(1);
    const runs = await request(app).get('/api/case-runs?search=GPT-6.2 Sol').set(auth());
    expect(runs.body.items[0].title).toContain('GPT-6.2 Sol · 输入 · 基础档');
    expect(runs.body.items[0].detail).toContain('接口配置=80');

    const csv3 = '板块,模型,规格,表格模型,期望(海外),前端预扣,实际扣除,余额变化,结果,备注\n"文生视频","Seedance 2.5 Flash","480p / 4秒","seedance","176","176","176","176","通过","实扣正常"\n';
    const r2 = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'content', fileName: 'VSpace实扣积分抽测-2026-12-17.csv', content: csv3 });
    expect(r2.body.kind).toBe('实扣积分抽测');
    expect(r2.body.passed).toBe(1);
  });

  it('CSV 缺少「结果」列或文件为空返回 400', async () => {
    const bad = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'content', fileName: 'x.csv', content: 'a,b,c\n1,2,3\n' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('结果');
    const empty = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'content', fileName: 'x.csv', content: '' });
    expect(empty.status).toBe(400);
    const noName = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'content', fileName: 'x.csv', content: '结果\n' });
    expect(noName.status).toBe(400);
  });

  it('导入 Playwright HTML 报告：解压内嵌 zip、映射 expected/unexpected/flaky/skipped', async () => {
    const html = await makePwHtml();
    const r = await request(app).post('/api/imports').set(auth()).send({
      source: 'playwright', mode: 'content', fileName: 'index.html', content: html, nodeId: leafId,
    });
    expect(r.status).toBe(201);
    expect(r.body).toMatchObject({ source: 'playwright', kind: 'Playwright', total: 4, passed: 2, failed: 1, skipped: 1 });

    const runs = await request(app).get('/api/case-runs?source=Playwright').set(auth());
    expect(runs.body.items.length).toBe(4);
    const fail = runs.body.items.find((x: any) => x.title === '文生视频 - Vidu - 参考图片');
    expect(fail.status).toBe('失败');
    expect(fail.suite).toBe('pricing.spec.ts · pricing');
    expect(fail.detail).toContain('期望 60 实际 30');
    expect(fail.detail).not.toContain('\u001b');
    expect(fail.duration).toBe(2000);
    expect(fail.nodePath).toBe('视造创作平台 / 积分与计费 / 预扣积分校验');
    expect(fail.caseId).toBeNull();

    const flaky = runs.body.items.find((x: any) => x.title === '文生视频 - 重试通过');
    expect(flaky.status).toBe('通过');
    expect(flaky.detail).toContain('重试后通过');
    expect(runs.body.items.find((x: any) => x.title === '文生视频 - 跳过用例').status).toBe('跳过');
  });

  it('Playwright 报告支持 projectName 过滤，过滤后为空返回 400', async () => {
    const html = await makePwHtml();
    const r = await request(app).post('/api/imports').set(auth()).send({ source: 'playwright', mode: 'content', fileName: 'index.html', content: html, projectName: 'nope' });
    expect(r.status).toBe(400);
  });

  it('Playwright 损坏的 HTML 或非报告 JSON 返回 400', async () => {
    const bad = await request(app).post('/api/imports').set(auth()).send({ source: 'playwright', mode: 'content', fileName: 'index.html', content: '<html><body>hello</body></html>' });
    expect(bad.status).toBe(400);
    expect(bad.body.error).toContain('Playwright');
    const badJson = await request(app).post('/api/imports').set(auth()).send({ source: 'playwright', mode: 'content', fileName: 'report.json', content: '{"a":1}' });
    expect(badJson.status).toBe(400);
  });

  it('从本机路径导入：Playwright 报告目录 / CSV 文件；路径不存在或类型不符返回 400', async () => {
    const dir = mkdtempSync(path.join(tmpdir(), 'tp-import-'));
    writeFileSync(path.join(dir, 'index.html'), await makePwHtml(), 'utf8');
    writeFileSync(path.join(dir, 'sample.csv'), SAMPLE_CSV, 'utf8');
    try {
      const r1 = await request(app).post('/api/imports').set(auth()).send({ source: 'playwright', mode: 'path', path: dir });
      expect(r1.status).toBe(201);
      expect(r1.body.total).toBe(4);

      const r2 = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'path', path: path.join(dir, 'sample.csv') });
      expect(r2.status).toBe(201);
      expect(r2.body.total).toBe(3);

      const r3 = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'path', path: path.join(dir, 'nope.csv') });
      expect(r3.status).toBe(400);
      const r4 = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'path', path: dir });
      expect(r4.status).toBe(400);
      const r5 = await request(app).post('/api/imports').set(auth()).send({ source: 'playwright', mode: 'path', path: path.join(dir, 'sample.csv') });
      expect(r5.status).toBe(400);
      const r6 = await request(app).post('/api/imports').set(auth()).send({ source: 'csv', mode: 'path', path: '' });
      expect(r6.status).toBe(400);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('删除用例后执行记录仍保留（快照标题/编号）', async () => {
    const c = await request(app).post('/api/cases').set(auth()).send({ title: '待删除用例', nodeId: leafId, priority: 'P2' });
    await request(app).post(`/api/cases/${c.body.id}/runs`).set(auth()).send({ status: '通过', note: '手工' });
    const del = await request(app).delete(`/api/cases/${c.body.id}`).set(auth());
    expect(del.status).toBe(200);
    const runs = await request(app).get('/api/case-runs?search=待删除用例').set(auth());
    expect(runs.body.items.length).toBe(1);
    expect(runs.body.items[0].caseId).toBeNull();
    expect(runs.body.items[0].caseTitle).toBe('待删除用例');
    expect(runs.body.items[0].caseCode).toBe(c.body.code);
  });
});

describe('测试报告导出', () => {
  it('导出 Markdown 与 Word（docx），不支持的格式返回 400', async () => {
    const created = await request(app).post('/api/reports').set(auth()).send({
      title: 'V2.9.1 导出测试报告', version: 'v2.9.1', conclusion: '有条件上线',
      sources: [{ type: 'case', id: caseId }],
    });
    expect(created.status).toBe(201);
    const id = created.body.id;

    const md = await request(app).get(`/api/reports/${id}/export?format=md`).set(auth()).buffer().parse(binaryParser);
    expect(md.status).toBe(200);
    expect(md.headers['content-type']).toContain('text/markdown');
    expect(md.headers['content-disposition']).toContain(encodeURIComponent('V2.9.1 导出测试报告.md'));
    const mdText = md.body.toString('utf8');
    expect(mdText).toContain('发布版本：v2.9.1');
    expect(mdText).toContain('上线结论：有条件上线');
    expect(mdText).toContain('回归测试报告');

    const docx = await request(app).get(`/api/reports/${id}/export?format=docx`).set(auth()).buffer().parse(binaryParser);
    expect(docx.status).toBe(200);
    expect(docx.headers['content-type']).toContain('wordprocessingml');
    expect(docx.headers['content-disposition']).toContain(encodeURIComponent('V2.9.1 导出测试报告.docx'));
    expect(docx.body.subarray(0, 2).toString()).toBe('PK');
    const zip = await JSZip.loadAsync(docx.body);
    const xml = await zip.file('word/document.xml')!.async('string');
    expect(xml).toContain('V2.9.1 导出测试报告');
    expect(xml).toContain('有条件上线');
    expect(xml).toContain('回归测试报告');

    const bad = await request(app).get(`/api/reports/${id}/export?format=pdf`).set(auth());
    expect(bad.status).toBe(400);
    const missing = await request(app).get('/api/reports/999999/export?format=md').set(auth());
    expect(missing.status).toBe(404);
  });
});
