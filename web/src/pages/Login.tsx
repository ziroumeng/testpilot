import { useState, type FormEvent } from 'react';
import { api, setToken } from '../api';
import { errMsg } from '../util';
import type { User } from '../types';

export default function Login({ onLogin }: { onLogin: (u: User) => void }) {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('');
  const [err, setErr] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setBusy(true);
    setErr('');
    try {
      const r = await api<{ token: string; user: User }>('/auth/login', { method: 'POST', body: { username, password } });
      setToken(r.token);
      onLogin(r.user);
    } catch (e) {
      setErr(errMsg(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-wrap">
      <form className="login-card" onSubmit={submit}>
        <div className="brand" style={{ padding: 0 }}>
          <div className="brand-logo">T</div>
          <div className="brand-name" style={{ color: '#111' }}>TestPilot</div>
        </div>
        <h1>登录测试工作台</h1>
        <div className="muted">PERSONAL QA WORKSPACE</div>
        <div style={{ marginTop: 22 }}>
          <label className="field">
            <span>用户名</span>
            <input type="text" value={username} onChange={(e) => setUsername(e.target.value)} autoFocus />
          </label>
          <label className="field">
            <span>密码</span>
            <input type="password" value={password} onChange={(e) => setPassword(e.target.value)} placeholder="请输入密码" />
          </label>
          {err && <div className="form-error">{err}</div>}
          <button className="btn btn-primary" style={{ width: '100%', marginTop: 8 }} disabled={busy}>
            {busy ? '登录中…' : '登录'}
          </button>
        </div>
        <div className="login-hint">默认账号 admin / admin123，可在 .env 中修改 ADMIN_USERNAME、ADMIN_PASSWORD</div>
      </form>
    </div>
  );
}
