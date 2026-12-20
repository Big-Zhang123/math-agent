import type { ProviderDef } from '../contracts';

export type ContentPart = { type: 'text'; text: string } | { type: 'image'; dataUrl: string };
export interface ChatMessage { role: 'system' | 'user' | 'assistant'; content: string | ContentPart[]; }
export interface ChatResult { ok: boolean; text: string; usage?: { input?: number; output?: number }; error?: AiError; }
export interface AiError { code: 'CORS' | 'HTTP' | 'TIMEOUT' | 'ABORT' | 'PARSE' | 'EMPTY'; status?: number; message: string; hint: string; }

const ERROR_HINT: Record<string, string> = {
  CORS: '浏览器没能连上该厂商的接口（可能是厂商不允许网页跨域、当前网络不通，或 Base URL 写错）。请核对 Base URL 后重试、换网络或换一家厂商。',
  TIMEOUT: '请求超时。网络可能不稳定，或该厂商响应太慢，请重试或换一家。',
  ABORT: '已取消本次请求。',
};

export function classifyError(e: unknown): AiError {
  const err = e as { name?: string; message?: string };
  if (err?.name === 'AbortError') return { code: 'ABORT', message: 'aborted', hint: ERROR_HINT.ABORT };
  if (err?.name === 'TimeoutError') return { code: 'TIMEOUT', message: 'timeout', hint: ERROR_HINT.TIMEOUT };
  if (e instanceof TypeError) return { code: 'CORS', message: err?.message || 'Failed to fetch', hint: ERROR_HINT.CORS };
  return { code: 'HTTP', message: err?.message || String(e), hint: '请求失败，请重试。' };
}

export function httpError(status: number): AiError {
  if (status === 401 || status === 403) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: 'API Key 无效或没有权限：请到设置里检查/更换 Key，或到厂商控制台确认该 Key 已启用。' };
  if (status === 402) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '余额/免费额度已用完：请到厂商控制台看剩余额度，或换一家有免费额度的厂商。' };
  if (status === 429) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '请求太频繁或免费额度今日用完（限速）：请稍后再试，或换一家厂商。' };
  if (status === 404) return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '模型名或接入点不存在：请到设置里刷新模型列表或核对模型名。' };
  return { code: 'HTTP', status, message: `HTTP ${status}`, hint: '厂商返回错误，请稍后重试。' };
}

function headersFor(p: ProviderDef, apiKey: string): Record<string, string> {
  const h: Record<string, string> = { 'Content-Type': 'application/json', ...(p.extraHeaders ?? {}) };
  if (p.protocol === 'anthropic') {
    h['x-api-key'] = apiKey;
    h['anthropic-version'] = h['anthropic-version'] ?? '2023-06-01';
    h['anthropic-dangerous-direct-browser-access'] = 'true';
  } else {
    h['Authorization'] = `Bearer ${apiKey}`;
  }
  return h;
}

function toOpenAIContent(content: string | ContentPart[]) {
  if (typeof content === 'string') return content;
  return content.map(part => part.type === 'text'
    ? { type: 'text', text: part.text }
    : { type: 'image_url', image_url: { url: part.dataUrl } });
}

function toAnthropicContent(content: string | ContentPart[]) {
  if (typeof content === 'string') return content;
  return content.map(part => {
    if (part.type === 'text') return { type: 'text', text: part.text };
    const m = /^data:([^;]+);base64,(.*)$/.exec(part.dataUrl);
    return m
      ? { type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } }
      : { type: 'text', text: '[图片无法解析]' };
  });
}

export interface ChatOpts {
  provider: ProviderDef; apiKey: string; baseUrl?: string; model: string;
  messages: ChatMessage[]; maxTokens?: number; temperature?: number;
  timeoutMs?: number; signal?: AbortSignal;
}

export async function chat(o: ChatOpts): Promise<ChatResult> {
  const base = (o.baseUrl || o.provider.baseUrl).replace(/\/+$/, '');
  const url = o.provider.protocol === 'anthropic' ? `${base}/messages` : `${base}/chat/completions`;
  let body: Record<string, unknown>;
  if (o.provider.protocol === 'anthropic') {
    const sys = o.messages.filter(m => m.role === 'system').map(m => typeof m.content === 'string' ? m.content : '').join('\n\n');
    body = {
      model: o.model, max_tokens: o.maxTokens ?? 4096, temperature: o.temperature ?? 0.2,
      system: sys || undefined,
      messages: o.messages.filter(m => m.role !== 'system').map(m => ({ role: m.role, content: toAnthropicContent(m.content) })),
    };
  } else {
    body = {
      model: o.model, stream: false, temperature: o.temperature ?? 0.2,
      max_tokens: o.maxTokens ?? 4096,
      messages: o.messages.map(m => ({ role: m.role, content: toOpenAIContent(m.content) })),
    };
  }

  const ctrl = new AbortController();
  const timeout = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), o.timeoutMs ?? 120000);
  const onAbort = () => ctrl.abort();
  o.signal?.addEventListener('abort', onAbort);
  try {
    const res = await fetch(url, { method: 'POST', headers: headersFor(o.provider, o.apiKey), body: JSON.stringify(body), signal: ctrl.signal });
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch { /* ignore */ }
      const e = httpError(res.status);
      if (detail) e.message += ` — ${detail}`;
      return { ok: false, text: '', error: e };
    }
    const data = await res.json();
    let text = '';
    let usage: ChatResult['usage'];
    if (o.provider.protocol === 'anthropic') {
      text = (data.content ?? []).filter((b: { type: string }) => b.type === 'text').map((b: { text: string }) => b.text).join('');
      usage = { input: data.usage?.input_tokens, output: data.usage?.output_tokens };
    } else {
      const msg = data.choices?.[0]?.message;
      if (typeof msg?.content === 'string') text = msg.content;
      else if (Array.isArray(msg?.content)) text = msg.content.map((p: { text?: string }) => p.text ?? '').join('');
      usage = { input: data.usage?.prompt_tokens, output: data.usage?.completion_tokens };
    }
    if (!text.trim()) return { ok: false, text: '', error: { code: 'EMPTY', message: 'empty response', hint: '厂商返回了空内容，请重试或换一个模型。' } };
    return { ok: true, text, usage };
  } catch (e) {
    return { ok: false, text: '', error: classifyError(e) };
  } finally {
    clearTimeout(timeout);
    o.signal?.removeEventListener('abort', onAbort);
  }
}

export async function listModels(provider: ProviderDef, apiKey: string, baseUrl?: string): Promise<{ ok: boolean; models: string[]; error?: AiError }> {
  const base = (baseUrl || provider.baseUrl).replace(/\/+$/, '');
  const path = provider.modelsEndpoint ?? '/models';
  const url = `${base}${path.startsWith('/') ? path : '/' + path}`;
  try {
    const res = await fetch(url, { method: 'GET', headers: headersFor(provider, apiKey) });
    if (!res.ok) return { ok: false, models: [], error: httpError(res.status) };
    const data = await res.json();
    const arr: Array<{ id?: string; name?: string }> = data.data ?? data.models ?? [];
    const models = arr.map(x => x.id ?? x.name ?? '').filter(Boolean);
    return { ok: true, models };
  } catch (e) {
    return { ok: false, models: [], error: classifyError(e) };
  }
}

export async function probeText(provider: ProviderDef, apiKey: string, model: string, baseUrl?: string, timeoutMs = 15000): Promise<{ ok: true; ms: number } | { ok: false; error: AiError }> {
  const t0 = performance.now();
  const r = await chat({
    provider, apiKey, baseUrl, model, timeoutMs, maxTokens: 8, messages: [
      { role: 'system', content: '你是连通性测试助手。' },
      { role: 'user', content: '只回复两个字：正常' },
    ],
  });
  const ms = Math.round(performance.now() - t0);
  if (r.ok) return { ok: true, ms };
  return { ok: false, error: r.error! };
}
