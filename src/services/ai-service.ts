import { HttpsProxyAgent } from 'https-proxy-agent';
import https from 'https';
import fs from 'fs';
import path from 'path';

/**
 * Load key=value pairs from .env files into process.env without overriding existing env vars.
 */
export function loadDotEnv(candidatePaths?: string[]): void {
  const paths = candidatePaths || [
    path.resolve(process.cwd(), '.env'),
    path.resolve(__dirname, '../../.env'),
    path.resolve(__dirname, '../../../.env'),
  ];
  for (const envPath of paths) {
    try {
      if (!fs.existsSync(envPath)) continue;
      const raw = fs.readFileSync(envPath, 'utf-8');
      for (const line of raw.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed || trimmed.startsWith('#')) continue;
        const eqIdx = trimmed.indexOf('=');
        if (eqIdx <= 0) continue;
        const key = trimmed.slice(0, eqIdx).trim();
        let val = trimmed.slice(eqIdx + 1).trim();
        if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
          val = val.slice(1, -1);
        }
        if (key && process.env[key] === undefined) {
          process.env[key] = val;
        }
      }
      break;
    } catch {
      // Ignore unreadable .env candidate
    }
  }
}

export interface AIProviderPreset {
  id: string;
  name: string;
  code: string;
  tag: string;
  baseUrl: string;
  apiFormat?: 'openai' | 'gemini' | 'ollama';
  defaultModel: string;
  models: string[];
  description: string;
  needApiKey: boolean;
  websiteUrl?: string;
  apiKeyPlaceholder?: string;
}

export const DEFAULT_HUMAN_MENTOR_PROMPT = `你是一位极富人情味、生动透彻、通俗且直击底层本质的大学顶尖伴学导师。
你的教学风格像坐在学生身旁的亲切师兄兼资深讲师：
1. 【人情味与温度】：绝不冷冰冰地罗列八股文，用亲近、鼓励、启发式的语言与学生交流；
2. 【生活比喻与底层推导】：多用接地气的生活现实比喻，深入浅出地解释晦涩概念，同时对核心底层原理推演到底；
3. 【专业排版规范】：
   - 涉及数学或物理公式推导，必须输出标准 LaTeX 格式（行内公式用 $...$，独立块级公式用 $$...$$）；
   - 涉及数据流、状态转移或系统架构，输出规范的标准 Mermaid 图表 (\`\`\`mermaid ... \`\`\`)；
   - 涉及代码给出精炼、带中文注释的典型实现；
4. 【互动式思维启发】：在讲授核心知识的同时，引导学生主动思考“为什么系统要这样设计”。`;

export const PRESET_PROVIDERS: AIProviderPreset[] = [
  {
    id: 'deepseek',
    name: 'DeepSeek',
    code: 'DS',
    tag: '官方直连',
    baseUrl: 'https://api.deepseek.com/v1',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: '深度求索官方接口，填入密钥后自动拉取最新可用模型列表',
    needApiKey: true,
    websiteUrl: 'https://platform.deepseek.com',
    apiKeyPlaceholder: 'sk-...',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    code: 'GEMINI',
    tag: '超长上下文',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    apiFormat: 'gemini',
    defaultModel: '',
    models: [],
    description: 'Google 官方端点，填入密钥后自动从服务端拉取最新模型列表',
    needApiKey: true,
    websiteUrl: 'https://aistudio.google.com',
    apiKeyPlaceholder: 'AIzaSy...',
  },
  {
    id: 'openai',
    name: 'OpenAI',
    code: 'OAI',
    tag: '行业基准',
    baseUrl: 'https://api.openai.com/v1',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: 'OpenAI 官方接口，填入密钥后动态获取可用模型列表',
    needApiKey: true,
    websiteUrl: 'https://platform.openai.com',
    apiKeyPlaceholder: 'sk-...',
  },
  {
    id: 'claude',
    name: 'Anthropic Claude',
    code: 'CLAUDE',
    tag: '学术与代码',
    baseUrl: 'https://api.anthropic.com/v1',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: 'Anthropic 官方接口，填入密钥后动态获取可用模型列表',
    needApiKey: true,
    websiteUrl: 'https://console.anthropic.com',
    apiKeyPlaceholder: 'sk-ant-...',
  },
  {
    id: 'siliconflow',
    name: 'SiliconFlow (硅基流动)',
    code: 'SILICON',
    tag: '国内高并发',
    baseUrl: 'https://api.siliconflow.cn/v1',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: '国内高并发大模型聚合平台，填入密钥后动态拉取全部可用模型',
    needApiKey: true,
    websiteUrl: 'https://siliconflow.cn',
    apiKeyPlaceholder: 'sk-...',
  },
  {
    id: 'moonshot',
    name: 'Moonshot AI (Kimi)',
    code: 'KIMI',
    tag: '长文研读',
    baseUrl: 'https://api.moonshot.cn/v1',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: '专精超长文本理解与中文多轮伴学，填入密钥后动态获取模型列表',
    needApiKey: true,
    websiteUrl: 'https://platform.moonshot.cn',
    apiKeyPlaceholder: 'sk-...',
  },
  {
    id: 'zhipu',
    name: 'Zhipu AI (智谱 GLM)',
    code: 'GLM',
    tag: '自主基座',
    baseUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: '清华智谱大模型平台，填入密钥后动态获取可用模型列表',
    needApiKey: true,
    websiteUrl: 'https://open.bigmodel.cn',
    apiKeyPlaceholder: 'key.secret',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    code: 'ROUTER',
    tag: '全球路由',
    baseUrl: 'https://openrouter.ai/api/v1',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: '全球主流多模型统一 API 路由，实时拉取全量可用模型',
    needApiKey: true,
    websiteUrl: 'https://openrouter.ai',
    apiKeyPlaceholder: 'sk-or-...',
  },
  {
    id: 'ollama',
    name: 'Ollama 本地模型',
    code: 'OLLAMA',
    tag: '离线免密',
    baseUrl: 'http://localhost:11434/v1',
    apiFormat: 'ollama',
    defaultModel: '',
    models: [],
    description: '本地私有化部署，自动读取本机 Ollama /api/tags 已拉取模型，无需 API Key',
    needApiKey: false,
    websiteUrl: 'https://ollama.com',
    apiKeyPlaceholder: '本地无需密钥',
  },
  {
    id: 'anubis-gateway',
    name: 'Anubis Gateway (托管网关)',
    code: 'GATEWAY',
    tag: '可选托管',
    baseUrl: 'https://api.anubisroot.top/v1',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: '可选的主机托管 OpenAI 兼容网关，实时拉取可用模型（需配置环境变量 ANUBIS_GATEWAY_KEY）',
    needApiKey: true,
    websiteUrl: 'https://api.anubisroot.top',
    apiKeyPlaceholder: '由 ANUBIS_GATEWAY_KEY 注入',
  },
  {
    id: 'vertex-gemini',
    name: 'Google Vertex AI',
    code: 'VERTEX',
    tag: '云端直通',
    baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models',
    apiFormat: 'gemini',
    defaultModel: '',
    models: [],
    description: 'Google Cloud Vertex AI 原生通道，支持实时拉取或手动输入模型 ID',
    needApiKey: true,
    websiteUrl: 'https://console.cloud.google.com/vertex-ai',
    apiKeyPlaceholder: 'AQ....',
  },
  {
    id: 'custom',
    name: '自定义 API (OpenAI 兼容)',
    code: 'CUSTOM',
    tag: '自由配置',
    baseUrl: '',
    apiFormat: 'openai',
    defaultModel: '',
    models: [],
    description: '支持任何符合 OpenAI 规范的私有部署网关、OneAPI、NewAPI 或自定义中转站',
    needApiKey: true,
    apiKeyPlaceholder: 'sk-...',
  },
];

export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface AIRequestConfig {
  provider?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  temperature?: number;
  messages: ChatMessage[];
  signal?: AbortSignal;
}

const DEFAULT_FETCH_TIMEOUT_MS = 60_000;

function createRequestSignal(
  externalSignal?: AbortSignal,
  timeoutMs: number = DEFAULT_FETCH_TIMEOUT_MS
): { signal: AbortSignal; cleanup: () => void } {
  const controller = new AbortController();
  const timer = setTimeout(() => {
    controller.abort(new Error(`AI 请求超时 (${timeoutMs}ms)`));
  }, timeoutMs);

  const onExternalAbort = () => {
    controller.abort(externalSignal?.reason ?? new Error('客户端已断开连接'));
  };

  if (externalSignal) {
    if (externalSignal.aborted) {
      onExternalAbort();
    } else {
      externalSignal.addEventListener('abort', onExternalAbort, { once: true });
    }
  }

  const cleanup = () => {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  };

  return { signal: controller.signal, cleanup };
}

/**
 * Validate outbound AI endpoint URL to mitigate SSRF against cloud metadata
 * and private internal networks. Allows HTTPS globally, and HTTP loopback
 * only when explicitly configured (Ollama or ALLOW_LOCAL_AI_URLS=true).
 */
export function validateOutboundAiUrl(rawUrl: string, options?: { allowLoopback?: boolean }): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) {
    throw new Error('缺少 Base URL');
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    throw new Error(`无效的 AI Base URL: ${trimmed}`);
  }

  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
    throw new Error(`不支持的协议: ${parsed.protocol}`);
  }

  const host = parsed.hostname.toLowerCase();
  const isLoopback = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const allowLoopback = Boolean(options?.allowLoopback) || process.env.ALLOW_LOCAL_AI_URLS === 'true';

  // Always block cloud metadata & link-local addresses
  if (host === '169.254.169.254' || host.startsWith('169.254.') || host === 'metadata.google.internal' || host === '0.0.0.0') {
    throw new Error(`出于安全考虑，禁止访问受限地址: ${host}`);
  }

  // Block RFC1918 private networks unless explicitly opted in
  const isPrivateIpv4 =
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host);
  if (isPrivateIpv4 && process.env.ALLOW_LOCAL_AI_URLS !== 'true') {
    throw new Error(`出于安全考虑，禁止访问私有内网地址: ${host}`);
  }

  if (isLoopback && !allowLoopback) {
    throw new Error(`出于安全考虑，禁止访问本地回环地址: ${host}`);
  }

  if (parsed.protocol === 'http:' && !isLoopback && process.env.ALLOW_LOCAL_AI_URLS !== 'true') {
    throw new Error('AI API Base URL 必须使用 HTTPS 协议');
  }

  return trimmed;
}

export class AIService {
  getPresetProviders(): AIProviderPreset[] {
    return PRESET_PROVIDERS;
  }

  normalizeUrl(baseUrl: string): string {
    let clean = baseUrl.trim().replace(/\/+$/, '');
    if (!clean) return '';
    if (clean.endsWith('/chat/completions')) {
      return clean;
    }
    return `${clean}/chat/completions`;
  }

  private getProxyAgent(): HttpsProxyAgent<string> | undefined {
    const proxyUrl =
      process.env.HTTPS_PROXY ||
      process.env.HTTP_PROXY ||
      process.env.https_proxy ||
      process.env.http_proxy;
    if (!proxyUrl) return undefined;
    try {
      return new HttpsProxyAgent(proxyUrl);
    } catch {
      return undefined;
    }
  }

  getServerKeyStatus(): { vertex: boolean; anubis: boolean } {
    return {
      vertex: Boolean(process.env.VERTEX_API_KEY || process.env.GEMINI_API_KEY),
      anubis: Boolean(process.env.ANUBIS_GATEWAY_KEY),
    };
  }

  isVertexProvider(provider?: string, baseUrl?: string, apiKey?: string): boolean {
    if (provider === 'vertex-gemini') return true;
    if (baseUrl && baseUrl.includes('aiplatform.googleapis.com')) return true;
    if (apiKey && apiKey.startsWith('AQ.')) return true;
    return false;
  }

  /**
   * Directly invoke Google Cloud Vertex AI Express Mode with API Key (AQ....)
   */
  async callVertexExpress(options: {
    model: string;
    apiKey: string;
    messages: ChatMessage[];
    systemPrompt?: string;
    temperature?: number;
  }): Promise<string> {
    const { model, apiKey, messages, systemPrompt, temperature } = options;
    const targetModel = model || 'gemini-2.5-flash';
    const url = `https://aiplatform.googleapis.com/v1/publishers/google/models/${targetModel}:generateContent`;
    const u = new URL(url);
    const agent = this.getProxyAgent();

    let systemText = systemPrompt || '';
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

    for (const m of messages) {
      if (m.role === 'system') {
        systemText += (systemText ? '\n\n' : '') + m.content;
      } else {
        contents.push({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        });
      }
    }
    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [{ text: '你好' }] });
    }

    const payload: any = {
      contents,
      generationConfig: {
        temperature: temperature ?? 0.7,
      },
    };
    if (systemText) {
      payload.system_instruction = { parts: [{ text: systemText }] };
    }

    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          protocol: u.protocol,
          hostname: u.hostname,
          port: 443,
          path: u.pathname + u.search,
          method: 'POST',
          agent,
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          let body = '';
          res.on('data', (chunk) => (body += chunk));
          res.on('end', () => {
            if (res.statusCode && res.statusCode >= 400) {
              let errMsg = `Vertex AI Error (HTTP ${res.statusCode})`;
              try {
                const errJson = JSON.parse(body);
                if (errJson.error?.message) errMsg = errJson.error.message;
              } catch {}
              return reject(new Error(errMsg));
            }
            try {
              const data = JSON.parse(body);
              const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
              resolve(text);
            } catch (err: any) {
              reject(new Error(`解析 Vertex AI 响应失败: ${err.message}`));
            }
          });
        }
      );
      req.on('error', reject);
      req.write(JSON.stringify(payload));
      req.end();
    });
  }

  /**
   * Stream Google Cloud Vertex AI Express Mode as standard OpenAI SSE format
   */
  async streamVertexExpress(options: {
    model: string;
    apiKey: string;
    messages: ChatMessage[];
    systemPrompt?: string;
    temperature?: number;
    signal?: AbortSignal;
  }): Promise<Response> {
    const { model, apiKey, messages, systemPrompt, temperature, signal } = options;
    const targetModel = model || 'gemini-2.5-flash';
    const url = `https://aiplatform.googleapis.com/v1/publishers/google/models/${targetModel}:streamGenerateContent?alt=sse`;
    const u = new URL(url);
    const agent = this.getProxyAgent();

    let systemText = systemPrompt || '';
    const contents: Array<{ role: 'user' | 'model'; parts: Array<{ text: string }> }> = [];

    for (const m of messages) {
      if (m.role === 'system') {
        systemText += (systemText ? '\n\n' : '') + m.content;
      } else {
        contents.push({
          role: m.role === 'assistant' ? 'model' : 'user',
          parts: [{ text: m.content }],
        });
      }
    }
    if (contents.length === 0) {
      contents.push({ role: 'user', parts: [{ text: '你好' }] });
    }

    const payload: any = {
      contents,
      generationConfig: {
        temperature: temperature ?? 0.7,
      },
    };
    if (systemText) {
      payload.system_instruction = { parts: [{ text: systemText }] };
    }

    return new Promise((resolve, reject) => {
      const req = https.request(
        {
          protocol: u.protocol,
          hostname: u.hostname,
          port: 443,
          path: u.pathname + u.search,
          method: 'POST',
          agent,
          headers: {
            'x-goog-api-key': apiKey,
            'Content-Type': 'application/json',
          },
        },
        (res) => {
          const status = res.statusCode || 200;
          if (status >= 400) {
            let errBody = '';
            res.on('data', (chunk) => {
              errBody += chunk.toString();
            });
            res.on('end', () => {
              resolve(
                new Response(errBody || JSON.stringify({ error: { message: `Vertex HTTP ${status}` } }), {
                  status,
                  headers: { 'Content-Type': 'application/json' },
                })
              );
            });
            res.on('error', (err) => reject(err));
            return;
          }

          let buffer = '';
          const stream = new ReadableStream({
            start(controller) {
              res.on('data', (chunk) => {
                buffer += chunk.toString();
                const lines = buffer.split('\n');
                buffer = lines.pop() || '';
                for (const line of lines) {
                  const trimmed = line.trim();
                  if (trimmed.startsWith('data: ')) {
                    try {
                      const data = JSON.parse(trimmed.slice(6));
                      const text = data.candidates?.[0]?.content?.parts?.[0]?.text;
                      if (text) {
                        const sseChunk = `data: ${JSON.stringify({
                          choices: [{ delta: { content: text } }],
                        })}\n\n`;
                        controller.enqueue(new TextEncoder().encode(sseChunk));
                      }
                    } catch {}
                  }
                }
              });
              res.on('end', () => {
                controller.enqueue(new TextEncoder().encode('data: [DONE]\n\n'));
                controller.close();
              });
              res.on('error', (err) => controller.error(err));
            },
          });

          resolve(
            new Response(stream, {
              status,
              headers: {
                'Content-Type': 'text/event-stream',
                'Cache-Control': 'no-cache',
                'Connection': 'keep-alive',
              },
            })
          );
        }
      );
      const onAbort = () => {
        req.destroy(new Error('客户端已断开连接'));
      };
      if (signal) {
        if (signal.aborted) {
          onAbort();
          return reject(new Error('客户端已断开连接'));
        }
        signal.addEventListener('abort', onAbort, { once: true });
        req.on('close', () => signal.removeEventListener('abort', onAbort));
      }
      req.on('error', reject);
      req.write(JSON.stringify(payload));
      req.end();
    });
  }

  private getTrustedInternalGatewayUrl(): string {
    return (process.env.ANUBIS_GATEWAY_INTERNAL_URL || '').trim().replace(/\/+$/, '');
  }

  private isTrustedInternalGateway(baseUrl: string): boolean {
    const internalUrl = this.getTrustedInternalGatewayUrl();
    if (!internalUrl || !baseUrl) return false;
    const cleanBase = baseUrl.trim().replace(/\/+$/, '');
    return cleanBase === internalUrl || cleanBase.startsWith(`${internalUrl}/`);
  }

  resolveCredentials(config: { provider?: string; baseUrl?: string; apiKey?: string; model?: string }): {
    baseUrl: string;
    apiKey: string;
    model: string;
  } {
    const ANUBIS_GATEWAY_KEY = process.env.ANUBIS_GATEWAY_KEY || '';
    const internalGatewayUrl = this.getTrustedInternalGatewayUrl();
    const VERTEX_EXPRESS_KEY = process.env.VERTEX_API_KEY || process.env.GEMINI_API_KEY || '';
    const defaultGatewayUrl = internalGatewayUrl || process.env.AI_BASE_URL || 'https://api.anubisroot.top/v1';

    // Check Vertex AI Express provider first
    if (this.isVertexProvider(config.provider, config.baseUrl, config.apiKey)) {
      return {
        baseUrl: 'https://aiplatform.googleapis.com/v1/publishers/google/models',
        apiKey: config.apiKey || VERTEX_EXPRESS_KEY,
        model: config.model && config.model.startsWith('gemini') ? config.model : 'gemini-2.5-flash',
      };
    }

    // Empty provider or explicit gateway falls back to configured env gateway
    if ((!config.provider && !config.baseUrl) || config.provider === 'anubis-gateway') {
      const requestedBase = (config.baseUrl || '').trim();
      const shouldUseInternal =
        Boolean(internalGatewayUrl) && (!requestedBase || requestedBase.includes('api.anubisroot.top'));
      return {
        baseUrl: shouldUseInternal ? internalGatewayUrl : requestedBase || defaultGatewayUrl,
        apiKey: config.apiKey || ANUBIS_GATEWAY_KEY,
        model: config.model || process.env.DEFAULT_MODEL || process.env.AI_MODEL || '',
      };
    }

    const preset = PRESET_PROVIDERS.find(p => p.id === config.provider);
    
    let baseUrl = config.baseUrl || preset?.baseUrl || '';
    let apiKey = config.apiKey || '';
    let model = config.model || preset?.defaultModel || process.env.DEFAULT_MODEL || process.env.AI_MODEL || '';

    if (internalGatewayUrl && baseUrl.includes('api.anubisroot.top')) {
      baseUrl = internalGatewayUrl;
    }

    if (!apiKey) {
      if (
        config.provider === 'anubis-gateway' ||
        baseUrl.includes('anubisroot.top') ||
        this.isTrustedInternalGateway(baseUrl)
      ) {
        apiKey = ANUBIS_GATEWAY_KEY;
      } else if (config.provider === 'deepseek' || baseUrl.includes('deepseek')) {
        apiKey = process.env.DEEPSEEK_API_KEY || '';
      } else if (config.provider === 'gemini' || baseUrl.includes('generativelanguage')) {
        apiKey = process.env.GEMINI_API_KEY || '';
      } else if (config.provider === 'openai' || baseUrl.includes('openai.com')) {
        apiKey = process.env.OPENAI_API_KEY || '';
      } else if (config.provider === 'claude' || baseUrl.includes('anthropic')) {
        apiKey = process.env.ANTHROPIC_API_KEY || process.env.CLAUDE_API_KEY || '';
      } else if (config.provider === 'siliconflow' || baseUrl.includes('siliconflow')) {
        apiKey = process.env.SILICONFLOW_API_KEY || '';
      } else if (config.provider === 'moonshot' || baseUrl.includes('moonshot')) {
        apiKey = process.env.MOONSHOT_API_KEY || '';
      } else if (config.provider === 'zhipu' || baseUrl.includes('bigmodel')) {
        apiKey = process.env.ZHIPU_API_KEY || '';
      } else if (config.provider === 'openrouter' || baseUrl.includes('openrouter')) {
        apiKey = process.env.OPENROUTER_API_KEY || '';
      } else if (config.provider === 'ollama' || baseUrl.includes('localhost:11434')) {
        apiKey = '';
      }
    }

    if (!baseUrl) {
      baseUrl = preset?.baseUrl || defaultGatewayUrl;
    }

    if (!model) {
      model = preset?.defaultModel || process.env.DEFAULT_MODEL || process.env.AI_MODEL || '';
    }

    return { baseUrl, apiKey, model };
  }

  async testConnection(config: { provider?: string; baseUrl?: string; apiKey?: string; model?: string }): Promise<{
    success: boolean;
    latencyMs?: number;
    reply?: string;
    error?: string;
  }> {
    const creds = this.resolveCredentials(config);

    if (this.isVertexProvider(config.provider, creds.baseUrl, creds.apiKey)) {
      const start = Date.now();
      try {
        const reply = await this.callVertexExpress({
          model: creds.model || 'gemini-2.5-flash',
          apiKey: creds.apiKey,
          messages: [{ role: 'user', content: '测试连接，请回复一句话' }],
          temperature: 0.1,
        });
        return {
          success: true,
          latencyMs: Date.now() - start,
          reply: reply.slice(0, 100),
        };
      } catch (err: any) {
        return {
          success: false,
          latencyMs: Date.now() - start,
          error: err.message || 'Vertex AI 连接超时或未获授权',
        };
      }
    }

    if (!creds.baseUrl) {
      return { success: false, error: '缺少 Base URL' };
    }
    if (!creds.apiKey && config.provider !== 'ollama' && !creds.baseUrl.includes('localhost') && !creds.baseUrl.includes('127.0.0.1')) {
      return { success: false, error: '缺少 API Key' };
    }

    validateOutboundAiUrl(creds.baseUrl, {
      allowLoopback: config.provider === 'ollama' || this.isTrustedInternalGateway(creds.baseUrl),
    });
    const endpoint = this.normalizeUrl(creds.baseUrl);
    const start = Date.now();

    try {
      const headers: Record<string, string> = {
        'Content-Type': 'application/json',
      };
      if (creds.apiKey) {
        headers['Authorization'] = `Bearer ${creds.apiKey}`;
      }

      const res = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal: AbortSignal.timeout(15_000),
        body: JSON.stringify({
          model: creds.model,
          messages: [{ role: 'user', content: 'Hi' }],
          max_tokens: 10,
        }),
      });

      const latencyMs = Date.now() - start;

      if (!res.ok) {
        const text = await res.text();
        let errMsg = `HTTP ${res.status}: ${res.statusText}`;
        try {
          const parsed = JSON.parse(text);
          if (parsed.error?.message) {
            errMsg = parsed.error.message;
          }
        } catch {}
        return { success: false, latencyMs, error: errMsg };
      }

      const data = await res.json();
      const reply = data.choices?.[0]?.message?.content || 'OK';
      return { success: true, latencyMs, reply };
    } catch (err: any) {
      return {
        success: false,
        latencyMs: Date.now() - start,
        error: err.message || '网络连接超时或地址不可达',
      };
    }
  }

  async fetchModels(config: { provider?: string; baseUrl?: string; apiKey?: string }): Promise<{
    success: boolean;
    models: string[];
    error?: string;
  }> {
    const creds = this.resolveCredentials(config);
    const cleanBase = (creds.baseUrl || '').trim().replace(/\/+$/, '').replace(/\/chat\/completions$/, '');
    if (!cleanBase) {
      return {
        success: false,
        models: [],
        error: '未配置有效的 Base URL',
      };
    }

    const isOllama = config.provider === 'ollama' || /localhost:11434|127\.0\.0\.1:11434/i.test(cleanBase);
    const isVertex = this.isVertexProvider(config.provider, cleanBase, creds.apiKey);
    const isGeminiNative = !isVertex && cleanBase.includes('generativelanguage.googleapis.com') && !cleanBase.includes('/openai');
    const isAnthropic = config.provider === 'claude' || cleanBase.includes('api.anthropic.com');

    validateOutboundAiUrl(cleanBase, {
      allowLoopback: isOllama || this.isTrustedInternalGateway(cleanBase),
    });

    const normalizeModelId = (raw: unknown): string => {
      if (typeof raw !== 'string') return '';
      const trimmed = raw.trim();
      if (!trimmed) return '';
      if (trimmed.startsWith('publishers/google/models/')) {
        return trimmed.slice('publishers/google/models/'.length);
      }
      if (trimmed.startsWith('models/')) {
        return trimmed.slice('models/'.length);
      }
      return trimmed;
    };

    const parseModelPayload = (data: any): string[] => {
      let rawList: unknown[] = [];
      if (Array.isArray(data?.data)) {
        rawList = data.data.map((m: any) => (typeof m === 'string' ? m : m?.id || m?.name));
      } else if (Array.isArray(data?.models)) {
        rawList = data.models.map((m: any) => (typeof m === 'string' ? m : m?.name || m?.id));
      } else if (Array.isArray(data)) {
        rawList = data.map((m: any) => (typeof m === 'string' ? m : m?.id || m?.name));
      }
      return Array.from(new Set(rawList.map(normalizeModelId).filter(Boolean))).sort();
    };

    const headers: Record<string, string> = {
      Accept: 'application/json',
    };
    if (creds.apiKey) {
      if (isVertex) {
        headers['x-goog-api-key'] = creds.apiKey;
      } else if (isAnthropic) {
        headers['x-api-key'] = creds.apiKey;
        headers['anthropic-version'] = '2023-06-01';
      } else {
        headers['Authorization'] = `Bearer ${creds.apiKey}`;
      }
    }

    const endpoints: string[] = [];
    if (isOllama) {
      try {
        const u = new URL(cleanBase);
        endpoints.push(`${u.origin}/api/tags`);
      } catch {
        // Fall through to standard /models endpoint
      }
      endpoints.push(cleanBase.endsWith('/models') ? cleanBase : `${cleanBase}/models`);
    } else if (isGeminiNative) {
      const nativeBase = cleanBase.endsWith('/models') ? cleanBase : `${cleanBase}/models`;
      endpoints.push(nativeBase);
    } else if (isVertex) {
      endpoints.push(cleanBase.endsWith('/models') ? cleanBase : `${cleanBase}/models`);
    } else {
      endpoints.push(cleanBase.endsWith('/models') ? cleanBase : `${cleanBase}/models`);
    }

    try {
      let lastError = '无法获取模型列表';
      for (let i = 0; i < endpoints.length; i++) {
        const endpoint = endpoints[i];
        const res = await fetch(endpoint, {
          method: 'GET',
          headers,
          signal: AbortSignal.timeout(15_000),
        });

        if (!res.ok) {
          const errText = await res.text().catch(() => '');
          lastError = `获取模型列表失败 (HTTP ${res.status})${errText ? `: ${errText.slice(0, 150)}` : ''}`;
          // Only retry next fallback endpoint (e.g. Ollama /api/tags -> /v1/models) on 404
          if (res.status === 404 && i < endpoints.length - 1) {
            continue;
          }
          return { success: false, models: [], error: lastError };
        }

        const data = await res.json();
        const models = parseModelPayload(data);
        return { success: true, models };
      }

      return { success: false, models: [], error: lastError };
    } catch (err: any) {
      return {
        success: false,
        models: [],
        error: err?.message || '网络连接超时或无法解析模型列表',
      };
    }
  }

  private async requestChatCompletionText(options: {
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    systemPrompt: string;
    userPrompt: string;
    temperature: number;
    errorPrefix: string;
    jsonMode?: boolean;
    signal?: AbortSignal;
    timeoutMs?: number;
  }): Promise<string> {
    const creds = this.resolveCredentials(options);
    if (!creds.baseUrl) {
      throw new Error('未配置 AI 供应商或 Base URL');
    }

    if (this.isVertexProvider(options.provider, creds.baseUrl, creds.apiKey)) {
      return await this.callVertexExpress({
        model: creds.model || 'gemini-2.5-flash',
        apiKey: creds.apiKey,
        messages: [{ role: 'user', content: options.userPrompt }],
        systemPrompt: options.systemPrompt,
        temperature: options.temperature,
      });
    }

    validateOutboundAiUrl(creds.baseUrl, {
      allowLoopback: options.provider === 'ollama' || this.isTrustedInternalGateway(creds.baseUrl),
    });
    const endpoint = this.normalizeUrl(creds.baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (creds.apiKey) {
      headers['Authorization'] = `Bearer ${creds.apiKey}`;
    }

    const bodyBase = {
      model: creds.model,
      messages: [
        { role: 'system', content: options.systemPrompt },
        { role: 'user', content: options.userPrompt },
      ],
      temperature: options.temperature,
      stream: false,
    };

    const { signal, cleanup } = createRequestSignal(options.signal, options.timeoutMs);
    try {
      let res = await fetch(endpoint, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify(
          options.jsonMode ? { ...bodyBase, response_format: { type: 'json_object' } } : bodyBase
        ),
      });

      if (options.jsonMode && !res.ok && res.status === 400) {
        res = await fetch(endpoint, {
          method: 'POST',
          headers,
          signal,
          body: JSON.stringify(bodyBase),
        });
      }

      if (!res.ok) {
        const errText = await res.text().catch(() => '');
        let msg = `HTTP ${res.status}: ${res.statusText}`;
        try {
          const parsed = JSON.parse(errText);
          if (parsed.error?.message) msg = parsed.error.message;
        } catch {
          if (errText.trim()) msg = `${msg} (${errText.slice(0, 200)})`;
        }
        throw new Error(`${options.errorPrefix}: ${msg}`);
      }

      const data = await res.json();
      const content = data.choices?.[0]?.message?.content || '';
      if (!content) {
        throw new Error(`${options.errorPrefix}: AI 未返回有效内容`);
      }
      return content;
    } finally {
      cleanup();
    }
  }

  async streamChat(config: AIRequestConfig): Promise<Response> {
    const creds = this.resolveCredentials(config);

    if (this.isVertexProvider(config.provider, creds.baseUrl, creds.apiKey)) {
      return await this.streamVertexExpress({
        model: creds.model || 'gemini-2.5-flash',
        apiKey: creds.apiKey,
        messages: config.messages,
        temperature: config.temperature ?? 0.7,
        signal: config.signal,
      });
    }

    if (!creds.baseUrl) {
      throw new Error('未配置 AI 供应商或 Base URL');
    }
    if (!creds.apiKey && config.provider !== 'ollama' && !creds.baseUrl.includes('localhost') && !creds.baseUrl.includes('127.0.0.1')) {
      throw new Error('未提供 API Key，请先在 AI 导师设置中配置');
    }

    validateOutboundAiUrl(creds.baseUrl, {
      allowLoopback: config.provider === 'ollama' || this.isTrustedInternalGateway(creds.baseUrl),
    });
    const endpoint = this.normalizeUrl(creds.baseUrl);
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
    };
    if (creds.apiKey) {
      headers['Authorization'] = `Bearer ${creds.apiKey}`;
    }

    const { signal, cleanup } = createRequestSignal(config.signal, DEFAULT_FETCH_TIMEOUT_MS);
    try {
      return await fetch(endpoint, {
        method: 'POST',
        headers,
        signal,
        body: JSON.stringify({
          model: creds.model,
          messages: config.messages,
          temperature: config.temperature ?? 0.7,
          stream: true,
        }),
      });
    } finally {
      cleanup();
    }
  }

  async generateSkillTreePlan(options: {
    materialText: string;
    topicName: string;
    targetLevel?: string;
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
  }): Promise<{
    name: string;
    description: string;
    milestones: Array<{ id: string; title: string; order: number }>;
    tasks: Array<{
      id: string;
      title: string;
      subtitle?: string;
      description: string;
      milestoneId: string;
      priority: 'critical' | 'high' | 'medium' | 'low';
      tags: string[];
    }>;
    dependencies: Array<{ source: string; target: string; type?: string }>;
  }> {
    const systemPrompt = `你是一位世界顶级的课程研发专家与知识图谱架构师。
你的任务是根据用户提供的资料/教材/大纲文本，为《${options.topicName}》设计一套由浅入深、循序渐进、结构严谨的技能树（Skill Tree）。
培养目标受众级别：${options.targetLevel || '零基础到实战精通'}。

请将知识分解为 3~4 个阶段（Milestones），每个阶段分解为 2~4 个攻坚节点（Tasks），并标注清晰的前后依赖关系（Dependencies）。

【标题规范 —— 非常重要】
每个节点卡片有「主标题 + 副标题」两层：
- title（主标题）：精练的概念名，纯名词短语，4~12 个汉字（英文术语可保留），严禁出现编号前缀（如 "节点 1.1："）、冒号、括号、破折号，不要用 "与" 连接多个主题。
  好例子："栈帧与调用约定"、"Canary 机制"、"B+ 树索引"。
- subtitle（副标题）：一句话讲清这个节点学什么、解决什么问题，15~40 个汉字，信息量要比主标题大。
  例如主标题「Canary 机制」→ 副标题「栈金丝雀的工作原理，以及信息泄露与逐字节爆破两种绕过思路」。
- 所有字段内不要使用 emoji 或装饰性符号。
每个节点还必须包含讲义描述（包含：1. 为什么学这个；2. 核心原理要点；3. 实操验证标准）。

【返回格式要求】
必须严格输出纯 JSON 对象，不要用 markdown 包裹，也不要有任何其他解释性文字：
{
  "name": "${options.topicName}",
  "description": "简要介绍本技能树的核心成长路径与终极实战目标",
  "milestones": [
    { "id": "m1", "title": "第一阶段：基础底座与环境准备", "order": 1 },
    { "id": "m2", "title": "第二阶段：核心机制与关键突破", "order": 2 },
    { "id": "m3", "title": "第三阶段：进阶防御与综合实战", "order": 3 }
  ],
  "tasks": [
    {
      "id": "t1_1",
      "title": "栈帧与调用约定",
      "subtitle": "函数调用时栈底、栈顶指针的平衡原理，以及参数传递与返回流程",
      "description": "### 1. 为什么学这个\\n...\\n### 2. 核心原理要点\\n...\\n### 3. 实操验证标准\\n...",
      "milestoneId": "m1",
      "priority": "high",
      "tags": ["基础", "核心"]
    }
  ],
  "dependencies": [
    { "source": "t1_1", "target": "t1_2", "type": "prerequisite" }
  ]
}`;

    const userPrompt = `【以下是用户提供的教材/大纲/资料内容】：\n\n${options.materialText.slice(0, 15000)}\n\n请立即根据上述教材资料，提炼生成完整的技能树 JSON。`;

    const rawContent = await this.requestChatCompletionText({
      provider: options.provider,
      baseUrl: options.baseUrl,
      apiKey: options.apiKey,
      model: options.model,
      systemPrompt,
      userPrompt,
      temperature: 0.3,
      jsonMode: true,
      errorPrefix: 'AI 生成失败',
    });

    let cleaned = rawContent.trim();
    if (cleaned.startsWith('```json')) {
      cleaned = cleaned.replace(/^```json\s*/i, '').replace(/\s*```$/, '');
    } else if (cleaned.startsWith('```')) {
      cleaned = cleaned.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }
    const firstBrace = cleaned.indexOf('{');
    const lastBrace = cleaned.lastIndexOf('}');
    if (firstBrace !== -1 && lastBrace !== -1 && lastBrace > firstBrace) {
      cleaned = cleaned.substring(firstBrace, lastBrace + 1);
    }

    try {
      const parsed = JSON.parse(cleaned);
      if (!parsed.milestones || !parsed.tasks) {
        throw new Error('JSON 缺少 milestones 或 tasks 字段');
      }
      return parsed;
    } catch (parseErr: any) {
      throw new Error(`解析 AI 返回的 JSON 失败: ${parseErr.message}。原始内容片段: ${rawContent.slice(0, 300)}`);
    }
  }

  private stripMarkdownFence(text: string): string {
    let content = text.trim();
    if (content.startsWith('```markdown')) {
      content = content.replace(/^```markdown\s*/i, '').replace(/\s*```$/, '');
    } else if (content.startsWith('```json')) {
      content = content.replace(/^```json\s*/i, '').replace(/\s*```$/, '');
    } else if (content.startsWith('```')) {
      content = content.replace(/^```\s*/, '').replace(/\s*```$/, '');
    }
    return content.trim();
  }

  /**
   * Unified JSON completion across Vertex AI Express and OpenAI-compatible gateways (with retry).
   */
  async completeJson(options: {
    systemPrompt: string;
    userPrompt: string;
    temperature?: number;
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    retries?: number;
    signal?: AbortSignal;
  }): Promise<any> {
    const maxAttempts = (options.retries ?? 1) + 1;
    let lastError: Error | null = null;

    for (let attempt = 1; attempt <= maxAttempts; attempt++) {
      try {
        const rawText = await this.requestChatCompletionText({
          provider: options.provider,
          baseUrl: options.baseUrl,
          apiKey: options.apiKey,
          model: options.model,
          systemPrompt: options.systemPrompt,
          userPrompt: options.userPrompt,
          temperature: options.temperature ?? 0.2,
          jsonMode: true,
          errorPrefix: 'LLM 请求失败',
          signal: options.signal,
        });

        const cleaned = this.stripMarkdownFence(rawText);
        const start = cleaned.indexOf('{');
        const end = cleaned.lastIndexOf('}');
        const jsonStr = start >= 0 && end > start ? cleaned.slice(start, end + 1) : cleaned;
        return JSON.parse(jsonStr);
      } catch (err: any) {
        lastError = err instanceof Error ? err : new Error(String(err));
        if (attempt < maxAttempts) {
          await new Promise((r) => setTimeout(r, 800 * attempt));
        }
      }
    }

    throw lastError || new Error('LLM JSON 解析失败');
  }

  private buildEnrichPrompts(options: {
    taskTitle: string;
    taskDescription?: string;
    projectTopic?: string;
    materialSnippets: string;
    targetLevel?: string;
    focusPrompt?: string;
  }): { systemPrompt: string; userPrompt: string } {
    const systemPrompt = `你是一位极富人情味、生动透彻、通俗且直击底层本质的大学顶尖伴学导师。
学员正在攻读《${options.projectTopic || '专属学习技能树'}》中的核心攻坚节点：【${options.taskTitle}】。
难度目标定位：${options.targetLevel || '零基础到实战精通'}。

你的任务是结合用户提供的教材章节切片，为该节点撰写一份富有温度、深入浅出、干货密集的专属精讲讲义（Markdown 格式）：

【讲义内容必须包含以下 5 个标准模块】：
### 1. 核心攻坚目标与直觉概念
- 像坐在学生身旁一样，用生活大白话比喻拆解该技术的底层逻辑，解释现实应用中为什么要设计这个机制，扫清认知畏难感。

### 2. 深度讲义与底层原理解析
- 紧密结合教材原书切片深入剖析核心机制。
- 涉及数学或物理公式推导，必须输出标准 LaTeX 格式（行内用 $...$，独立块级公式用 $$...$$）。
- 涉及流程流转、状态转移或硬件架构，输出规范的 Mermaid 图表代码块 (\`\`\`mermaid ... \`\`\`)。

### 3. 典型代码与关键指令拆解
- 给出完备、可动手验证的指令流水/伪代码/核心代码片段，附带详细中文逐行注释。

### 4. 学长避坑指南与常见认知误区
- 总结初学者最容易踩坑或混淆的 2~3 个关键盲区与调试心得。

### 5. 闯关自测与思考挑战
- 设计 2 道带思考深度的自测题或动手小练习，并附带思路启发，帮助学员自我检测过关。

【格式要求】：
直接输出格式优美的 Markdown 内容，禁止在最外层包裹 \`\`\`markdown 代码块；全文严禁使用 emoji 或颜文字，标题与正文均用纯文字表达。`;

    let userPrompt = `【节点标题】：${options.taskTitle}\n`;
    if (options.taskDescription) {
      userPrompt += `【当前已有大纲/摘要】：\n${options.taskDescription}\n\n`;
    }
    if (options.focusPrompt) {
      userPrompt += `【学员特殊定制要求】：\n${options.focusPrompt}\n\n`;
    }
    userPrompt += `【相关教材/参考资料研读摘录】：\n${options.materialSnippets.slice(0, 16000)}\n\n请立即研读以上资料，为【${options.taskTitle}】生成完整的深度系统化讲义。`;

    return { systemPrompt, userPrompt };
  }

  /**
   * Stream deep lecture notes generation (SSE Response in OpenAI delta format)
   */
  async streamEnrichTaskNotes(options: {
    taskTitle: string;
    taskDescription?: string;
    projectTopic?: string;
    materialSnippets: string;
    targetLevel?: string;
    focusPrompt?: string;
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    signal?: AbortSignal;
  }): Promise<Response> {
    const { systemPrompt, userPrompt } = this.buildEnrichPrompts(options);
    return await this.streamChat({
      provider: options.provider,
      baseUrl: options.baseUrl,
      apiKey: options.apiKey,
      model: options.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.45,
      signal: options.signal,
    });
  }

  /**
   * AI Read materials and enrich a specific task with deep lecture notes, code, and checkpoints
   */
  async enrichTaskNotes(options: {
    taskTitle: string;
    taskDescription?: string;
    projectTopic?: string;
    materialSnippets: string;
    targetLevel?: string;
    focusPrompt?: string;
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    signal?: AbortSignal;
  }): Promise<string> {
    const { systemPrompt, userPrompt } = this.buildEnrichPrompts(options);
    const content = await this.requestChatCompletionText({
      provider: options.provider,
      baseUrl: options.baseUrl,
      apiKey: options.apiKey,
      model: options.model,
      systemPrompt,
      userPrompt,
      temperature: 0.4,
      errorPrefix: 'AI 生成讲义失败',
      signal: options.signal,
    });

    return this.stripMarkdownFence(content);
  }

  private buildExplainPrompts(options: {
    selectedText: string;
    comment?: string;
    taskTitle: string;
    contextText?: string;
    intent?: string;
  }): { systemPrompt: string; userPrompt: string } {
    const systemPrompt = `你是一位极具耐心、技术精湛的伴学导师。
学员在研读【${options.taskTitle}】的讲义时，用鼠标划选了特定词句，并提出了疑问或标注了心得。
你的任务是**立即针对该划词内容与学员疑问进行一针见血、清晰透彻的解答**。

【回复规范】：
1. 语言直击痛点，通俗易懂，杜绝空话套话；
2. 结合原理与实战场景，如果涉及公式请使用标准 LaTeX ($...$ / $$...$$)，涉及代码给出精简 3~8 行示例；
3. 字数控制在 200~500 字左右，条理清晰（可适当使用加粗与列表）；
4. 直接输出 Markdown，不要外层代码块包裹。`;

    let userPrompt = `【划选原文】：\n"${options.selectedText}"\n\n`;
    if (options.comment) {
      userPrompt += `【学员疑问/标注】：\n"${options.comment}"\n\n`;
    } else if (options.intent === 'code') {
      userPrompt += `【学员请求】：请结合可运行的最小代码片段或指令序列，直觉化演示上述概念的工作过程。\n\n`;
    } else if (options.intent === 'simplify') {
      userPrompt += `【学员请求】：请完全抛开晦涩术语，用生活大白话/形象比喻重新讲解这段核心概念。\n\n`;
    } else {
      userPrompt += `【学员疑问】：请深入通俗地剖析这段话的核心含义、底层原理及实际应用方法。\n\n`;
    }
    if (options.contextText) {
      userPrompt += `【所在段落上下文】：\n${options.contextText.slice(0, 1200)}\n\n`;
    }
    userPrompt += `请立即为我答疑解惑：`;

    return { systemPrompt, userPrompt };
  }

  /**
   * Stream immediate reactive explanation for highlighted text (SSE Response in OpenAI delta format)
   */
  async streamExplainAnnotation(options: {
    selectedText: string;
    comment?: string;
    taskTitle: string;
    contextText?: string;
    intent?: string;
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    signal?: AbortSignal;
  }): Promise<Response> {
    const { systemPrompt, userPrompt } = this.buildExplainPrompts(options);
    return await this.streamChat({
      provider: options.provider,
      baseUrl: options.baseUrl,
      apiKey: options.apiKey,
      model: options.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
      temperature: 0.3,
      signal: options.signal,
    });
  }

  /**
   * Immediate Reactive Explanation for Highlighted Text / Annotation
   */
  async explainAnnotation(options: {
    selectedText: string;
    comment?: string;
    taskTitle: string;
    contextText?: string;
    intent?: string;
    provider?: string;
    baseUrl?: string;
    apiKey?: string;
    model?: string;
    signal?: AbortSignal;
  }): Promise<string> {
    const { systemPrompt, userPrompt } = this.buildExplainPrompts(options);
    const content = await this.requestChatCompletionText({
      provider: options.provider,
      baseUrl: options.baseUrl,
      apiKey: options.apiKey,
      model: options.model,
      systemPrompt,
      userPrompt,
      temperature: 0.3,
      errorPrefix: 'AI 解答失败',
      signal: options.signal,
    });

    return this.stripMarkdownFence(content);
  }
}

export const aiService = new AIService();
