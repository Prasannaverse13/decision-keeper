// Thin wrapper over Forge LLMs (@forge/llm). Calls are few and small: the
// keyword pre-filter runs first, inputs are truncated, outputs are strict JSON.
import { chat } from '@forge/llm';
import { truncate } from './text';

export const DEFAULT_MODEL = 'claude-haiku-5-5';

function contentToText(content: unknown): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) return content.map((p) => (p && typeof p === 'object' && 'text' in p ? String((p as { text: unknown }).text) : '')).join('');
  return '';
}

/** Pull the first JSON array/object out of a model reply (tolerates ```json fences and prose). */
export function parseJsonLoose<T>(raw: string): T | undefined {
  if (!raw) return undefined;
  const fenced = raw.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : raw;
  const start = body.search(/[[{]/);
  if (start < 0) return undefined;
  const open = body[start];
  const close = open === '[' ? ']' : '}';
  let depth = 0;
  let inStr = false;
  for (let i = start; i < body.length; i++) {
    const c = body[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) {
      try {
        return JSON.parse(body.slice(start, i + 1)) as T;
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

export interface LlmJsonResult<T> {
  ok: boolean;
  value?: T;
  error?: string;
}

export async function askJson<T>(system: string, user: string, model = DEFAULT_MODEL, maxTokens = 1200): Promise<LlmJsonResult<T>> {
  try {
    const res = await chat({
      model,
      max_completion_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: truncate(user, 14000) },
      ],
    });
    const text = contentToText(res.choices?.[0]?.message?.content);
    const value = parseJsonLoose<T>(text);
    if (value === undefined) return { ok: false, error: 'LLM reply was not valid JSON' };
    return { ok: true, value };
  } catch (err) {
    const e = err as { message?: string; context?: { responseText?: string } };
    console.warn('[decision-keeper] Forge LLM call failed, using keyword fallback:', e.context?.responseText || e.message);
    return { ok: false, error: e.message || 'LLM unavailable' };
  }
}

export async function askText(system: string, user: string, model = DEFAULT_MODEL, maxTokens = 700): Promise<string | undefined> {
  try {
    const res = await chat({
      model,
      max_completion_tokens: maxTokens,
      messages: [
        { role: 'system', content: system },
        { role: 'user', content: truncate(user, 12000) },
      ],
    });
    return contentToText(res.choices?.[0]?.message?.content).trim() || undefined;
  } catch (err) {
    console.warn('[decision-keeper] Forge LLM text call failed:', (err as Error).message);
    return undefined;
  }
}
