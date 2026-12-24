import fs from 'node:fs';
import path from 'node:path';

// 先加载 .env，再动态导入依赖环境变量的模块
const envFile = path.join(process.cwd(), '.env');
if (fs.existsSync(envFile)) {
  try { process.loadEnvFile(envFile); } catch (e) { console.warn('[env] 加载 .env 失败：', e); }
}

const { createApp } = await import('./app');
const { prisma } = await import('./prisma');
const { ensureSeed } = await import('./seed');
const { config } = await import('./config');

await ensureSeed(prisma);

const app = createApp();
app.listen(config.port, () => {
  console.log(`TestPilot 已启动：http://localhost:${config.port}`);
  console.log(`默认账号：${config.adminUsername} / ${config.adminPassword}（可在 .env 修改）`);
});
