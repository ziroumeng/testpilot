import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../prisma';
import { ApiError, nodePath, nodeTree } from '../helpers';

const nodeSchema = z.object({
  parentId: z.number().int().nullable().optional(),
  name: z.string().trim().min(1, '名称不能为空').max(30, '名称不超过 30 个字'),
});

export function nodesRouter(db: Db) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const [tree, flat] = await Promise.all([
      nodeTree(db),
      db.node.findMany({ orderBy: [{ level: 'asc' }, { sort: 'asc' }, { id: 'asc' }] }),
    ]);
    const withPath = await Promise.all(flat.map(async (n) => ({ ...n, path: await nodePath(db, n.id) })));
    res.json({ tree, flat: withPath });
  });

  r.post('/', async (req, res) => {
    const body = nodeSchema.parse(req.body);
    let level = 1;
    if (body.parentId) {
      const parent = await db.node.findUnique({ where: { id: body.parentId } });
      if (!parent) throw new ApiError(404, '上级模块不存在');
      if (parent.level >= 3) throw new ApiError(400, '最多支持三级模块（项目 → 模块 → 子模块）');
      level = parent.level + 1;
    }
    const node = await db.node.create({ data: { parentId: body.parentId ?? null, level, name: body.name } });
    res.status(201).json({ ...node, path: await nodePath(db, node.id) });
  });

  r.put('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const body = z.object({ name: z.string().trim().min(1).max(30).optional(), enabled: z.boolean().optional() }).parse(req.body);
    const node = await db.node.findUnique({ where: { id } });
    if (!node) throw new ApiError(404, '模块不存在');
    const updated = await db.node.update({ where: { id }, data: body });
    res.json({ ...updated, path: await nodePath(db, id) });
  });

  r.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const node = await db.node.findUnique({ where: { id } });
    if (!node) throw new ApiError(404, '模块不存在');
    const child = await db.node.findFirst({ where: { parentId: id } });
    if (child) throw new ApiError(400, '请先删除子模块');
    const [cases, tasks, knowledge, regItems] = await Promise.all([
      db.case.count({ where: { nodeId: id } }),
      db.task.count({ where: { nodeId: id } }),
      db.knowledge.count({ where: { nodeId: id } }),
      db.regressionItem.count({ where: { nodeId: id } }),
    ]);
    if (cases + tasks + knowledge + regItems > 0) {
      throw new ApiError(400, '该模块下已有用例/任务/知识/回归项，不能删除，可改为停用');
    }
    await db.node.delete({ where: { id } });
    res.json({ ok: true });
  });

  return r;
}
