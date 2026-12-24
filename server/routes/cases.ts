import { Router } from 'express';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { Db } from '../prisma';
import {
  ApiError, CASE_STATUSES, CASE_TYPES, nodePath, normalizePriority, subtreeIds, today,
} from '../helpers';

const caseSchema = z.object({
  title: z.string().trim().min(2, '用例标题至少 2 个字').max(120, '用例标题不超过 120 个字'),
  nodeId: z.number().int().nullable().optional(),
  priority: z.string().optional(),
  type: z.string().optional(),
  precondition: z.string().optional(),
  steps: z.string().optional(),
  expected: z.string().optional(),
  version: z.string().optional(),
});

interface CaseFilters { search?: string; nodeId?: number; priority?: string; status?: string }

async function resolveWhere(db: Db, f: CaseFilters) {
  const where: any = {};
  if (f.search) {
    where.OR = [
      { title: { contains: f.search } },
      { code: { contains: f.search } },
      { expected: { contains: f.search } },
    ];
  }
  if (f.nodeId) where.nodeId = { in: await subtreeIds(db, f.nodeId) };
  if (f.priority) where.priority = f.priority;
  if (f.status) where.status = f.status;
  return where;
}

function parseFilters(q: any): CaseFilters {
  return {
    search: typeof q.search === 'string' && q.search.trim() ? q.search.trim() : undefined,
    nodeId: q.nodeId ? Number(q.nodeId) : undefined,
    priority: typeof q.priority === 'string' && q.priority ? q.priority : undefined,
    status: typeof q.status === 'string' && q.status ? q.status : undefined,
  };
}

async function listCases(db: Db, f: CaseFilters) {
  const rows = await db.case.findMany({ where: await resolveWhere(db, f), orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] });
  return Promise.all(rows.map(async (c) => ({ ...c, nodePath: await nodePath(db, c.nodeId) })));
}

export function casesRouter(db: Db) {
  const r = Router();

  r.get('/', async (req, res) => {
    const filters = parseFilters(req.query);
    const items = await listCases(db, filters);
    const [byPriority, byStatus] = await Promise.all([
      db.case.groupBy({ by: ['priority'], _count: { _all: true } }),
      db.case.groupBy({ by: ['status'], _count: { _all: true } }),
    ]);
    res.json({
      items,
      stats: {
        total: items.length,
        priority: Object.fromEntries(byPriority.map((x) => [x.priority, x._count._all])),
        status: Object.fromEntries(byStatus.map((x) => [x.status, x._count._all])),
      },
    });
  });

  r.get('/export', async (req, res) => {
    const items = await listCases(db, parseFilters(req.query));
    const wb = new ExcelJS.Workbook();
    const ws = wb.addWorksheet('测试用例');
    ws.columns = [
      { header: '编号', key: 'code', width: 12 },
      { header: '标题', key: 'title', width: 40 },
      { header: '模块', key: 'nodePath', width: 30 },
      { header: '优先级', key: 'priority', width: 8 },
      { header: '类型', key: 'type', width: 8 },
      { header: '状态', key: 'status', width: 8 },
      { header: '前置条件', key: 'precondition', width: 30 },
      { header: '步骤', key: 'steps', width: 50 },
      { header: '预期结果', key: 'expected', width: 40 },
      { header: '版本', key: 'version', width: 8 },
      { header: '更新时间', key: 'updatedAt', width: 20 },
    ];
    for (const c of items) {
      ws.addRow({ ...c, updatedAt: new Date(c.updatedAt).toLocaleString('zh-CN') });
    }
    ws.getRow(1).font = { bold: true };
    const buf = await wb.xlsx.writeBuffer();
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="cases.xlsx"; filename*=UTF-8''${encodeURIComponent(`测试用例-${today()}.xlsx`)}`);
    res.send(Buffer.from(buf));
  });

  r.post('/', async (req, res) => {
    const body = caseSchema.parse(req.body);
    const created = await db.case.create({
      data: {
        title: body.title,
        nodeId: body.nodeId ?? null,
        priority: normalizePriority(body.priority),
        type: CASE_TYPES.includes(body.type as any) ? body.type! : '功能',
        status: '未执行',
        precondition: body.precondition || '',
        steps: body.steps || '',
        expected: body.expected || '',
        version: body.version || 'v1',
      },
    });
    const updated = await db.case.update({ where: { id: created.id }, data: { code: `TC-${String(created.id).padStart(4, '0')}` } });
    res.status(201).json({ ...updated, nodePath: await nodePath(db, updated.nodeId) });
  });

  r.put('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.case.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, '用例不存在');
    const body = caseSchema.partial().extend({ status: z.enum(CASE_STATUSES).optional() }).parse(req.body);
    const data: any = { ...body };
    if (body.priority !== undefined) data.priority = normalizePriority(body.priority);
    if (body.nodeId !== undefined) data.nodeId = body.nodeId ?? null;
    const updated = await db.case.update({ where: { id }, data });
    res.json({ ...updated, nodePath: await nodePath(db, updated.nodeId) });
  });

  r.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.case.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, '用例不存在');
    // 保留执行历史：解除与用例的关联，同时把标题/编号快照写回执行记录
    await db.caseRun.updateMany({
      where: { caseId: id },
      data: { caseId: null, title: existing.title, code: existing.code, nodeId: existing.nodeId },
    });
    await db.regressionItem.updateMany({ where: { caseId: id }, data: { caseId: null } });
    await db.case.delete({ where: { id } });
    res.json({ ok: true });
  });

  // 记录一次执行结果
  r.post('/:id/runs', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.case.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, '用例不存在');
    const body = z.object({ status: z.enum(CASE_STATUSES), note: z.string().optional() }).parse(req.body);
    const [run, updated] = await db.$transaction([
      db.caseRun.create({ data: { caseId: id, status: body.status, note: body.note || '' } }),
      db.case.update({ where: { id }, data: { status: body.status } }),
    ]);
    res.status(201).json({ run, case: updated });
  });

  r.get('/:id/runs', async (req, res) => {
    const id = Number(req.params.id);
    const runs = await db.caseRun.findMany({ where: { caseId: id }, orderBy: { id: 'desc' }, take: 50 });
    res.json({ items: runs });
  });

  return r;
}

export function caseRunsRouter(db: Db) {
  const r = Router();
  r.get('/', async (req, res) => {
    const q = req.query as Record<string, string | undefined>;
    const limit = Math.min(Number(q.limit) || 100, 500);
    const where: any = {};
    if (q.source) where.source = q.source;
    if (q.importId) where.importId = Number(q.importId);
    if (q.status) where.status = q.status;
    if (q.search) {
      where.OR = [{ title: { contains: q.search } }, { code: { contains: q.search } }, { suite: { contains: q.search } }];
    }
    const runs = await db.caseRun.findMany({ where, orderBy: { id: 'desc' }, take: limit });
    const caseIds = [...new Set(runs.map((x) => x.caseId).filter((x): x is number => x != null))];
    const cases = caseIds.length ? await db.case.findMany({ where: { id: { in: caseIds } } }) : [];
    const map = new Map(cases.map((c) => [c.id, c]));
    const items = await Promise.all(runs.map(async (run) => {
      const c = run.caseId ? map.get(run.caseId) : null;
      const nodeId = run.nodeId ?? c?.nodeId ?? null;
      return {
        ...run,
        caseTitle: c?.title ?? run.title ?? '(用例已删除)',
        caseCode: c?.code ?? run.code ?? '',
        nodeId,
        nodePath: await nodePath(db, nodeId),
      };
    }));
    const [total, byStatus, bySource] = await Promise.all([
      db.caseRun.count(),
      db.caseRun.groupBy({ by: ['status'], _count: { _all: true } }),
      db.caseRun.groupBy({ by: ['source'], _count: { _all: true } }),
    ]);
    res.json({
      items,
      stats: {
        total,
        status: Object.fromEntries(byStatus.map((x) => [x.status, x._count._all])),
        source: Object.fromEntries(bySource.map((x) => [x.source, x._count._all])),
      },
    });
  });
  return r;
}
