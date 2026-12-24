// 模型调用：OpenAI 兼容协议 /v1/chat/completions
export interface LLMParams {
  baseUrl: string;
  apiKey?: string;
  model: string;
  system: string;
  user: string;
  temperature?: number;
  maxTokens?: number;
  timeoutMs?: number;
}

export interface AiClient {
  callLLM(p: LLMParams): Promise<string>;
  listModels(p: { baseUrl: string; apiKey?: string }): Promise<string[]>;
}

export async function callLLM({
  baseUrl,
  apiKey,
  model,
  system,
  user,
  temperature = 0.2,
  maxTokens = 8000,
  timeoutMs = 240000,
}: LLMParams): Promise<string> {
  if (!baseUrl) throw new Error('未配置 AI 接口地址（配置中心 → 大模型）');
  if (!model) throw new Error('未配置模型');
  const url = baseUrl.replace(/\/+$/, '') + '/v1/chat/completions';
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: user },
      ],
      temperature,
      max_tokens: maxTokens,
      stream: false,
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await res.text();
  if (!res.ok) {
    let detail = text.slice(0, 300);
    try { detail = JSON.stringify(JSON.parse(text)).slice(0, 300); } catch { /* keep raw */ }
    throw new Error(`AI 接口返回 ${res.status}：${detail}`);
  }
  let data: any;
  try { data = JSON.parse(text); } catch { throw new Error('AI 接口返回的不是 JSON'); }
  const content = data?.choices?.[0]?.message?.content;
  if (typeof content === 'string' && content.trim()) return content;
  if (Array.isArray(content)) {
    const joined = content.map((c: any) => (typeof c === 'string' ? c : c?.text || '')).join('');
    if (joined.trim()) return joined;
  }
  throw new Error('AI 返回内容为空');
}

export async function listModels({ baseUrl, apiKey }: { baseUrl: string; apiKey?: string }): Promise<string[]> {
  const url = baseUrl.replace(/\/+$/, '') + '/v1/models';
  const res = await fetch(url, {
    headers: apiKey ? { Authorization: `Bearer ${apiKey}` } : {},
    signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`模型列表接口返回 ${res.status}`);
  const data: any = await res.json();
  return (data?.data || []).map((m: any) => m.id).filter(Boolean).sort();
}

export const defaultAiClient: AiClient = { callLLM, listModels };

// 宽松解析模型返回的 JSON：兼容 ```json 代码块、前后多余文字
export function parseJSONLoose(text: string): unknown {
  const raw = String(text || '').trim();
  const stripped = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
  try { return JSON.parse(stripped); } catch { /* continue */ }
  for (const [open, close] of [['{', '}'], ['[', ']']] as const) {
    const s = stripped.indexOf(open);
    const e = stripped.lastIndexOf(close);
    if (s !== -1 && e > s) {
      try { return JSON.parse(stripped.slice(s, e + 1)); } catch { /* continue */ }
    }
  }
  throw new Error('模型返回的内容不是有效 JSON');
}
