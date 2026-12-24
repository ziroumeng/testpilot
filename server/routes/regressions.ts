import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { Db } from '../prisma';
import { ApiError, CASE_STATUSES, nodePath, normalizePriority, subtreeIds, today } from '../helpers';

const ITEM_STATUSES = ['未执行', '通过', '失败', '阻塞'] as const;

function statsOf(items: { status: string }[]) {
  const total = items.length;
  const passed = items.filter((i) => i.status === '通过').length;
  const failed = items.filter((i) => i.status === '失败').length;
  const blocked = items.filter((i) => i.status === '阻塞').length;
  const untested = items.filter((i) => i.status === '未执行').length;
  const done = total - untested;
  return { total, done, passed, failed, blocked, untested, progress: total ? Math.round((done / total) * 100) : 0 };
}

async function regDetail(db: Db, id: number) {
  const reg = await db.regression.findUnique({ where: { id } });
  if (!reg) return null;
  const rows = await db.regressionItem.findMany({ where: { regressionId: id }, orderBy: [{ sort: 'asc' }, { id: 'asc' }] });
  const items = await Promise.all(rows.map(async (i) => ({ ...i, nodePath: await nodePath(db, i.nodeId) })));
  return { ...reg, items, stats: statsOf(items) };
}

async function insertItems(db: Db, regressionId: number, items: { caseId?: number | null; knowledgeId?: number | null; title: string; nodeId?: number | null; priority?: string; reason?: string }[]) {
  let sort = 0;
  for (const it of items) {
    await db.regressionItem.create({
      data: {
        regressionId,
        caseId: it.caseId ?? null,
        knowledgeId: it.knowledgeId ?? null,
        title: it.title,
        nodeId: it.nodeId ?? null,
        priority: normalizePriority(it.priority),
        reason: it.reason || '',
        status: '未执行',
        sort: sort++,
      },
    });
  }
}

export function regressionsRouter(db: Db) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const regs = await db.regression.findMany({ orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] });
    const allItems = await db.regressionItem.findMany();
    const items = await Promise.all(regs.map(async (reg) => {
      const list = allItems.filter((i) => i.regressionId === reg.id);
      return { ...reg, stats: statsOf(list), items: [] as any[] };
    }));
    res.json({ items });
  });

  // 从高风险用例 + 已发布的历史 Bug / 回归规则 生成回归清单
  r.post('/generate', async (req, res) => {
    const body = z.object({ title: z.string().optional(), version: z.string().optional(), nodeId: z.number().int().nullable().optional() }).parse(req.body || {});
    // 指定模块时，只取该模块及其子模块下的用例与知识
    const restrict = body.nodeId ? await subtreeIds(db, body.nodeId) : null;
    const caseWhere: any = { priority: { in: ['P0', 'P1'] } };
    if (restrict) caseWhere.nodeId = { in: restrict };
    const knowledgeWhere: any = { status: '已发布' };
    if (restrict) knowledgeWhere.nodeId = { in: restrict };
    const [cases, knowledge] = await Promise.all([
      db.case.findMany({ where: caseWhere, orderBy: [{ priority: 'asc' }, { id: 'desc' }], take: 25 }),
      db.knowledge.findMany({ where: knowledgeWhere, orderBy: [{ updatedAt: 'desc' }], take: 15 }),
    ]);
    const items: { caseId?: number | null; knowledgeId?: number | null; title: string; nodeId?: number | null; priority?: string; reason?: string }[] = [];
    const seen = new Set<string>();
    for (const c of cases) {
      if (seen.has(c.title)) continue;
      seen.add(c.title);
      items.push({ caseId: c.id, title: c.title, nodeId: c.nodeId, priority: c.priority, reason: `高风险用例 · 当前状态：${c.status}` });
    }
    for (const k of knowledge) {
      if (!/Bug|回归|规则/i.test(k.category)) continue;
      if (seen.has(k.title)) continue;
      seen.add(k.title);
      items.push({ knowledgeId: k.id, title: k.title, nodeId: k.nodeId, priority: k.risk, reason: k.category });
    }
    if (items.length === 0) throw new ApiError(400, '没有可生成的来源：请先在用例库添加 P0/P1 用例，或在知识库发布历史 Bug / 回归规则');
    const reg = await db.regression.create({
      data: { title: body.title?.trim() || `回归清单${body.version ? ` ${body.version}` : ''}`, version: body.version?.trim() || '', note: '' },
    });
    await insertItems(db, reg.id, items);
    res.status(201).json(await regDetail(db, reg.id));
  });

  // 从「生成回归清单」AI 任务的输出导入为回归清单
  r.post('/from-task', async (req, res) => {
    const body = z.object({ taskId: z.number().int(), version: z.string().optional(), title: z.string().optional() }).parse(req.body || {});
    const task = await db.task.findUnique({ where: { id: body.taskId } });
    if (!task || task.type !== 'regression_plan' || !task.output) throw new ApiError(400, '回归清单任务不存在或还没有输出');
    let parsed: any;
    try { parsed = JSON.parse(task.output); } catch { throw new ApiError(400, '任务输出不是有效的回归清单'); }
    const list: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.items) ? parsed.items : [];
    const items = list
      .filter((i) => i && typeof i.title === 'string' && i.title.trim())
      .map((i) => ({ title: i.title.trim(), nodeId: task.nodeId, priority: i.priority, reason: [i.type, i.reason].filter(Boolean).join(' · ') }));
    if (items.length === 0) throw new ApiError(400, '任务输出里没有可导入的回归项');
    const reg = await db.regression.create({
      data: { title: body.title?.trim() || task.title, version: body.version?.trim() || '', note: `来源于任务 #${task.id}` },
    });
    await insertItems(db, reg.id, items);
    res.status(201).json(await regDetail(db, reg.id));
  });

  r.put('/items/:id', async (req, res) => {
    const id = Number(req.params.id);
    const item = await db.regressionItem.findUnique({ where: { id } });
    if (!item) throw new ApiError(404, '回归项不存在');
    const { status } = z.object({ status: z.enum(ITEM_STATUSES) }).parse(req.body);
    const updated = await db.regressionItem.update({ where: { id }, data: { status } });
    if (item.caseId && status !== '未执行') {
      await db.$transaction([
        db.case.update({ where: { id: item.caseId }, data: { status } }),
        db.caseRun.create({ data: { caseId: item.caseId, status, note: '来自回归测试', regressionId: item.regressionId, source: '回归测试' } }),
      ]);
    }
    res.json(updated);
  });

  r.get('/:id/export', async (req, res) => {
    const id = Number(req.params.id);
    const detail = await regDetail(db, id);
    if (!detail) throw new ApiError(404, '回归清单不存在');
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('回归清单');
    ws.columns = [
      { header: '序号', key: 'idx', width: 6 },
      { header: '回归项', key: 'title', width: 44 },
      { header: '模块', key: 'nodePath', width: 28 },
      { header: '优先级', key: 'priority', width: 8 },
      { header: '来源/原因', key: 'reason', width: 36 },
      { header: '状态', key: 'status', width: 10 },
    ];
    detail.items.forEach((it: any, i: number) => ws.addRow({ idx: i + 1, ...it }));
    ws.getRow(1).font = { bold: true };
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="regression.xlsx"; filename*=UTF-8''${encodeURIComponent(`回归清单-${detail.title}-${today()}.xlsx`)}`);
    res.send(Buffer.from(buf));
  });

  r.get('/:id', async (req, res) => {
    const detail = await regDetail(db, Number(req.params.id));
    if (!detail) throw new ApiError(404, '回归清单不存在');
    res.json(detail);
  });

  r.put('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.regression.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, '回归清单不存在');
    const body = z.object({ title: z.string().trim().min(1).optional(), version: z.string().optional(), note: z.string().optional() }).parse(req.body);
    await db.regression.update({ where: { id }, data: body });
    res.json(await regDetail(db, id));
  });

  r.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.regression.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, '回归清单不存在');
    await db.regressionItem.deleteMany({ where: { regressionId: id } });
    await db.regression.delete({ where: { id } });
    res.json({ ok: true });
  });

  return r;
}

export { CASE_STATUSES };
