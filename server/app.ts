import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { ZodError } from 'zod';
import { prisma, type Db } from './prisma';
import { defaultAiClient, type AiClient } from './ai';
import { ROOT_DIR } from './config';
import { ApiError } from './helpers';
import { requireAuth } from './middleware/auth';
import { authRouter } from './routes/auth';
import { homeRouter } from './routes/home';
import { nodesRouter } from './routes/nodes';
import { casesRouter, caseRunsRouter } from './routes/cases';
import { tasksRouter } from './routes/tasks';
import { knowledgeRouter } from './routes/knowledge';
import { regressionsRouter } from './routes/regressions';
import { reportsRouter } from './routes/reports';
import { sysConfigRouter } from './routes/sysconfig';
import { importsRouter } from './routes/imports';

export interface AppDeps {
  db?: Db;
  ai?: AiClient;
}

export function createApp(deps: AppDeps = {}) {
  const db = deps.db || prisma;
  const ai = deps.ai || defaultAiClient;
  const app = express();

  app.use(express.json({ limit: '10mb' }));
  app.get('/api/health', (_req, res) => { res.json({ ok: true }); });

  app.use('/api/auth', authRouter(db));
  app.use('/api', requireAuth);
  app.use('/api/home', homeRouter(db));
  app.use('/api/nodes', nodesRouter(db));
  app.use('/api/cases', casesRouter(db));
  app.use('/api/case-runs', caseRunsRouter(db));
  app.use('/api/imports', importsRouter(db));
  app.use('/api/tasks', tasksRouter(db, ai));
  app.use('/api/knowledge', knowledgeRouter(db));
  app.use('/api/regressions', regressionsRouter(db));
  app.use('/api/reports', reportsRouter(db, ai));
  app.use('/api/config', sysConfigRouter(db, ai));

  app.use('/api', (_req, res) => { res.status(404).json({ error: '接口不存在' }); });

  // 生产模式：托管前端构建产物（vite build 输出到 web/dist）
  const dist = path.join(ROOT_DIR, 'web', 'dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist));
    app.get(/^(?!\/api).*/, (_req, res) => { res.sendFile(path.join(dist, 'index.html')); });
  }

  app.use((err: any, _req: Request, res: Response, _next: NextFunction) => {
    if (err instanceof ApiError) {
      res.status(err.status).json({ error: err.message, ...(err.extra || {}) });
      return;
    }
    if (err instanceof ZodError) {
      const first = err.issues[0];
      const prefix = first?.path?.length ? `${first.path.join('.')}：` : '';
      res.status(400).json({ error: first ? `${prefix}${first.message}` : '参数错误', issues: err.issues });
      return;
    }
    if (err?.type === 'entity.parse.failed') {
      res.status(400).json({ error: '请求体不是合法的 JSON' });
      return;
    }
    console.error('[server error]', err);
    res.status(500).json({ error: err?.message || '服务器内部错误' });
  });

  return app;
}
