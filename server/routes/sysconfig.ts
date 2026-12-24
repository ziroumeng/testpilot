import { Router } from 'express';
import { z } from 'zod';
import type { Db } from '../prisma';
import type { AiClient } from '../ai';
import { config } from '../config';
import { ApiError, getAiConfig, setAiConfig } from '../helpers';

export function sysConfigRouter(db: Db, ai: AiClient) {
  const r = Router();

  r.get('/', async (_req, res) => {
    const cfg = await getAiConfig(db, config);
    res.json({ aiBaseUrl: cfg.baseUrl, aiApiKey: cfg.apiKey, aiModels: cfg.models });
  });

  r.put('/', async (req, res) => {
    const body = z.object({
      aiBaseUrl: z.string().trim().url('接口地址需为合法 URL').optional(),
      aiApiKey: z.string().optional(),
      aiModels: z.record(z.string(), z.string()).optional(),
    }).parse(req.body);
    await setAiConfig(db, body);
    const cfg = await getAiConfig(db, config);
    res.json({ aiBaseUrl: cfg.baseUrl, aiApiKey: cfg.apiKey, aiModels: cfg.models });
  });

  r.get('/models', async (_req, res) => {
    const cfg = await getAiConfig(db, config);
    try {
      const models = await ai.listModels({ baseUrl: cfg.baseUrl, apiKey: cfg.apiKey });
      res.json({ models });
    } catch (e) {
      throw new ApiError(502, `获取模型列表失败：${e instanceof Error ? e.message : String(e)}`);
    }
  });

  return r;
}
