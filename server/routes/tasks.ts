import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../prisma';
import type { AiClient } from '../ai';
import { TASK_TYPES, checkCompleteness } from '../prompts';
import { ApiError, KNOWLEDGE_CATEGORIES, nodePath, normalizePriority, outputToText, pad } from '../helpers';
import { COMPOSITE, createTaskRecord, deriveParentStatus, refreshParentStatus, startTaskRun } from '../services/taskRunner';

const RUNNABLE_TYPES = Object.keys(TASK_TYPES).filter((t) => t !== 'report');

const defaultCategoryByType: Record<string, string> = {
  bug_analysis: '历史 Bug 库',
  log_analysis: '日志规律库',
  sql_analysis: 'SQL 经验库',
  regression_plan: '回归规则库',
  case_gen: '业务规则库',
};

function snippet(input?: string) {
  return (input || '').replace(/\s+/g, ' ').trim().slice(0, 18);
}

export function tasksRouter(db: Db, ai: AiClient) {
  const r = Router();

  const decorate = async (t: any) => ({
    ...t,
    nodePath: await nodePath(db, t.nodeId),
    typeLabel: t.type === COMPOSITE ? '组合任务' : TASK_TYPES[t.type]?.label || t.type,
  });

  r.post('/check', async (req, res) => {
    const body = z.object({
      type: z.string(),
      input: z.string().optional(),
      title: z.string().optional(),
      sourcesCount: z.number().optional(),
    }).parse(req.body);
    if (!TASK_TYPES[body.type]) throw new ApiError(400, `未知任务类型：${body.type}`);
    res.json(checkCompleteness(body.type, body.input || '', { title: body.title, sourcesCount: body.sourcesCount }));
  });

  // 列表：默认只返回非组合任务；tree=1 返回「父任务 + 子任务」结构
  r.get('/', async (req, res) => {
    const { tree, type, status, parentId } = req.query as Record<string, string | undefined>;
    if (tree === '1') {
      const parents = await db.task.findMany({ where: { parentId: null }, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] });
      const children = await db.task.findMany({ where: { parentId: { not: null } }, orderBy: { id: 'asc' } });
      const byParent = new Map<number, typeof children>();
      for (const c of children) {
        if (!byParent.has(c.parentId!)) byParent.set(c.parentId!, []);
        byParent.get(c.parentId!)!.push(c);
      }
      const items = await Promise.all(parents.map(async (p) => {
        const kids = byParent.get(p.id) || [];
        const decorated = await decorate(kids.length > 0 ? { ...p, status: deriveParentStatus(kids.map((c) => c.status)) } : p);
        return { ...decorated, children: await Promise.all(kids.map(decorate)) };
      }));
      res.json({ items });
      return;
    }
    const where: any = { type: { not: COMPOSITE } };
    if (type) where.type = type;
    if (status) where.status = status;
    if (parentId === 'null') where.parentId = null;
    const rows = await db.task.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }], take: 200 });
    res.json({ items: await Promise.all(rows.map(decorate)) });
  });

  r.get('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const task = await db.task.findUnique({ where: { id } });
    if (!task) throw new ApiError(404, '任务不存在');
    const children = await db.task.findMany({ where: { parentId: id }, orderBy: { id: 'asc' } });
    const parent = task.parentId ? await db.task.findUnique({ where: { id: task.parentId } }) : null;
    const liveTask = task.type === COMPOSITE && children.length > 0
      ? { ...task, status: deriveParentStatus(children.map((c) => c.status)) }
      : task;
    res.json({
      ...(await decorate(liveTask)),
      children: await Promise.all(children.map(decorate)),
      parent: parent ? await decorate(parent) : null,
    });
  });

  r.post('/', async (req, res) => {
    const body = z.object({
      type: z.string(),
      title: z.string().optional(),
      nodeId: z.number().int().nullable().optional(),
      risk: z.string().optional(),
      input: z.string().optional(),
    }).parse(req.body);
    if (!RUNNABLE_TYPES.includes(body.type)) throw new ApiError(400, body.type === 'report' ? '请到「测试报告」页生成报告' : `未知任务类型：${body.type}`);
    const def = TASK_TYPES[body.type];
    const title = body.title?.trim() || `${def.label} · ${snippet(body.input) || new Date().toLocaleDateString()}`;
    const task = await createTaskRecord(db, ai, {
      type: body.type, title, nodeId: body.nodeId ?? null, risk: body.risk, input: body.input || '',
    });
    res.status(201).json(await decorate(task));
  });

  // 快捷任务：勾选一个或多个任务类型，共享上下文，拆为独立子任务
  r.post('/quick', async (req, res) => {
    const body = z.object({
      types: z.array(z.string()).min(1, '至少勾选一种任务类型'),
      nodeId: z.number().int().nullable().optional(),
      title: z.string().optional(),
      risk: z.string().optional(),
      input: z.string().optional(),
    }).parse(req.body);
    const types = [...new Set(body.types)];
    for (const t of types) {
      if (!RUNNABLE_TYPES.includes(t)) throw new ApiError(400, `任务类型不可用：${t}`);
    }
    const input = body.input || '';
    const baseTitle = body.title?.trim();

    if (types.length === 1) {
      const def = TASK_TYPES[types[0]];
      const task = await createTaskRecord(db, ai, {
        type: types[0],
        title: baseTitle || `${def.label} · ${snippet(input) || new Date().toLocaleDateString()}`,
        nodeId: body.nodeId ?? null, risk: body.risk, input,
      });
      res.status(201).json({ task: await decorate(task), children: [] });
      return;
    }

    const parentTitle = baseTitle || `组合任务 · ${types.map((t) => TASK_TYPES[t].label).join(' / ')}`;
    const parent = await db.task.create({
      data: { type: COMPOSITE, title: parentTitle, nodeId: body.nodeId ?? null, risk: normalizePriority(body.risk), status: '执行中', input, completeness: 0 },
    });
    const children = [];
    for (const t of types) {
      const def = TASK_TYPES[t];
      const check = checkCompleteness(t, input, { title: parentTitle });
      children.push(await createTaskRecord(db, ai, {
        type: t,
        title: baseTitle || `${def.label} · ${snippet(input) || parentTitle}`,
        nodeId: body.nodeId ?? null, risk: body.risk, input, parentId: parent.id,
      }));
      void check;
    }
    await refreshParentStatus(db, parent.id);
    const fresh = await db.task.findUnique({ where: { id: parent.id } });
    const freshChildren = await db.task.findMany({ where: { parentId: parent.id }, orderBy: { id: 'asc' } });
    res.status(201).json({
      task: await decorate(freshChildren.length > 0 ? { ...fresh!, status: deriveParentStatus(freshChildren.map((c) => c.status)) } : fresh!),
      children: await Promise.all(freshChildren.map(decorate)),
    });
  });

  r.put('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const task = await db.task.findUnique({ where: { id } });
    if (!task) throw new ApiError(404, '任务不存在');
    const body = z.object({
      title: z.string().trim().min(1).optional(),
      nodeId: z.number().int().nullable().optional(),
      risk: z.string().optional(),
      input: z.string().optional(),
    }).parse(req.body);
    const nextTitle = body.title ?? task.title;
    const nextInput = body.input ?? task.input ?? '';
    const check = checkCompleteness(task.type, nextInput, { title: nextTitle });
    const updated = await db.task.update({
      where: { id },
      data: {
        title: nextTitle,
        nodeId: body.nodeId !== undefined ? body.nodeId ?? null : task.nodeId,
        risk: body.risk ? normalizePriority(body.risk) : task.risk,
        input: nextInput,
        completeness: check.score,
      },
    });
    res.json({ ...(await decorate(updated)), check });
  });

  r.post('/:id/run', async (req, res) => {
    const id = Number(req.params.id);
    const task = await db.task.findUnique({ where: { id } });
    if (!task) throw new ApiError(404, '任务不存在');
    if (task.type === COMPOSITE) throw new ApiError(400, '组合任务请分别运行子任务');
    if (!RUNNABLE_TYPES.includes(task.type)) throw new ApiError(400, '该任务类型不支持直接运行');
    const check = checkCompleteness(task.type, task.input || '', { title: task.title });
    if (check.score < 60) throw new ApiError(400, '信息还不完整，请先补充上下文', { missing: check.missing });
    const updated = await db.task.update({
      where: { id },
      data: { status: '执行中', completeness: check.score, error: null },
    });
    startTaskRun(db, ai, id);
    res.json(await decorate(updated));
  });

  r.post('/:id/review', async (req, res) => {
    const id = Number(req.params.id);
    const task = await db.task.findUnique({ where: { id } });
    if (!task) throw new ApiError(404, '任务不存在');
    const body = z.object({ approve: z.boolean() }).parse(req.body);
    const updated = await db.task.update({
      where: { id },
      data: { status: body.approve ? '已完成' : '已退回' },
    });
    if (task.parentId) await refreshParentStatus(db, task.parentId);
    res.json(await decorate(updated));
  });

  // 把任务的分析结论入库为知识
  r.post('/:id/to-knowledge', async (req, res) => {
    const id = Number(req.params.id);
    const task = await db.task.findUnique({ where: { id } });
    if (!task) throw new ApiError(404, '任务不存在');
    if (!task.output) throw new ApiError(400, '任务还没有分析结果，不能入库');
    const body = z.object({ category: z.string().optional(), title: z.string().optional() }).parse(req.body || {});
    const category = body.category && KNOWLEDGE_CATEGORIES.includes(body.category as any)
      ? body.category
      : (defaultCategoryByType[task.type] || '业务规则库');
    const k = await db.knowledge.create({
      data: {
        title: body.title?.trim() || task.title,
        category,
        nodeId: task.nodeId,
        risk: task.risk,
        status: '待审核',
        content: outputToText(task.output),
        sourceTaskId: task.id,
      },
    });
    const updated = await db.knowledge.update({ where: { id: k.id }, data: { code: `KB-${pad(k.id, 3)}` } });
    res.status(201).json({ ...updated, nodePath: await nodePath(db, updated.nodeId) });
  });

  r.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const task = await db.task.findUnique({ where: { id } });
    if (!task) throw new ApiError(404, '任务不存在');
    await db.task.deleteMany({ where: { parentId: id } });
    await db.task.delete({ where: { id } });
    if (task.parentId) await refreshParentStatus(db, task.parentId);
    res.json({ ok: true });
  });

  return r;
}
