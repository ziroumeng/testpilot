import type { PrismaClient } from '@prisma/client';

export class ApiError extends Error {
  status: number;
  extra?: Record<string, unknown>;
  constructor(status: number, message: string, extra?: Record<string, unknown>) {
    super(message);
    this.status = status;
    this.extra = extra;
  }
}

export const pad = (n: number, w = 4) => String(n).padStart(w, '0');
export const today = () => new Date().toISOString().slice(0, 10);

export const PRIORITIES = ['P0', 'P1', 'P2', 'P3'] as const;
export const CASE_STATUSES = ['未执行', '通过', '失败', '阻塞'] as const;
export const CASE_TYPES = ['功能', '接口', '异常', '边界', '回归', '性能', '安全'] as const;
export const KNOWLEDGE_CATEGORIES = ['历史 Bug 库', 'SQL 经验库', '日志规律库', '回归规则库', '业务规则库'] as const;
export const KNOWLEDGE_STATUSES = ['待审核', '已发布', '已撤销'] as const;
export const CONCLUSIONS = ['可上线', '有条件上线', '不可上线', '待定'] as const;

export async function nodePath(db: PrismaClient, id?: number | null): Promise<string> {
  if (!id) return '';
  const names: string[] = [];
  let cur = await db.node.findUnique({ where: { id } });
  let guard = 0;
  while (cur && guard++ < 10) {
    names.unshift(cur.name);
    cur = cur.parentId ? await db.node.findUnique({ where: { id: cur.parentId } }) : null;
  }
  return names.join(' / ');
}

export async function subtreeIds(db: PrismaClient, id: number): Promise<number[]> {
  const all = await db.node.findMany({ select: { id: true, parentId: true } });
  const ids = new Set<number>([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const n of all) {
      if (n.parentId != null && ids.has(n.parentId) && !ids.has(n.id)) {
        ids.add(n.id);
        changed = true;
      }
    }
  }
  return [...ids];
}

export async function nodeTree(db: PrismaClient) {
  const nodes = await db.node.findMany({ orderBy: [{ level: 'asc' }, { sort: 'asc' }, { id: 'asc' }] });
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const pathOf = (n: (typeof nodes)[number]) => {
    const names: string[] = [];
    let cur: (typeof nodes)[number] | undefined = n;
    let guard = 0;
    while (cur && guard++ < 10) {
      names.unshift(cur.name);
      cur = cur.parentId ? byId.get(cur.parentId) : undefined;
    }
    return names.join(' / ');
  };
  type T = (typeof nodes)[number] & { path: string; children: T[] };
  const map = new Map<number, T>();
  for (const n of nodes) map.set(n.id, { ...n, path: pathOf(n), children: [] });
  const roots: T[] = [];
  for (const n of map.values()) {
    if (n.parentId && map.has(n.parentId)) map.get(n.parentId)!.children.push(n);
    else roots.push(n);
  }
  return roots;
}

export function normalizePriority(p?: string | null): string {
  return PRIORITIES.includes((p || '') as any) ? (p as string) : 'P1';
}

// 把任务的结构化 JSON 输出转成可读文本（用于入库知识、汇总报告）
export function outputToText(output?: string | null): string {
  if (!output) return '';
  try {
    const obj = JSON.parse(output);
    return jsonToText(obj);
  } catch {
    return output;
  }
}

export function jsonToText(v: unknown, indent = ''): string {
  if (v == null) return '';
  if (typeof v === 'string') return v;
  if (typeof v === 'number' || typeof v === 'boolean') return String(v);
  if (Array.isArray(v)) {
    return v.map((x, i) => `${indent}${i + 1}. ${jsonToText(x, indent + '   ')}`).join('\n');
  }
  if (typeof v === 'object') {
    return Object.entries(v as Record<string, unknown>)
      .map(([k, val]) => {
        if (val == null || val === '') return '';
        if (typeof val === 'object') return `${indent}【${k}】\n${jsonToText(val, indent + '  ')}`;
        return `${indent}【${k}】${val}`;
      })
      .filter(Boolean)
      .join('\n');
  }
  return String(v);
}

// AI 配置读取（优先数据库，其次 .env）
export interface AiConfig {
  baseUrl: string;
  apiKey: string;
  models: Record<string, string>;
}

export async function getAiConfig(db: PrismaClient, env: { aiBaseUrl: string; aiApiKey: string; aiModelDefault: string; aiModelCheck: string }): Promise<AiConfig> {
  const rows = await db.config.findMany();
  const map = Object.fromEntries(rows.map((r) => [r.key, r.value]));
  let models: Record<string, string> = {};
  try { models = JSON.parse(map.ai_models || '{}'); } catch { models = {}; }
  return {
    baseUrl: map.ai_base_url || env.aiBaseUrl,
    apiKey: map.ai_api_key || env.aiApiKey,
    models: {
      default: env.aiModelDefault,
      check: env.aiModelCheck,
      ...models,
    },
  };
}

export function pickModel(cfg: AiConfig, type: string): string {
  return cfg.models[type] || cfg.models.default || 'claude-sonnet-5-5';
}

export async function setAiConfig(
  db: PrismaClient,
  patch: { aiBaseUrl?: string; aiApiKey?: string; aiModels?: Record<string, string> },
) {
  const rows: [string, string][] = [];
  if (patch.aiBaseUrl !== undefined) rows.push(['ai_base_url', patch.aiBaseUrl.replace(/\/+$/, '')]);
  if (patch.aiApiKey !== undefined) rows.push(['ai_api_key', patch.aiApiKey.trim()]);
  if (patch.aiModels !== undefined) rows.push(['ai_models', JSON.stringify(patch.aiModels)]);
  for (const [key, value] of rows) {
    await db.config.upsert({ where: { key }, create: { key, value }, update: { value } });
  }
}
