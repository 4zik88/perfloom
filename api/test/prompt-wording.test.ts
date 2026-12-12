import { describe, expect, it } from 'vitest';
import { buildMessages, PROMPT_VERSION, type AdviceInput } from '../src/llm/prompts/audit.v1.js';

describe('audit prompt wording', () => {
  const input = { stack: [], candidates: [] } as unknown as AdviceInput;

  it('tells the model to use metric names and plain ratings, not code identifiers', () => {
    const system = buildMessages(input)[0]?.content ?? '';
    expect(system).toContain('never by identifiers such as inp_ms or fcp_ms');
    expect(system).toContain('good, needs improvement or poor');
    expect(system).not.toContain('exactly as given');
  });

  it('shows how to write a rating inside a sentence', () => {
    const system = buildMessages(input)[0]?.content ?? '';
    expect(system).toContain('mobile INP needs improvement');
    expect(system).toContain('never "INP is needs improvement"');
  });

  it('has a version that changed with the wording, so old cached answers are not reused', () => {
    expect(PROMPT_VERSION).not.toBe('audit.v1');
  });
});
