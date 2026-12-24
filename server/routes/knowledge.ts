import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../prisma';
import { ApiError, KNOWLEDGE_CATEGORIES, KNOWLEDGE_STATUSES, nodePath, normalizePriority, pad, subtreeIds } from '../helpers';

const knowledgeSchema = z.object({
  title: z.string().trim().min(2, '知识标题至少 2 个字').max(120),
  category: z.enum(KNOWLEDGE_CATEGORIES).optional(),
  nodeId: z.number().int().nullable().optional(),
  risk: z.string().optional(),
  content: z.string().optional(),
  status: z.enum(KNOWLEDGE_STATUSES).optional(),
});

async function listKnowledge(db: Db, f: { search?: string; category?: string; status?: string; nodeId?: number }) {
  const where: any = {};
  if (f.search) where.OR = [{ title: { contains: f.search } }, { content: { contains: f.search } }, { code: { contains: f.search } }];
  if (f.category) where.category = f.category;
  if (f.status) where.status = f.status;
  if (f.nodeId) where.nodeId = { in: await subtreeIds(db, f.nodeId) };
  const rows = await db.knowledge.findMany({ where, orderBy: [{ updatedAt: 'desc' }, { id: 'desc' }] });
  return Promise.all(rows.map(async (k) => ({ ...k, nodePath: await nodePath(db, k.nodeId) })));
}

function parseFilters(q: any) {
  return {
    search: typeof q.search === 'string' && q.search.trim() ? q.search.trim() : undefined,
    category: typeof q.category === 'string' && q.category ? q.category : undefined,
    status: typeof q.status === 'string' && q.status ? q.status : undefined,
    nodeId: q.nodeId ? Number(q.nodeId) : undefined,
  };
}

export function knowledgeRouter(db: Db) {
  const r = Router();

  r.get('/', async (req, res) => {
    const filters = parseFilters(req.query);
    const items = await listKnowledge(db, filters);
    const all = await db.knowledge.findMany();
    const categories = [...new Set([...KNOWLEDGE_CATEGORIES, ...all.map((k) => k.category)])];
    res.json({
      items,
      categories,
      stats: {
        total: all.length,
        valid: all.filter((k) => k.status === '已发布').length,
        pending: all.filter((k) => k.status === '待审核').length,
        coveredCategories: new Set(all.filter((k) => k.status !== '已撤销').map((k) => k.category)).size,
        categoryCount: categories.length,
      },
    });
  });

  r.post('/', async (req, res) => {
    const body = knowledgeSchema.parse(req.body);
    const created = await db.knowledge.create({
      data: {
        title: body.title,
        category: body.category || '历史 Bug 库',
        nodeId: body.nodeId ?? null,
        risk: normalizePriority(body.risk),
        content: body.content || '',
        status: body.status || '待审核',
      },
    });
    const updated = await db.knowledge.update({ where: { id: created.id }, data: { code: `KB-${pad(created.id, 3)}` } });
    res.status(201).json({ ...updated, nodePath: await nodePath(db, updated.nodeId) });
  });

  r.put('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.knowledge.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, '知识条目不存在');
    const body = knowledgeSchema.partial().parse(req.body);
    const data: any = { ...body };
    if (body.nodeId !== undefined) data.nodeId = body.nodeId ?? null;
    if (body.risk !== undefined) data.risk = normalizePriority(body.risk);
    const contentChanged =
      (body.title !== undefined && body.title !== existing.title) ||
      (body.content !== undefined && body.content !== existing.content);
    if (contentChanged) data.version = existing.version + 1;
    const updated = await db.knowledge.update({ where: { id }, data });
    res.json({ ...updated, nodePath: await nodePath(db, updated.nodeId) });
  });

  r.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const existing = await db.knowledge.findUnique({ where: { id } });
    if (!existing) throw new ApiError(404, '知识条目不存在');
    await db.regressionItem.updateMany({ where: { knowledgeId: id }, data: { knowledgeId: null } });
    await db.knowledge.delete({ where: { id } });
    res.json({ ok: true });
  });

  return r;
}
