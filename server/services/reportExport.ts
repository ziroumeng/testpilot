import {
  AlignmentType, Document, HeadingLevel, Packer, Paragraph, TextRun,
} from 'docx';

export interface ReportLike {
  id: number;
  title: string;
  version?: string | null;
  conclusion?: string | null;
  content?: string | null;
  createdAt: Date | string;
}

export interface ReportSourceMeta {
  type: string;
  id: number;
  title: string;
}

const formatTime = (d: Date | string) => new Date(d).toLocaleString('zh-CN', { hour12: false });

export function buildReportMarkdown(report: ReportLike, sources: ReportSourceMeta[]): string {
  const lines = [
    `> 发布版本：${report.version || '未填写'} ｜ 上线结论：${report.conclusion || '待定'} ｜ 生成时间：${formatTime(report.createdAt)}`,
    sources.length ? `> 报告来源（${sources.length}）：${sources.map((s) => s.title).join('；')}` : '',
    '',
    (report.content || '').trim(),
    '',
  ];
  return lines.filter((l, i) => !(i === 1 && !l)).join('\n');
}

function inlineRuns(text: string, opts: { bold?: boolean; size?: number } = {}): TextRun[] {
  const parts = text.split(/(\*\*[^*]+\*\*|`[^`]+`)/g).filter(Boolean);
  return parts.map((p) => {
    if (p.startsWith('**') && p.endsWith('**')) return new TextRun({ text: p.slice(2, -2), bold: true, size: opts.size });
    if (p.startsWith('`') && p.endsWith('`')) return new TextRun({ text: p.slice(1, -1), font: 'Consolas', size: opts.size });
    return new TextRun({ text: p, bold: opts.bold, size: opts.size });
  });
}

export async function buildReportDocx(report: ReportLike, sources: ReportSourceMeta[]): Promise<Buffer> {
  const children: Paragraph[] = [];
  children.push(new Paragraph({ text: report.title, heading: HeadingLevel.TITLE, alignment: AlignmentType.CENTER }));

  const metaText = [
    `发布版本：${report.version || '未填写'}`,
    `上线结论：${report.conclusion || '待定'}`,
    `生成时间：${formatTime(report.createdAt)}`,
  ].join('　｜　');
  children.push(new Paragraph({ children: [new TextRun({ text: metaText, color: '666666', size: 20 })], spacing: { after: 80 } }));
  if (sources.length > 0) {
    children.push(new Paragraph({
      children: [new TextRun({ text: `报告来源（${sources.length}）：${sources.map((s) => s.title).join('；')}`, color: '666666', size: 20 })],
      spacing: { after: 200 },
    }));
  }

  const lines = String(report.content || '').split('\n');
  for (const raw of lines) {
    const line = raw.replace(/\r$/, '');
    if (!line.trim()) continue;
    if (/^#\s+/.test(line)) {
      const t = line.replace(/^#\s+/, '').trim();
      if (t === report.title.trim()) continue; // 避免与文档标题重复
      children.push(new Paragraph({ text: t, heading: HeadingLevel.HEADING_1 }));
    } else if (/^##\s+/.test(line)) {
      children.push(new Paragraph({ text: line.replace(/^##\s+/, '').trim(), heading: HeadingLevel.HEADING_2 }));
    } else if (/^###\s+/.test(line)) {
      children.push(new Paragraph({ text: line.replace(/^###\s+/, '').trim(), heading: HeadingLevel.HEADING_3 }));
    } else if (/^\s*[-*]\s+/.test(line)) {
      children.push(new Paragraph({ children: inlineRuns(line.replace(/^\s*[-*]\s+/, '')), bullet: { level: 0 }, spacing: { after: 60 } }));
    } else if (/^\s*\d+[.、]\s+/.test(line)) {
      children.push(new Paragraph({ children: inlineRuns(line.trim()), spacing: { after: 60 } }));
    } else if (/^>\s?/.test(line)) {
      children.push(new Paragraph({ children: inlineRuns(line.replace(/^>\s?/, ''), { size: 20 }), indent: { left: 240 } }));
    } else {
      children.push(new Paragraph({ children: inlineRuns(line), spacing: { after: 120 } }));
    }
  }

  const doc = new Document({ sections: [{ children }] });
  const buf = await Packer.toBuffer(doc);
  return Buffer.from(buf);
}
