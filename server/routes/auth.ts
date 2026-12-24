import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import type { Db } from '../prisma';
import { ApiError } from '../helpers';
import { requireAuth, signToken } from '../middleware/auth';

const loginSchema = z.object({
  username: z.string().min(1, '请输入用户名'),
  password: z.string().min(1, '请输入密码'),
});

export function authRouter(db: Db) {
  const r = Router();

  r.post('/login', async (req, res) => {
    const { username, password } = loginSchema.parse(req.body);
    const user = await db.user.findUnique({ where: { username } });
    if (!user || !(await bcrypt.compare(password, user.passwordHash))) {
      throw new ApiError(401, '用户名或密码错误');
    }
    const payload = { id: user.id, username: user.username, displayName: user.displayName };
    res.json({ token: signToken(payload), user: payload });
  });

  r.get('/me', requireAuth, (req, res) => {
    res.json({ user: req.user });
  });

  return r;
}
