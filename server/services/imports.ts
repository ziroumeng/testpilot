import fs from 'node:fs/promises';
import path from 'node:path';
import JSZip from 'jszip';
import type { Db } from '../prisma';
import { ApiError } from '../helpers';

export type ImportSource = 'playwright' | 'csv';

export interface ParsedRun {
  title: string;
  code?: string | null;
  suite?: string;
  status: string;
  note?: string;
  detail?: string;
  duration?: number | null;
}

export interface ParsedImport {
  kind: string;
  runs: ParsedRun[];
  meta: Record<string, unknown>;
}

// ---------------- CSV ----------------

export function parseCsv(text: string): string[][] {
  const s = text.replace(/^﻿/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cur = '';
  let q = false;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (q) {
      if (c === '"') {
        if (s[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { row.push(cur); cur = ''; }
    else if (c === '\n') { row.push(cur); cur = ''; rows.push(row); row = []; }
    else if (c === '\r') { /* skip */ }
    else cur += c;
  }
  if (cur.length || row.length) { row.push(cur); rows.push(row); }
  return rows.map((r) => r.map((x) => x.trim())).filter((r) => r.some((x) => x));
}

const CSV_STATUS_MAP: Record<string, string> = {
  通过: '通过', 一致: '通过', pass: '通过', passed: '通过',
  失败: '失败', 不一致: '失败', fail: '失败', failed: '失败',
  跳过: '跳过', skipped: '跳过', skip: '跳过',
  阻塞: '阻塞', blocked: '阻塞',
};

export function mapCsvStatus(v: string): string {
  const raw = (v || '').trim();
  return CSV_STATUS_MAP[raw] || CSV_STATUS_MAP[raw.toLowerCase()] || raw || '未执行';
}

export function detectCsvKind(header: string[]): string {
  if (header.includes('前端显示')) return '预扣积分校验';
  if (header.includes('实际扣除')) return '实扣积分抽测';
  if (header.includes('计费项') || header.includes('接口配置')) return '对话模型计费校验';
  return 'CSV 导入';
}

export function parseCsvImport(text: string, fileName: string): ParsedImport {
  const rows = parseCsv(text);
  if (rows.length < 2) throw new ApiError(400, 'CSV 文件没有数据行');
  const header = rows[0].map((h) => h.replace(/^﻿/, '').trim());
  const resultIdx = header.findIndex((h) => /^(结果|状态|status|result)$/i.test(h));
  if (resultIdx === -1) throw new ApiError(400, 'CSV 缺少「结果」列，无法识别为测试结果');

  const titleCols = header.includes('板块') ? ['板块', '模型', '规格'] : header.includes('计费项') ? ['模型', '计费项', '规格'] : ['模型', '规格'];
  const titleIdx = new Set(titleCols.map((c) => header.indexOf(c)).filter((i) => i >= 0));
  const suite = fileName.replace(/\.csv$/i, '');
  const runs: ParsedRun[] = [];

  for (const r of rows.slice(1)) {
    const obj: Record<string, string> = {};
    header.forEach((h, i) => { obj[h] = r[i] ?? ''; });
    const result = obj['结果'] ?? obj['状态'] ?? obj['status'] ?? obj['result'] ?? '';
    const base = titleCols.map((c) => obj[c]).filter(Boolean).join(' · ');
    const times = obj['运行次数'];
    const title = `${base || `第 ${runs.length + 1} 行`}${times ? ` · ${times}` : ''}`;
    const detailParts: string[] = [];
    header.forEach((h, i) => {
      if (i === resultIdx || titleIdx.has(i) || h === '备注' || h === '运行次数' || !r[i]) return;
      detailParts.push(`${h}=${r[i]}`);
    });
    runs.push({
      title,
      status: mapCsvStatus(result),
      note: obj['备注'] || '',
      detail: detailParts.join('；'),
      suite,
    });
  }

  return { kind: detectCsvKind(header), runs, meta: { file: fileName, columns: header, rows: runs.length } };
}

// ---------------- Playwright HTML report ----------------

export function playwrightReportToImport(report: any, name: string): ParsedImport {
  if (!report || typeof report !== 'object' || !Array.isArray(report.files)) {
    throw new ApiError(400, '不是有效的 Playwright 报告（缺少 files 字段）');
  }
  const runs: ParsedRun[] = [];
  for (const file of report.files) {
    for (const t of file.tests || []) {
      const status =
        t.outcome === 'expected' ? '通过'
          : t.outcome === 'unexpected' ? '失败'
            : t.outcome === 'flaky' ? '通过'
              : t.outcome === 'skipped' ? '跳过' : '未执行';
      const results: any[] = Array.isArray(t.results) ? t.results : [];
      const failed = results.find((r) => r && (r.error || (Array.isArray(r.errors) && r.errors.length) || ['failed', 'timedOut', 'interrupted'].includes(r.status)));
      const errText: string = failed?.error?.message || failed?.errors?.[0]?.message || '';
      const detailParts = [
        t.outcome === 'flaky' ? '重试后通过' : '',
        errText.replace(/\u001b\[[0-9;]*m/g, '').trim(),
      ].filter(Boolean);
      runs.push({
        title: String(t.title || t.testId || '未命名测试').trim(),
        suite: [file.fileName || file.fileId, t.projectName].filter(Boolean).join(' · '),
        status,
        detail: detailParts.join('\n').slice(0, 2000),
        duration: typeof t.duration === 'number' ? Math.round(t.duration) : null,
      });
    }
  }
  return {
    kind: 'Playwright',
    runs,
    meta: { name, startTime: report.startTime, duration: report.duration, stats: report.stats, projects: report.projectNames || [] },
  };
}

export async function parsePlaywrightHtml(html: string): Promise<any> {
  const m = html.match(/application\/zip;base64,([A-Za-z0-9+/=]+)/);
  if (!m) throw new ApiError(400, '未在 HTML 中找到 Playwright 报告数据，请确认是 Playwright HTML 报告的 index.html');
  let zip: JSZip;
  try {
    zip = await JSZip.loadAsync(Buffer.from(m[1], 'base64'));
  } catch {
    throw new ApiError(400, 'Playwright 报告数据解压失败');
  }
  const entry = Object.keys(zip.files).find((f) => f === 'report.json' || f.endsWith('/report.json'));
  if (!entry) throw new ApiError(400, 'Playwright 报告数据中缺少 report.json');
  const txt = await zip.file(entry)!.async('string');
  try {
    return JSON.parse(txt);
  } catch {
    throw new ApiError(400, 'Playwright 报告中的 report.json 不是有效 JSON');
  }
}

export function filterReportByProject(report: any, projectName?: string): any {
  if (!projectName) return report;
  return {
    ...report,
    files: (report.files || []).map((f: any) => ({ ...f, tests: (f.tests || []).filter((t: any) => t.projectName === projectName) })),
  };
}

// ---------------- 读取来源（本机路径 / 上传内容） ----------------

export interface SourcePayload {
  mode: 'path' | 'content';
  path?: string;
  content?: string;
  fileName?: string;
}

const MAX_FILE_BYTES = 20 * 1024 * 1024;

export async function readSourceText(source: ImportSource, payload: SourcePayload): Promise<{ text: string; name: string }> {
  if (payload.mode === 'content') {
    if (!payload.content) throw new ApiError(400, '上传的文件内容为空');
    if (Buffer.byteLength(payload.content, 'utf8') > MAX_FILE_BYTES) throw new ApiError(400, '文件超过 20MB，暂不支持导入');
    return { text: payload.content, name: payload.fileName || (source === 'playwright' ? 'playwright-report' : 'upload.csv') };
  }
  const raw = payload.path?.trim();
  if (!raw) throw new ApiError(400, '请填写本机文件路径，或切换到「上传文件」');
  let full = path.resolve(raw);
  let stat;
  try {
    stat = await fs.stat(full);
  } catch {
    throw new ApiError(400, `路径不存在：${full}`);
  }
  if (stat.isDirectory()) {
    if (source === 'playwright') {
      full = path.join(full, 'index.html');
      try { stat = await fs.stat(full); } catch { throw new ApiError(400, `目录下没有 index.html：${full}`); }
    } else {
      throw new ApiError(400, 'CSV 导入请指定单个 .csv 文件（不支持目录）');
    }
  }
  const ext = path.extname(full).toLowerCase();
  if (source === 'playwright' && !['.html', '.htm', '.json'].includes(ext)) {
    throw new ApiError(400, 'Playwright 报告请选择 index.html（或 report.json）');
  }
  if (source === 'csv' && ext !== '.csv') throw new ApiError(400, 'CSV 导入请选择 .csv 文件');
  if (stat.size > MAX_FILE_BYTES) throw new ApiError(400, '文件超过 20MB，暂不支持导入');
  return { text: await fs.readFile(full, 'utf8'), name: path.basename(full) };
}

export async function parsePlaywrightSource(text: string, name: string, projectName?: string): Promise<ParsedImport> {
  const trimmed = text.trimStart();
  let report: any;
  if (/\.json$/i.test(name) || trimmed.startsWith('{')) {
    try { report = JSON.parse(text); } catch { throw new ApiError(400, 'JSON 文件解析失败'); }
  } else {
    report = await parsePlaywrightHtml(text);
  }
  report = filterReportByProject(report, projectName);
  return playwrightReportToImport(report, name);
}

// ---------------- 落库 ----------------

export interface SaveImportInput {
  source: ImportSource;
  name: string;
  nodeId?: number | null;
  parsed: ParsedImport;
}

const CASE_STATUS_WRITABLE = ['通过', '失败', '阻塞'];

export async function saveImport(db: Db, p: SaveImportInput) {
  const runs = p.parsed.runs;
  if (runs.length === 0) throw new ApiError(400, '没有可导入的结果行（报告可能为空，或所选 project 下没有测试）');
  const counts = { total: runs.length, passed: 0, failed: 0, skipped: 0 };
  for (const r of runs) {
    if (r.status === '通过') counts.passed++;
    else if (r.status === '失败') counts.failed++;
    else if (r.status === '跳过') counts.skipped++;
  }
  const imp = await db.import.create({
    data: { source: p.source, name: p.name, kind: p.parsed.kind, meta: JSON.stringify(p.parsed.meta || {}), ...counts },
  });

  // 标题完全一致时关联到本地用例，并同步用例状态
  const cases = await db.case.findMany({ select: { id: true, title: true, code: true, nodeId: true } });
  const byTitle = new Map(cases.map((c) => [c.title.trim(), c]));
  const sourceLabel = p.source === 'playwright' ? 'Playwright' : 'CSV';

  await db.caseRun.createMany({
    data: runs.map((r) => {
      const matched = byTitle.get(r.title.trim());
      return {
        caseId: matched?.id ?? null,
        title: r.title,
        code: matched?.code ?? r.code ?? null,
        nodeId: p.nodeId ?? matched?.nodeId ?? null,
        suite: r.suite ?? null,
        source: sourceLabel,
        detail: r.detail || null,
        status: r.status,
        note: r.note || null,
        importId: imp.id,
        duration: r.duration ?? null,
      };
    }),
  });

  const latestByCase = new Map<number, string>();
  for (const r of runs) {
    const matched = byTitle.get(r.title.trim());
    if (matched && CASE_STATUS_WRITABLE.includes(r.status)) latestByCase.set(matched.id, r.status);
  }
  for (const [caseId, status] of latestByCase) {
    await db.case.update({ where: { id: caseId }, data: { status } });
  }

  return { ...imp, linkedCases: latestByCase.size, meta: p.parsed.meta };
}
