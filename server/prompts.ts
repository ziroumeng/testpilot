// 任务类型定义：输入完整度规则 + 系统提示词
export interface FieldDef {
  label: string;
  hint: string;
  test: (input: string, ctx: { title?: string; sourcesCount?: number }) => boolean;
}

export interface TaskTypeDef {
  label: string;
  short: string;
  inputHint: string;
  expectsJSON: boolean;
  fields: FieldDef[];
  system: string;
}

export interface CheckResult {
  score: number;
  items: { label: string; hint: string; ok: boolean }[];
  missing: { label: string; hint: string }[];
}

const len = (s?: string) => (s || '').trim().length;
const JSON_ONLY = '只输出一个合法 JSON 对象，不要输出 markdown 代码块、注释或任何多余文字。';

export const TASK_TYPES: Record<string, TaskTypeDef> = {
  case_gen: {
    label: '生成测试用例',
    short: '将需求拆解为可执行用例',
    inputHint: '粘贴需求描述、PRD 片段、页面说明或改动点…',
    expectsJSON: true,
    fields: [
      { label: '需求或功能描述', hint: '描述要测的功能、页面或改动点，至少 15 个字', test: (i) => len(i) >= 15 },
      { label: '覆盖范围或关注点', hint: '例如：正常流、异常流、边界值、权限、兼容性', test: (i) => /(覆盖|范围|场景|正常|异常|边界|流程|功能|页面|接口|权限|兼容)/.test(i || '') },
    ],
    system: `你是资深软件测试工程师。根据用户给出的需求/功能描述和所属模块，设计可执行的测试用例。
${JSON_ONLY}
格式：{"cases":[{"title":"用例标题","priority":"P0|P1|P2|P3","type":"功能|接口|异常|边界|回归|性能|安全","precondition":"前置条件","steps":["步骤1","步骤2"],"expected":"预期结果"}]}
要求：
1. 覆盖正常流、异常流、边界值，必要时补充权限/兼容性；
2. 标题以动词开头，可执行、可验证；
3. P0 仅用于核心链路阻断性问题，P1 为主要功能，P2/P3 为次要或体验；
4. 生成 5-10 条，steps 每步一句话。`,
  },

  bug_analysis: {
    label: 'Bug 分析',
    short: '定位现象、证据和回归范围',
    inputHint: '粘贴 Bug 现象、复现步骤、实际/预期结果、相关改动…',
    expectsJSON: true,
    fields: [
      { label: '问题现象', hint: '描述实际发生了什么，至少 10 个字', test: (i) => len(i) >= 10 },
      { label: '复现步骤', hint: '例如：复现步骤 / 操作路径 / 点击了哪个按钮', test: (i) => /(复现|步骤|操作|点击|进入|打开|提交|1[.、)])/.test(i || '') },
      { label: '预期结果', hint: '说明正常情况下应该是什么结果', test: (i) => /(预期|应该|期望|正常|本应|而非)/.test(i || '') },
    ],
    system: `你是资深测试工程师，擅长缺陷分析与根因定位。根据用户提供的 Bug 现象、步骤、实际/预期结果，输出结构化分析。
${JSON_ONLY}
格式：{"summary":"一句话现象摘要","impactModule":"影响模块/功能","riskLevel":"P0|P1|P2|P3","evidence":["证据点"],"possibleCauses":["可能原因"],"troubleshooting":["排查路径步骤"],"regressionScope":["需要回归的范围"],"suggestedFix":"修复建议"}
要求：不要编造用户没提供的日志或数据；依据不足时在对应字段注明"需补充：…"；排查路径按优先级排序。`,
  },

  log_analysis: {
    label: '日志分析',
    short: '还原调用链与异常节点',
    inputHint: '粘贴发生时间、环境、traceId、上下文日志和预期行为…',
    expectsJSON: true,
    fields: [
      { label: '发生时间或 traceId', hint: '例如：2026-12-18 10:20 或 traceId / requestId', test: (i) => /(\d{4}-\d{2}-\d{2}|\d{1,2}:\d{2}|trace|request.?id|req.?id)/i.test(i || '') },
      { label: '日志上下文', hint: '粘贴关键日志片段及预期行为，至少 40 个字', test: (i) => len(i) >= 40 },
    ],
    system: `你是资深测试工程师，擅长通过日志排查问题。根据用户提供的日志上下文和预期行为，还原调用链并定位异常节点。
${JSON_ONLY}
格式：{"summary":"异常摘要","timeline":["时间点 → 事件"],"errorSnippets":["关键错误片段（原文摘录）"],"possibleCauses":["可能原因"],"suggestions":["排查建议"],"riskLevel":"P0|P1|P2|P3"}
要求：错误片段只摘录用户提供的日志原文；时间线按时间先后排列；依据不足处注明"需补充：…"。`,
  },

  sql_analysis: {
    label: 'SQL 分析',
    short: '检查正确性、性能和一致性',
    inputHint: '粘贴 SQL、表结构、执行计划、实际结果和预期结果…',
    expectsJSON: true,
    fields: [
      { label: 'SQL 语句', hint: '粘贴需要分析的 SELECT / UPDATE / DELETE 等语句', test: (i) => /\b(select|update|delete|insert|create|alter)\b/i.test(i || '') },
      { label: '分析目标', hint: '例如：检查正确性、性能、数据一致性、核对结果', test: (i) => /(检查|分析|为什么|目标|核对|一致性|性能|优化|审核|排查|对账)/.test(i || '') },
    ],
    system: `你是资深测试工程师，擅长 SQL 审核与数据一致性核对。根据用户提供的 SQL、表结构、执行计划和预期，输出审核结论。
${JSON_ONLY}
格式：{"correctness":"SQL 正确性评估","performanceRisks":["性能风险"],"impactScope":"影响范围（涉及表/数据量/业务）","optimizations":["优化建议"],"conclusion":"审核结论（通过/需修改/不通过 + 理由）","riskLevel":"P0|P1|P2|P3"}
要求：只基于用户提供的 SQL 和表结构分析；信息不足时注明"需补充：…"，不要编造表字段。`,
  },

  regression_plan: {
    label: '生成回归清单',
    short: '从改动与历史风险生成范围',
    inputHint: '描述本次改动内容、涉及模块、版本号，以及已知的历史 Bug…',
    expectsJSON: true,
    fields: [
      { label: '变更范围', hint: '描述本次改了什么，至少 10 个字', test: (i) => len(i) >= 10 },
      { label: '版本或涉及模块', hint: '例如：v2.9.0、支付中心 / 订单同步', test: (i) => /(v?\d+\.\d+|版本|模块|页面|接口|功能)/i.test(i || '') },
    ],
    system: `你是资深测试工程师，负责制定回归测试范围。根据用户提供的变更内容和模块，生成回归测试清单。
${JSON_ONLY}
格式：{"items":[{"title":"回归项标题","priority":"P0|P1|P2|P3","type":"核心用例|历史Bug|关联功能","reason":"为什么要回归"}]}
要求：覆盖变更直接影响、历史易回归点、上下游关联功能；5-12 条，按优先级从高到低排列。`,
  },

  report: {
    label: '生成测试报告',
    short: '汇总多来源形成质量结论',
    inputHint: '填写报告标题、发布版本，并在右侧勾选要汇总的用例、Bug 分析、回归结果…',
    expectsJSON: false,
    fields: [
      { label: '报告标题', hint: '例如：V2.9.0 上线前回归测试报告', test: (_i, ctx) => len(ctx?.title) >= 4 },
      { label: '报告来源', hint: '至少勾选 1 条用例 / 分析 / 回归 / 知识记录作为报告来源', test: (_i, ctx) => (ctx?.sourcesCount || 0) > 0 },
    ],
    system: `你是测试负责人，负责输出统一的质量与上线结论报告。根据提供的用例、Bug 分析、日志/SQL 分析、回归结果、知识库条目，输出一份结构化的 Markdown 测试报告。
结构：
# 测试报告标题
## 一、概述
## 二、测试范围
## 三、用例与执行情况
## 四、缺陷与分析结论
## 五、回归测试结果
## 六、风险与遗留问题
## 七、上线结论
要求：只使用提供的来源数据，不要编造数字；缺失的内容写"暂无数据"；最后给出明确的上线结论（可上线 / 有条件上线 / 不可上线）及理由。只输出 Markdown 正文，不要代码块包裹。`,
  },
};

export function checkCompleteness(
  type: string,
  input: string,
  ctx: { title?: string; sourcesCount?: number } = {},
): CheckResult {
  const def = TASK_TYPES[type];
  if (!def) return { score: 0, items: [], missing: [] };
  const items = def.fields.map((f) => ({ label: f.label, hint: f.hint, ok: !!f.test(input || '', ctx) }));
  const okCount = items.filter((i) => i.ok).length;
  return {
    score: Math.round((okCount / items.length) * 100),
    items,
    missing: items.filter((i) => !i.ok).map(({ label, hint }) => ({ label, hint })),
  };
}

export function buildUserPrompt(
  type: string,
  p: { title?: string; nodePath?: string; risk?: string; input?: string },
): string {
  const def = TASK_TYPES[type];
  return [
    `任务类型：${def?.label ?? type}`,
    p.title ? `任务标题：${p.title}` : '',
    p.nodePath ? `所属模块：${p.nodePath}` : '',
    p.risk ? `风险等级：${p.risk}` : '',
    '上下文：',
    (p.input || '').trim() || '（无）',
  ].filter(Boolean).join('\n');
}
