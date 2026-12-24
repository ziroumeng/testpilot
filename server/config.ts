import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const DATA_DIR = process.env.TESTPILOT_DATA_DIR || path.join(ROOT_DIR, 'data');

if (!process.env.DATABASE_URL) {
  const dbFile = path.join(DATA_DIR, 'testpilot.db').replace(/\\/g, '/');
  process.env.DATABASE_URL = `file:${dbFile}`;
}

export const config = {
  port: Number(process.env.PORT || 5180),
  jwtSecret: process.env.JWT_SECRET || 'testpilot-dev-secret',
  adminUsername: process.env.ADMIN_USERNAME || 'admin',
  adminPassword: process.env.ADMIN_PASSWORD || 'admin123',
  aiBaseUrl: process.env.AI_BASE_URL || 'https://test.apiqik-kratos.apiqik.com',
  aiApiKey: process.env.AI_API_KEY || '',
  aiModelDefault: process.env.AI_MODEL_DEFAULT || 'claude-sonnet-5-5',
  aiModelCheck: process.env.AI_MODEL_CHECK || 'claude-haiku-5-5',
};
