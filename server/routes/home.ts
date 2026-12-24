import { Router } from 'express';
import type { Db } from '../prisma';
import { nodePath } from '../helpers';

export function homeRouter(db: Db) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const [tasks, cases, knowledge, regressions, regItems, reports] = await Promise.all([
      db.task.findMany(),
      db.case.findMany({ select: { id: true, priority: true, status: true } }),
      db.knowledge.findMany({ select: { id: true, status: true, category: true } }),
      db.regression.findMany({ select: { id: true, title: true } }),
      db.regressionItem.findMany({ select: { regressionId: true, status: true } }),
      db.report.findMany({ orderBy: { id: 'desc' }, select: { id: true, title: true, conclusion: true, createdAt: true } }),
    ]);
    const nonComposite = tasks.filter((t) => t.type !== 'composite');

    const pendingFill = nonComposite.filter((t) => t.status === '待补充').length;
    const pendingReview = nonComposite.filter((t) => t.status === '待审核').length + knowledge.filter((k) => k.status === '待审核').length;
    const runningTasks = nonComposite.filter((t) => t.status === '执行中').length;
    const runningRegs = regressions.filter((reg) => {
      const list = regItems.filter((i) => i.regressionId === reg.id);
      return list.length > 0 && list.some((i) => i.status === '未执行');
    }).length;
    const blocked = regItems.filter((i) => i.status === '阻塞').length + cases.filter((c) => c.status === '阻塞').length;
    const highRisk = cases.filter((c) => c.priority === 'P0' && c.status !== '通过').length
      + nonComposite.filter((t) => t.risk === 'P0' && t.status !== '已完成').length;
    const latestReport = reports[0];
    const cannotRelease = latestReport?.conclusion === '不可上线' ? 1 : 0;

    const recent = [...nonComposite].sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime()).slice(0, 8);
    const recentTasks = await Promise.all(recent.map(async (t) => ({
      ...t,
      output: undefined,
      nodePath: await nodePath(db, t.nodeId),
    })));

    res.json({
      stats: { pendingFill, pendingReview, inProgress: runningTasks + runningRegs, blocked, highRisk, cannotRelease },
      assets: { cases: cases.length, tasks: nonComposite.length, knowledge: knowledge.length, reports: reports.length },
      latestReport,
      recentTasks,
    });
  });

  return r;
}
