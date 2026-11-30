import { describe, expect, test } from 'bun:test';
import { textModel, WORKERS_TEXT_MODEL } from '../src/lib/server/text-model';

describe('the text model', () => {
	test('Workers AI answers by default, with its usage priced', async () => {
		const asked: { model: string; input: Record<string, unknown> }[] = [];
		const AI = { run: async (model: string, input: Record<string, unknown>) => { asked.push({ model, input }); return { response: 'A name', usage: { prompt_tokens: 1000, completion_tokens: 10 } }; } };
		const model = textModel({ AI })!;
		expect([model.provider, model.model]).toEqual(['workers-ai', WORKERS_TEXT_MODEL]);
		const answer = await model.complete('Be brief.', 'Name this.', { maxTokens: 50 });
		expect(answer).toMatchObject({ text: 'A name', input: 1000, output: 10 });
		expect(answer.usd).toBeGreaterThan(0);
		expect(asked[0].input.messages).toEqual([{ role: 'system', content: 'Be brief.' }, { role: 'user', content: 'Name this.' }]);
	});

	test('another Workers AI model can be named, and a keyed one without its key falls back', () => {
		const AI = { run: async () => ({}) };
		expect(textModel({ AI, VOICE_TEXT_MODEL: '@cf/openai/gpt-oss-20b' })?.model).toBe('@cf/openai/gpt-oss-20b');
		expect(textModel({ AI, VOICE_TEXT_MODEL: 'anthropic:claude-haiku-5-5' })?.provider).toBe('workers-ai');
		expect(textModel({})).toBeUndefined();
	});
});
