import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../prisma';
import type { AiClient } from '../ai';
import { config } from '../config';
import { TASK_TYPES } from '../prompts';
import { ApiError, CONCLUSIONS, getAiConfig, nodePath, outputToText, pickModel } from '../helpers';
import { buildReportDocx, buildReportMarkdown, type ReportSourceMeta } from '../services/reportExport';

const sourceSchema = z.object({
  type: z.enum(['case', 'task', 'regression', 'knowledge']),
  id: z.number().int(),
});

type Source = z.infer<typeof sourceSchema>;

const truncate = (s: string, n: number) => (s.length > n ? s.slice(0, n) + '\n…（已截断）' : s);

export async function collectSources(db: Db, sources: Source[]) {
  const blocks: string[] = [];
  const meta: { type: string; id: number; title: string }[] = [];
  for (const s of sources) {
    if (s.type === 'case') {
      const c = await db.case.findUnique({ where: { id: s.id } });
      if (!c) continue;
      meta.push({ type: 'case', id: c.id, title: c.title });
      blocks.push(truncate([
        `【测试用例 ${c.code || c.id}】${c.title}`,
        `模块：${await nodePath(db, c.nodeId) || '未分类'}｜优先级：${c.priority}｜类型：${c.type}｜状态：${c.status}｜版本：${c.version}`,
        `前置条件：${c.precondition || '无'}`,
        `步骤：\n${c.steps || '无'}`,
        `预期结果：${c.expected || '无'}`,
      ].join('\n'), 2000));
    } else if (s.type === 'task') {
      const t = await db.task.findUnique({ where: { id: s.id } });
      if (!t || t.type === 'composite') continue;
      meta.push({ type: 'task', id: t.id, title: t.title });
      blocks.push(truncate([
        `【${TASK_TYPES[t.type]?.label || t.type}】${t.title}`,
        `模块：${await nodePath(db, t.nodeId) || '未分类'}｜风险：${t.risk}｜状态：${t.status}`,
        `输入：${t.input || '无'}`,
        `分析结论：\n${outputToText(t.output) || '（暂无输出）'}`,
      ].join('\n'), 2500));
    } else if (s.type === 'regression') {
      const reg = await db.regression.findUnique({ where: { id: s.id } });
      if (!reg) continue;
      const items = await db.regressionItem.findMany({ where: { regressionId: reg.id }, orderBy: { sort: 'asc' } });
      meta.push({ type: 'regression', id: reg.id, title: reg.title });
      blocks.push(truncate([
        `【回归清单】${reg.title}${reg.version ? `（${reg.version}）` : ''}`,
        ...items.map((i, idx) => `${idx + 1}. [${i.priority}][${i.status}] ${i.title}${i.reason ? ` —— ${i.reason}` : ''}`),
      ].join('\n'), 2500));
    } else if (s.type === 'knowledge') {
      const k = await db.knowledge.findUnique({ where: { id: s.id } });
      if (!k) continue;
      meta.push({ type: 'knowledge', id: k.id, title: k.title });
      blocks.push(truncate(`【知识 · ${k.category}】${k.title}（${k.risk} / ${k.status}）\n${k.content || ''}`, 1500));
    }
  }
  return { text: blocks.join('\n\n---\n\n'), meta };
}

export function reportsRouter(db: Db, ai: AiClient) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const items = await db.report.findMany({
      orderBy: { id: 'desc' },
      select: { id: true, title: true, version: true, conclusion: true, sources: true, createdAt: true },
    });
    res.json({
      items: items.map((x) => ({
        ...x,
        sourceCount: (() => { try { return JSON.parse(x.sources || '[]').length; } catch { return 0; } })(),
      })),
    });
  });

  r.get('/:id/export', async (req, res) => {
    const format = String(req.query.format || 'docx').toLowerCase();
    const report = await db.report.findUnique({ where: { id: Number(req.params.id) } });
    if (!report) throw new ApiError(404, '报告不存在');
    let sources: ReportSourceMeta[] = [];
    try { sources = JSON.parse(report.sources || '[]'); } catch { sources = []; }
    const safeName = (report.title || `report-${report.id}`).replace(/[\\/:*?"<>|]/g, '_').slice(0, 60);
    if (format === 'md') {
      const md = buildReportMarkdown(report, sources);
      res.setHeader('Content-Type', 'text/markdown; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="report-${report.id}.md"; filename*=UTF-8''${encodeURIComponent(safeName + '.md')}`);
      res.send(md);
      return;
    }
    if (format === 'docx') {
      const buf = await buildReportDocx(report, sources);
      res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document');
      res.setHeader('Content-Disposition', `attachment; filename="report-${report.id}.docx"; filename*=UTF-8''${encodeURIComponent(safeName + '.docx')}`);
      res.send(buf);
      return;
    }
    throw new ApiError(400, '不支持的导出格式，可选 docx / md');
  });

  r.get('/:id', async (req, res) => {
    const report = await db.report.findUnique({ where: { id: Number(req.params.id) } });
    if (!report) throw new ApiError(404, '报告不存在');
    let sources: unknown = [];
    try { sources = JSON.parse(report.sources || '[]'); } catch { /* ignore */ }
    res.json({ ...report, sources });
  });

  r.post('/', async (req, res) => {
    const body = z.object({
      title: z.string().trim().min(4, '报告标题至少 4 个字').max(120),
      version: z.string().optional(),
      conclusion: z.enum(CONCLUSIONS).optional(),
      sources: z.array(sourceSchema).min(1, '至少选择一个报告来源'),
    }).parse(req.body);
    const collected = await collectSources(db, body.sources);
    if (collected.meta.length === 0) throw new ApiError(400, '所选来源都已不存在，请重新选择');
    const aiCfg = await getAiConfig(db, config);
    const def = TASK_TYPES.report;
    let content: string;
    try {
      content = await ai.callLLM({
        baseUrl: aiCfg.baseUrl,
        apiKey: aiCfg.apiKey,
        model: pickModel(aiCfg, 'report'),
        system: def.system,
        user: [
          `报告标题：${body.title}`,
          `发布版本：${body.version || '未填写'}`,
          `上线结论（人工填写）：${body.conclusion || '待定'}`,
          `来源数量：${collected.meta.length}`,
          '',
          '来源数据：',
          truncate(collected.text, 16000),
        ].join('\n'),
      });
    } catch (e) {
      throw new ApiError(502, `AI 生成报告失败：${e instanceof Error ? e.message : String(e)}`);
    }
    const report = await db.report.create({
      data: {
        title: body.title,
        version: body.version || '',
        conclusion: body.conclusion || '待定',
        content: content.trim(),
        sources: JSON.stringify(collected.meta),
      },
    });
    res.status(201).json({ ...report, sources: collected.meta });
  });

  r.delete('/:id', async (req, res) => {
    const report = await db.report.findUnique({ where: { id: Number(req.params.id) } });
    if (!report) throw new ApiError(404, '报告不存在');
    await db.report.delete({ where: { id: report.id } });
    res.json({ ok: true });
  });

  return r;
}
