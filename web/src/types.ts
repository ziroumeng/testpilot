export interface NodeItem {
  id: number;
  parentId: number | null;
  level: number;
  name: string;
  enabled: boolean;
  path: string;
  children?: NodeItem[];
}

export interface Task {
  id: number;
  parentId: number | null;
  type: string;
  title: string;
  nodeId: number | null;
  risk: string;
  status: string;
  input: string | null;
  output: string | null;
  completeness: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
  nodePath?: string;
  typeLabel?: string;
  children?: Task[];
  parent?: Task | null;
}

export interface CaseItem {
  id: number;
  code: string | null;
  title: string;
  nodeId: number | null;
  priority: string;
  type: string;
  status: string;
  precondition: string | null;
  steps: string | null;
  expected: string | null;
  version: string;
  sourceTaskId: number | null;
  createdAt: string;
  updatedAt: string;
  nodePath?: string;
}

export interface CaseRun {
  id: number;
  caseId: number | null;
  title?: string | null;
  code?: string | null;
  nodeId?: number | null;
  nodePath?: string;
  suite?: string | null;
  source?: string;
  detail?: string | null;
  status: string;
  note: string | null;
  regressionId: number | null;
  importId?: number | null;
  duration?: number | null;
  createdAt: string;
  caseTitle?: string;
  caseCode?: string;
}

export interface ImportBatch {
  id: number;
  source: 'playwright' | 'csv';
  name: string;
  kind: string | null;
  meta: any;
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  createdAt: string;
}

export interface KnowledgeItem {
  id: number;
  code: string | null;
  title: string;
  category: string;
  nodeId: number | null;
  risk: string;
  version: number;
  status: string;
  content: string | null;
  sourceTaskId: number | null;
  createdAt: string;
  updatedAt: string;
  nodePath?: string;
}

export interface RegressionItem {
  id: number;
  regressionId: number;
  caseId: number | null;
  knowledgeId: number | null;
  title: string | null;
  nodeId: number | null;
  priority: string;
  reason: string | null;
  status: string;
  nodePath?: string;
}

export interface RegressionStats {
  total: number;
  done: number;
  passed: number;
  failed: number;
  blocked: number;
  untested: number;
  progress: number;
}

export interface Regression {
  id: number;
  title: string;
  version: string | null;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  items: RegressionItem[];
  stats: RegressionStats;
}

export interface ReportItem {
  id: number;
  title: string;
  version: string | null;
  conclusion: string | null;
  sources: { type: string; id: number; title: string }[];
  createdAt: string;
  content?: string;
  sourceCount?: number;
}

export interface CheckResult {
  score: number;
  items: { label: string; hint: string; ok: boolean }[];
  missing: { label: string; hint: string }[];
}

export interface User {
  id: number;
  username: string;
  displayName: string;
}

export interface HomeData {
  stats: { pendingFill: number; pendingReview: number; inProgress: number; blocked: number; highRisk: number; cannotRelease: number };
  assets: { cases: number; tasks: number; knowledge: number; reports: number };
  latestReport?: { id: number; title: string; conclusion: string | null; createdAt: string };
  recentTasks: Task[];
}
