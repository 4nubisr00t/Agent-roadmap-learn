import { describe, it, expect, vi, afterEach } from 'vitest';
import { AIService, PRESET_PROVIDERS } from '../../src/services/ai-service.js';

describe('Dynamic AI model fetching', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    delete process.env.DEFAULT_MODEL;
    delete process.env.AI_MODEL;
  });

  it('keeps PRESET_PROVIDERS free of hardcoded model lists and stale defaults', () => {
    expect(PRESET_PROVIDERS.length).toBeGreaterThan(0);
    for (const preset of PRESET_PROVIDERS) {
      expect(preset.models).toEqual([]);
      expect(preset.defaultModel).toBe('');
    }
  });

  it('does not force a hardcoded model ID when none is configured', () => {
    const ai = new AIService();
    const creds = ai.resolveCredentials({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
    });
    expect(creds.model).toBe('');

    process.env.DEFAULT_MODEL = 'env-configured-model';
    const envCreds = ai.resolveCredentials({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'sk-test',
    });
    expect(envCreds.model).toBe('env-configured-model');
  });

  it('parses, deduplicates, and sorts OpenAI-compatible /models responses', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          data: [
            { id: 'model-z' },
            { id: 'model-a' },
            { id: 'model-z' },
            { name: 'model-m' },
            { id: '' },
          ],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const ai = new AIService();
    const result = await ai.fetchModels({
      provider: 'openai',
      baseUrl: 'https://api.openai.com/v1',
      apiKey: 'sk-test',
    });

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    const [url, init] = fetchSpy.mock.calls[0];
    expect(url).toBe('https://api.openai.com/v1/models');
    expect((init?.headers as Record<string, string>)?.Authorization).toBe('Bearer sk-test');
    expect(init?.signal).toBeDefined();
    expect(result).toEqual({
      success: true,
      models: ['model-a', 'model-m', 'model-z'],
    });
  });

  it('supports Ollama /api/tags loopback endpoint and normalizes model names', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          models: [{ name: 'qwen2.5:7b' }, { name: 'llama3.3:latest' }, { name: 'qwen2.5:7b' }],
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } }
      )
    );

    const ai = new AIService();
    const result = await ai.fetchModels({
      provider: 'ollama',
      baseUrl: 'http://localhost:11434/v1',
    });

    expect(fetchSpy).toHaveBeenCalledWith(
      'http://localhost:11434/api/tags',
      expect.objectContaining({ method: 'GET' })
    );
    expect(result).toEqual({
      success: true,
      models: ['llama3.3:latest', 'qwen2.5:7b'],
    });
  });

  it('returns an explicit error on HTTP failure without falling back to hardcoded models', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValueOnce(
      new Response('unauthorized', { status: 401 })
    );

    const ai = new AIService();
    const result = await ai.fetchModels({
      provider: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: 'bad-key',
    });

    expect(result.success).toBe(false);
    expect(result.models).toEqual([]);
    expect(result.error).toContain('HTTP 401');
  });

  it('preserves SSRF validation for disallowed metadata URLs', async () => {
    const ai = new AIService();
    await expect(
      ai.fetchModels({
        provider: 'custom',
        baseUrl: 'http://169.254.169.254/latest/meta-data',
        apiKey: 'sk-test',
      })
    ).rejects.toThrow(/受限地址|禁止访问/);
  });
});
