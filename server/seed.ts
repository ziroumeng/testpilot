import bcrypt from 'bcryptjs';
import type { Db } from './prisma';
import { config } from './config';
import { TASK_TYPES } from './prompts';

const SEED_TREE: [string, [string, string[]][]][] = [
  ['视造创作平台', [
    ['积分与计费', ['预扣积分校验', '实扣积分抽测', '积分加油包']],
    ['订阅与套餐', ['套餐购买', '套餐切换']],
    ['Agent', ['Skill 技能选择', '文件上传', '任务重连']],
    ['新手引导', ['导览流程']],
  ]],
];

export const AI_CONFIG_KEYS = ['ai_base_url', 'ai_api_key', 'ai_models'] as const;

export async function ensureSeed(db: Db) {
  const userCount = await db.user.count();
  if (userCount === 0) {
    await db.user.create({
      data: {
        username: config.adminUsername,
        passwordHash: await bcrypt.hash(config.adminPassword, 10),
        displayName: 'QA',
      },
    });
  }

  const nodeCount = await db.node.count();
  if (nodeCount === 0) {
    let sort = 0;
    for (const [project, modules] of SEED_TREE) {
      const p = await db.node.create({ data: { level: 1, name: project, sort: sort++ } });
      let msort = 0;
      for (const [mod, subs] of modules) {
        const m = await db.node.create({ data: { parentId: p.id, level: 2, name: mod, sort: msort++ } });
        let ssort = 0;
        for (const sub of subs) {
          await db.node.create({ data: { parentId: m.id, level: 3, name: sub, sort: ssort++ } });
        }
      }
    }
  }

  const models: Record<string, string> = { default: config.aiModelDefault, check: config.aiModelCheck };
  for (const type of Object.keys(TASK_TYPES)) models[type] = config.aiModelDefault;
  const defaults: Record<string, string> = {
    ai_base_url: config.aiBaseUrl,
    ai_api_key: config.aiApiKey,
    ai_models: JSON.stringify(models),
  };
  for (const key of AI_CONFIG_KEYS) {
    const exists = await db.config.findUnique({ where: { key } });
    if (!exists) await db.config.create({ data: { key, value: defaults[key] } });
  }
}
