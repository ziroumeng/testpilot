import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { api, getToken } from './api';
import { parseHash } from './util';
import type { User } from './types';
import Login from './pages/Login';
import Home from './pages/Home';
import QuickTask from './pages/QuickTask';
import Cases from './pages/Cases';
import Analysis from './pages/Analysis';
import Regression from './pages/Regression';
import Reports from './pages/Reports';
import Knowledge from './pages/Knowledge';
import Tasks from './pages/Tasks';
import Config from './pages/Config';

export const NAV = [
  { key: 'home', no: '01', label: '工作台首页', icon: '⌂' },
  { key: 'quick', no: '02', label: '快捷任务', icon: '✦' },
  { key: 'cases', no: '03', label: '用例库', icon: '☰' },
  { key: 'analysis/bug_analysis', no: '04', label: 'Bug 分析', icon: '◉' },
  { key: 'analysis/log_analysis', no: '05', label: '日志分析', icon: '▤' },
  { key: 'analysis/sql_analysis', no: '06', label: 'SQL 分析', icon: '▦' },
  { key: 'regressions', no: '07', label: '回归测试', icon: '☑' },
  { key: 'reports', no: '08', label: '测试报告', icon: '▥' },
  { key: 'knowledge', no: '09', label: '知识库', icon: '▣' },
  { key: 'tasks', no: '10', label: '全链路任务', icon: '⚭' },
  { key: 'config', no: '11', label: '配置中心', icon: '⚙' },
];

export default function App() {
  const [user, setUser] = useState<User | null>(null);
  const [checking, setChecking] = useState(true);
  const [route, setRoute] = useState(parseHash());

  useEffect(() => {
    const onHash = () => setRoute(parseHash());
    const onLogout = () => setUser(null);
    window.addEventListener('hashchange', onHash);
    window.addEventListener('testpilot:logout', onLogout);
    if (getToken()) {
      api<{ user: User }>('/auth/me').then((r) => setUser(r.user)).catch(() => {}).finally(() => setChecking(false));
    } else {
      setChecking(false);
    }
    return () => {
      window.removeEventListener('hashchange', onHash);
      window.removeEventListener('testpilot:logout', onLogout);
    };
  }, []);

  if (checking) return null;
  if (!user) return <Login onLogin={setUser} />;

  const nav = NAV.find((n) => n.key === route.path);

  let page: ReactNode;
  if (route.path === 'home') page = <Home />;
  else if (route.path === 'quick') page = <QuickTask params={route.params} />;
  else if (route.path === 'cases') page = <Cases params={route.params} />;
  else if (route.path.startsWith('analysis/')) page = <Analysis type={route.path.split('/')[1]} params={route.params} />;
  else if (route.path === 'regressions') page = <Regression />;
  else if (route.path === 'reports') page = <Reports params={route.params} />;
  else if (route.path === 'knowledge') page = <Knowledge />;
  else if (route.path === 'tasks') page = <Tasks params={route.params} />;
  else if (route.path === 'config') page = <Config />;
  else page = <div className="card">页面不存在</div>;

  return (
    <div className="app">
      <aside className="sidebar">
        <div className="brand">
          <div className="brand-logo">T</div>
          <div>
            <div className="brand-name">TestPilot</div>
            <div className="brand-sub">PERSONAL QA<br />WORKSPACE</div>
          </div>
        </div>
        <nav className="nav">
          {NAV.map((n) => (
            <a key={n.key} className={`nav-item ${route.path === n.key ? 'active' : ''}`} href={`#/${n.key}`}>
              <span className="nav-no">{n.no}</span>
              <span className="nav-icon">{n.icon}</span>
              <span>{n.label}</span>
            </a>
          ))}
        </nav>
      </aside>
      <main className="main">
        <header className="topbar">
          <div>
            <div className="topbar-kicker">PERSONAL WORKSPACE</div>
            <div className="topbar-title">{nav?.label || 'TestPilot'}</div>
          </div>
          <div className="topbar-actions">
            <a className="btn" href="#/knowledge">▣ 维护知识</a>
            <a className="btn btn-primary" href="#/quick">＋ 新建任务</a>
          </div>
        </header>
        <Fragment key={route.path}>{page}</Fragment>
      </main>
    </div>
  );
}
