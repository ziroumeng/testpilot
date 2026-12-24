import type { Db } from '../prisma';
import type { AiClient } from '../ai';
import { parseJSONLoose } from '../ai';
import { config } from '../config';
import { TASK_TYPES, buildUserPrompt, checkCompleteness } from '../prompts';
import { getAiConfig, nodePath, normalizePriority, pickModel, CASE_TYPES } from '../helpers';

export const COMPOSITE = 'composite';

// 组合任务的状态由子任务实时推导（读接口用它兜底，避免子任务刚完成、父任务状态还没刷新的窗口）
export function deriveParentStatus(statuses: string[]): string {
  if (statuses.length === 0) return '待补充';
  if (statuses.includes('执行中')) return '执行中';
  if (statuses.includes('待补充')) return '待补充';
  if (statuses.includes('待审核')) return '待审核';
  if (statuses.includes('已退回')) return '已退回';
  if (statuses.includes('失败')) return '失败';
  return '已完成';
}

export async function refreshParentStatus(db: Db, parentId: number) {
  const children = await db.task.findMany({ where: { parentId } });
  if (children.length === 0) return;
  const status = deriveParentStatus(children.map((c) => c.status));
  await db.task.update({ where: { id: parentId }, data: { status } });
}

export async function insertCasesFromTask(db: Db, taskId: number, output: string, nodeId: number | null) {
  let parsed: any;
  try { parsed = JSON.parse(output); } catch { return 0; }
  const list: any[] = Array.isArray(parsed) ? parsed : Array.isArray(parsed?.cases) ? parsed.cases : [];
  let count = 0;
  for (const c of list) {
    if (!c || typeof c.title !== 'string' || !c.title.trim()) continue;
    const steps = Array.isArray(c.steps) ? c.steps.map((s: any, i: number) => `${i + 1}. ${s}`).join('\n') : String(c.steps || '');
    const created = await db.case.create({
      data: {
        title: c.title.trim(),
        nodeId,
        priority: normalizePriority(c.priority),
        type: CASE_TYPES.includes(c.type as any) ? c.type : '功能',
        precondition: typeof c.precondition === 'string' ? c.precondition : '',
        steps,
        expected: typeof c.expected === 'string' ? c.expected : '',
        sourceTaskId: taskId,
        status: '未执行',
      },
    });
    await db.case.update({ where: { id: created.id }, data: { code: `TC-${String(created.id).padStart(4, '0')}` } });
    count++;
  }
  return count;
}

export async function runTask(db: Db, ai: AiClient, taskId: number) {
  const task = await db.task.findUnique({ where: { id: taskId } });
  if (!task || task.type === COMPOSITE) return;
  const def = TASK_TYPES[task.type];
  if (!def) return;
  await db.task.update({ where: { id: taskId }, data: { status: '执行中', error: null } });
  try {
    const aiCfg = await getAiConfig(db, config);
    const model = pickModel(aiCfg, task.type);
    const raw = await ai.callLLM({
      baseUrl: aiCfg.baseUrl,
      apiKey: aiCfg.apiKey,
      model,
      system: def.system,
      user: buildUserPrompt(task.type, {
        title: task.title,
        nodePath: await nodePath(db, task.nodeId),
        risk: task.risk,
        input: task.input || '',
      }),
    });
    let output = raw.trim();
    if (def.expectsJSON) output = JSON.stringify(parseJSONLoose(raw));
    await db.task.update({ where: { id: taskId }, data: { status: '待审核', output, error: null } });
    if (task.type === 'case_gen') await insertCasesFromTask(db, task.id, output, task.nodeId);
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    await db.task.update({ where: { id: taskId }, data: { status: '失败', error: msg.slice(0, 1000) } });
  }
  if (task.parentId) await refreshParentStatus(db, task.parentId);
}

export function startTaskRun(db: Db, ai: AiClient, taskId: number) {
  // 后台执行，不阻塞 HTTP 响应；前端轮询任务状态
  setImmediate(() => { runTask(db, ai, taskId).catch((e) => console.error('[taskRunner]', e)); });
}

export interface CreateTaskInput {
  type: string;
  title: string;
  nodeId?: number | null;
  risk?: string;
  input?: string;
  parentId?: number | null;
}

export async function createTaskRecord(db: Db, ai: AiClient, p: CreateTaskInput) {
  const check = checkCompleteness(p.type, p.input || '', { title: p.title });
  const ready = check.score >= 60;
  const task = await db.task.create({
    data: {
      parentId: p.parentId ?? null,
      type: p.type,
      title: p.title,
      nodeId: p.nodeId ?? null,
      risk: normalizePriority(p.risk),
      status: ready ? '执行中' : '待补充',
      input: p.input || '',
      completeness: check.score,
    },
  });
  if (ready) startTaskRun(db, ai, task.id);
  return task;
}
