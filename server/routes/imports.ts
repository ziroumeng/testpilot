import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../prisma';
import { ApiError } from '../helpers';
import {
  parseCsvImport, parsePlaywrightSource, readSourceText, saveImport,
} from '../services/imports';

const importSchema = z.object({
  source: z.enum(['playwright', 'csv']),
  mode: z.enum(['path', 'content']),
  path: z.string().optional(),
  content: z.string().optional(),
  fileName: z.string().optional(),
  nodeId: z.number().int().nullable().optional(),
  projectName: z.string().optional(),
});

export function importsRouter(db: Db) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const rows = await db.import.findMany({ orderBy: { id: 'desc' }, take: 50 });
    res.json({
      items: rows.map((x) => {
        let meta: unknown = {};
        try { meta = JSON.parse(x.meta || '{}'); } catch { /* ignore */ }
        return { ...x, meta };
      }),
    });
  });

  r.post('/', async (req, res) => {
    const body = importSchema.parse(req.body);
    const { text, name } = await readSourceText(body.source, {
      mode: body.mode, path: body.path, content: body.content, fileName: body.fileName,
    });
    const parsed = body.source === 'playwright'
      ? await parsePlaywrightSource(text, name, body.projectName?.trim() || undefined)
      : parseCsvImport(text, name);
    const result = await saveImport(db, { source: body.source, name, nodeId: body.nodeId ?? null, parsed });
    res.status(201).json(result);
  });

  r.delete('/:id', async (req, res) => {
    const id = Number(req.params.id);
    const imp = await db.import.findUnique({ where: { id } });
    if (!imp) throw new ApiError(404, '导入记录不存在');
    await db.caseRun.deleteMany({ where: { importId: id } });
    await db.import.delete({ where: { id } });
    res.json({ ok: true });
  });

  return r;
}
