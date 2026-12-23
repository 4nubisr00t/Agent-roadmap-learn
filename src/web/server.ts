import express from 'express';
import multer from 'multer';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { createRequire } from 'node:module';
import fs, { existsSync } from 'node:fs';
import type { Server } from 'http';
import { storage } from '../storage/index.js';
import os from 'node:os';
import { DependencyViewService, TaskService, TagService, authService, aiService, documentService, bookPipelineService, ragService, vaultService, loadDotEnv } from '../services/index.js';
import { validateAndRepairDag } from '../utils/dag-validator.js';
import {
  GeneratedPlanSchema,
  type GeneratedPlan,
  type Milestone,
  type ProjectData,
  type Task,
  type DependencyView,
  type DependencyViewNode,
  type DependencyViewEdge,
} from '../models/index.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

loadDotEnv([
  path.resolve(process.cwd(), '.env'),
  path.resolve(__dirname, '../../.env'),
  path.resolve(__dirname, '../.env'),
]);

/**
 * Resolve the path to the web app static files using multiple fallback strategies.
 * Handles npx execution, global installation, local development, and bundled execution.
 */
function resolveAppPath(): string {
  const candidates: Array<{ path: string; source: string }> = [];

  try {
    const require = createRequire(import.meta.url);
    const pkgRoot = path.dirname(require.resolve('../../package.json'));
    candidates.push({ path: path.join(pkgRoot, 'dist/web/app'), source: 'package.json resolve' });
  } catch {
    // Package.json not resolvable
  }

  // Primary path when bundled: __dirname = dist/, so dist/web/app is correct
  candidates.push({ path: path.join(__dirname, 'web/app'), source: '__dirname/web/app' });
  candidates.push({ path: path.join(__dirname, 'app'), source: '__dirname relative' });
  candidates.push({ path: path.join(process.cwd(), 'dist/web/app'), source: 'process.cwd()' });
  candidates.push({ path: path.join(__dirname, '../web/app'), source: '__dirname/../web/app' });

  for (const { path: candidatePath, source } of candidates) {
    const indexPath = path.join(candidatePath, 'index.html');
    if (existsSync(indexPath)) {
      console.error(`[roadmap-skill] Static files found at: ${candidatePath} (via ${source})`);
      return candidatePath;
    }
  }

  const triedPaths = candidates.map(c => `  - ${c.path} (${c.source})`).join('\n');
  throw new Error(
    `Cannot find web app static files.\n\n` +
    `Tried:\n${triedPaths}\n\n` +
    `Ensure the package is installed correctly and web assets exist.`
  );
}

const tagService = new TagService(storage);
const dependencyViewService = new DependencyViewService(storage);

function unwrapDependencyViewMutation(data: unknown): unknown {
  if (typeof data !== 'object' || data === null || !('view' in data)) {
    return data;
  }

  return (data as { view: unknown }).view;
}

function normalizeRepositoryUrl(repository: string | undefined): string | null {
  if (!repository) {
    return null;
  }

  if (repository.startsWith('git@github.com:')) {
    return `https://github.com/${repository.slice('git@github.com:'.length).replace(/\.git$/, '')}`;
  }

  return repository.replace(/^git\+/, '').replace(/\.git$/, '');
}

function resolveAppMetadata(): { version: string; repositoryUrl: string } {
  const fallback = {
    version: '0.0.0',
    repositoryUrl: 'https://github.com/shiquda/roadmap-skill',
  };

  const candidates: string[] = [];

  try {
    const require = createRequire(import.meta.url);
    try {
      const pkgRoot = path.dirname(require.resolve('../../package.json'));
      candidates.push(path.join(pkgRoot, 'package.json'));
    } catch {
    }

    candidates.push(path.join(process.cwd(), 'package.json'));
    candidates.push(path.join(__dirname, '../../package.json'));
    candidates.push(path.join(__dirname, '../package.json'));

    for (const candidate of candidates) {
      if (!existsSync(candidate)) {
        continue;
      }

      const pkg = require(candidate) as {
        version?: string;
        repository?: string | { url?: string };
        homepage?: string;
      };
      const repository = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;

      return {
        version: pkg.version ?? fallback.version,
        repositoryUrl: normalizeRepositoryUrl(repository) ?? pkg.homepage ?? fallback.repositoryUrl,
      };
    }
  } catch {
  }

  return fallback;
}

const appMetadata = resolveAppMetadata();

export function createServer(port: number = 7860): Promise<Server> {
  return new Promise((resolve, reject) => {
    const app = express();

    app.use(express.json({ limit: '10mb' }));
    app.use(express.urlencoded({ limit: '10mb', extended: true }));

    const requireAuthMode = process.env.REQUIRE_AUTH === 'true';

    function maskApiKey(key?: string): string {
      const trimmed = (key || '').trim();
      if (!trimmed) return '';
      if (trimmed.length <= 4) return '****';
      return `****${trimmed.slice(-4)}`;
    }

    function getAuthUser(req: express.Request): { id: string; username: string } | null {
      const authHeader = req.headers.authorization;
      if (!authHeader || !authHeader.startsWith('Bearer ')) {
        return null;
      }
      const token = authHeader.slice(7).trim();
      return authService.verifyToken(token);
    }

    /**
     * Enforce multi-tenant access for project-scoped routes while preserving
     * local-only unowned project workflows when REQUIRE_AUTH !== 'true'.
     */
    async function requireProjectAccess(
      req: express.Request,
      res: express.Response,
      projectId: string | undefined
    ): Promise<boolean> {
      if (!projectId) {
        res.status(400).json({ error: '缺少 projectId' });
        return false;
      }
      const user = getAuthUser(req);
      if (requireAuthMode && !user) {
        res.status(401).json({ error: '未登录或登录已过期' });
        return false;
      }
      const project = await storage.readProject(projectId);
      if (!project) {
        res.status(404).json({ error: 'Project not found' });
        return false;
      }
      if (project.project.userId) {
        if (!user) {
          res.status(401).json({ error: '此项目受保护，请先登录' });
          return false;
        }
        if (project.project.userId !== user.id) {
          res.status(403).json({ error: '无权访问此项目' });
          return false;
        }
      }
      return true;
    }

    function requireAiAccess(req: express.Request, res: express.Response): boolean {
      const user = getAuthUser(req);
      if (requireAuthMode && !user) {
        res.status(401).json({ error: '请先登录以使用 AI 功能' });
        return false;
      }
      return true;
    }

    // ==========================================
    // Auth Routes
    // ==========================================
    app.post('/api/auth/register', async (req, res) => {
      try {
        const { username, password } = req.body;
        const result = await authService.register(username, password);
        res.json({ success: true, data: result });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });

    app.post('/api/auth/login', async (req, res) => {
      try {
        const { username, password } = req.body;
        const result = await authService.login(username, password);
        res.json({ success: true, data: result });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });

    app.get('/api/auth/me', (req, res) => {
      const user = getAuthUser(req);
      if (!user) {
        res.status(401).json({ error: '未登录或登录已过期' });
        return;
      }
      res.json({ success: true, data: user });
    });

    app.get('/api/meta', (_req, res) => {
      res.json(appMetadata);
    });

    // ==========================================
    // AI Provider & Chat Routes
    // ==========================================
    app.get('/api/ai/providers', (_req, res) => {
      res.json({
        success: true,
        data: aiService.getPresetProviders(),
      });
    });

    app.post('/api/ai/test', async (req, res) => {
      if (!requireAiAccess(req, res)) return;
      try {
        const result = await aiService.testConnection(req.body);
        res.json(result);
      } catch (error) {
        res.status(500).json({ success: false, error: (error as Error).message });
      }
    });

    app.post('/api/ai/models', async (req, res) => {
      if (!requireAiAccess(req, res)) return;
      try {
        const result = await aiService.fetchModels(req.body);
        res.json(result);
      } catch (error) {
        res.status(500).json({ success: false, error: (error as Error).message });
      }
    });

    const aiConfigDir = path.join(os.homedir(), '.roadmap-skill');
    const getAiConfigFile = (userId?: string) =>
      path.join(aiConfigDir, userId ? `ai-config-${userId}.json` : 'ai-config-default.json');

    const defaultAIConfig = () => ({
      providerId: 'deepseek',
      baseUrl: 'https://api.deepseek.com/v1',
      apiKey: '',
      model: 'deepseek-chat',
      temperature: 0.7,
      maxTokens: 4096,
      systemPromptPreset: 'mentor',
      customSystemPrompt: '',
      mentorEngine: {
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-chat',
        systemPrompt: '',
      },
      buildEngine: {
        providerId: 'deepseek',
        baseUrl: 'https://api.deepseek.com/v1',
        apiKey: '',
        model: 'deepseek-chat',
      },
    });


    const cleanMarkdownFence = (text: string): string => {
      let c = text.trim();
      if (c.startsWith('```markdown')) {
        c = c.replace(/^```markdown\s*/i, '').replace(/\s*```$/, '');
      } else if (c.startsWith('```')) {
        c = c.replace(/^```\s*/, '').replace(/\s*```$/, '');
      }
      return c.trim();
    };

    const collectTaskMaterialSnippets = async (
      userId: string,
      projectId: string,
      task: { title: string; description?: string; tags?: string[] },
      documentIds?: string[]
    ): Promise<string> => {
      let materialSnippets = '';
      const userDocs = await documentService.list(userId);
      if (Array.isArray(documentIds) && documentIds.length > 0) {
        for (const docId of documentIds) {
          const doc = await documentService.get(userId, docId);
          if (doc) {
            const snippet = await ragService.getPreciseContext(doc, {
              title: task.title,
              description: task.description,
              tags: task.tags,
            });
            materialSnippets += `\n\n${snippet}`;
          }
        }
      } else if (userDocs.length > 0) {
        const projectDocs = userDocs.filter(d => d.projectId === projectId);
        const candidateDocs = projectDocs.length > 0 ? projectDocs : userDocs;
        for (const docSummary of candidateDocs.slice(0, 3)) {
          const doc = await documentService.get(userId, docSummary.id);
          if (doc) {
            const snippet = await ragService.getPreciseContext(doc, {
              title: task.title,
              description: task.description,
              tags: task.tags,
            });
            materialSnippets += `\n\n${snippet}`;
          }
        }
      }
      return materialSnippets;
    };

    const streamOpenAIDeltaSSE = async (
      upstreamRes: globalThis.Response,
      res: express.Response,
      onComplete: (fullText: string) => Promise<Record<string, any>>
    ): Promise<void> => {
      res.setHeader('Content-Type', 'text/event-stream');
      res.setHeader('Cache-Control', 'no-cache');
      res.setHeader('Connection', 'keep-alive');

      if (!upstreamRes.body) {
        const donePayload = await onComplete('');
        res.write(`data: ${JSON.stringify({ type: 'done', ...donePayload })}\n\n`);
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }

      const reader = upstreamRes.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let fullText = '';

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() || '';
        for (const line of lines) {
          const trimmed = line.trim();
          if (!trimmed.startsWith('data:')) continue;
          const payload = trimmed.slice(5).trim();
          if (!payload || payload === '[DONE]') continue;
          try {
            const parsed = JSON.parse(payload);
            const delta = parsed.choices?.[0]?.delta?.content || '';
            if (delta) {
              fullText += delta;
              res.write(`data: ${JSON.stringify({ type: 'delta', content: delta })}\n\n`);
            }
          } catch {
            // Ignore malformed SSE fragment
          }
        }
      }

      const donePayload = await onComplete(fullText);
      res.write(`data: ${JSON.stringify({ type: 'done', ...donePayload })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    };

    app.get('/api/ai/config', (req, res) => {
      try {
        const user = getAuthUser(req);
        const serverKeys = aiService.getServerKeyStatus();
        const candidateFiles = user
          ? [getAiConfigFile(user.id), getAiConfigFile()]
          : [getAiConfigFile()];

        let savedConfig = defaultAIConfig();
        for (const filePath of candidateFiles) {
          if (fs.existsSync(filePath)) {
            try {
              const parsed = JSON.parse(fs.readFileSync(filePath, 'utf-8'));
              const providerId = parsed.providerId || parsed.mentorEngine?.providerId || savedConfig.providerId;
              const baseUrl = parsed.baseUrl || parsed.mentorEngine?.baseUrl || savedConfig.baseUrl;
              const apiKey = parsed.apiKey !== undefined ? parsed.apiKey : (parsed.mentorEngine?.apiKey || '');
              const model = parsed.model || parsed.mentorEngine?.model || savedConfig.model;
              const temperature = parsed.temperature ?? savedConfig.temperature;
              const maxTokens = parsed.maxTokens ?? savedConfig.maxTokens;
              const systemPromptPreset = parsed.systemPromptPreset || savedConfig.systemPromptPreset;
              const customSystemPrompt = parsed.customSystemPrompt || '';

              const unified = { providerId, baseUrl, apiKey, model };

              savedConfig = {
                providerId,
                baseUrl,
                apiKey,
                model,
                temperature,
                maxTokens,
                systemPromptPreset,
                customSystemPrompt,
                mentorEngine: parsed.mentorEngine ? { ...unified, ...parsed.mentorEngine } : unified,
                buildEngine: parsed.buildEngine ? { ...unified, ...parsed.buildEngine } : unified,
              };
              break;
            } catch {}
          }
        }

        const rawKey = savedConfig.apiKey || '';
        const maskedConfig = {
          ...savedConfig,
          apiKey: '',
          hasApiKey: Boolean(rawKey),
          apiKeyMasked: maskApiKey(rawKey),
          mentorEngine: {
            ...savedConfig.mentorEngine,
            apiKey: '',
            hasApiKey: Boolean(savedConfig.mentorEngine?.apiKey),
            apiKeyMasked: maskApiKey(savedConfig.mentorEngine?.apiKey),
          },
          buildEngine: {
            ...savedConfig.buildEngine,
            apiKey: '',
            hasApiKey: Boolean(savedConfig.buildEngine?.apiKey),
            apiKeyMasked: maskApiKey(savedConfig.buildEngine?.apiKey),
          },
        };

        res.json({
          success: true,
          data: {
            config: maskedConfig,
            serverKeys,
          },
        });
      } catch (error) {
        res.status(500).json({ success: false, error: (error as Error).message });
      }
    });

    app.post('/api/ai/config', (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ success: false, error: '请先登录后保存云端 AI 配置' });
          return;
        }
        fs.mkdirSync(aiConfigDir, { recursive: true });
        const body = req.body || {};
        const base = defaultAIConfig();

        const providerId = body.providerId || body.mentorEngine?.providerId || base.providerId;
        const baseUrl = body.baseUrl || body.mentorEngine?.baseUrl || base.baseUrl;
        const apiKey = body.apiKey !== undefined ? body.apiKey : (body.mentorEngine?.apiKey || '');
        const model = body.model || body.mentorEngine?.model || base.model;
        const temperature = body.temperature ?? base.temperature;
        const maxTokens = body.maxTokens ?? base.maxTokens;
        const systemPromptPreset = body.systemPromptPreset || base.systemPromptPreset;
        const customSystemPrompt = body.customSystemPrompt || '';

        const unifiedEngine = { providerId, baseUrl, apiKey, model };

        const merged = {
          providerId,
          baseUrl,
          apiKey,
          model,
          temperature,
          maxTokens,
          systemPromptPreset,
          customSystemPrompt,
          mentorEngine: body.mentorEngine ? { ...unifiedEngine, ...body.mentorEngine } : unifiedEngine,
          buildEngine: body.buildEngine ? { ...unifiedEngine, ...body.buildEngine } : unifiedEngine,
          updatedAt: new Date().toISOString(),
        };
        fs.writeFileSync(getAiConfigFile(user.id), JSON.stringify(merged, null, 2), 'utf-8');
        const maskedMerged = {
          ...merged,
          apiKey: '',
          hasApiKey: Boolean(merged.apiKey),
          apiKeyMasked: maskApiKey(merged.apiKey),
        };
        res.json({ success: true, data: { config: maskedMerged, serverKeys: aiService.getServerKeyStatus() } });
      } catch (error) {
        res.status(500).json({ success: false, error: (error as Error).message });
      }
    });

    app.post('/api/ai/chat', async (req, res) => {
      if (!requireAiAccess(req, res)) return;
      try {
        const { projectId, taskId, messages, ...restBody } = req.body || {};
        let enrichedMessages = Array.isArray(messages) ? [...messages] : [];

        // Automatically inject full node lecture + RAG textbook snippet into AI mentor context
        if (projectId && taskId) {
          try {
            const taskRes = await TaskService.get(projectId, taskId);
            if (taskRes.success && taskRes.data) {
              const t = taskRes.data;
              let ragBlock = '';
              const user = getAuthUser(req);
              if (user) {
                const snippet = await collectTaskMaterialSnippets(user.id, projectId, {
                  title: t.title,
                  description: t.description,
                  tags: t.tags,
                });
                if (snippet.trim()) {
                  ragBlock = `\n\n【关联教材原文切片】：\n${snippet.trim().slice(0, 6000)}`;
                }
              }
              const fullDesc = t.description ? `\n\n【本节完整讲义与自测题】：\n${t.description.slice(0, 6000)}` : '';
              if (fullDesc || ragBlock) {
                const contextSystemMsg = {
                  role: 'system' as const,
                  content: `以下是当前学习节点【${t.title}】的完整课程上下文，回答学生提问或批改自测题时请严格参照这些内容：${fullDesc}${ragBlock}`,
                };
                if (enrichedMessages.length > 0 && enrichedMessages[0].role === 'system') {
                  enrichedMessages = [enrichedMessages[0], contextSystemMsg, ...enrichedMessages.slice(1)];
                } else {
                  enrichedMessages = [contextSystemMsg, ...enrichedMessages];
                }
              }
            }
          } catch (ragErr) {
            console.warn('[AI Chat] RAG context injection skipped:', ragErr);
          }
        }

        const abortController = new AbortController();
        const onClientClose = () => {
          if (!res.writableEnded) {
            abortController.abort();
          }
        };
        req.on('close', onClientClose);

        const upstreamRes = await aiService.streamChat({
          ...restBody,
          messages: enrichedMessages,
          signal: abortController.signal,
        });
        if (!upstreamRes.ok) {
          req.off('close', onClientClose);
          const errText = await upstreamRes.text();
          let msg = `Upstream error ${upstreamRes.status}: ${upstreamRes.statusText}`;
          try {
            const parsed = JSON.parse(errText);
            if (parsed.error?.message) msg = parsed.error.message;
          } catch {}
          res.status(upstreamRes.status).json({ error: msg });
          return;
        }

        res.setHeader('Content-Type', 'text/event-stream');
        res.setHeader('Cache-Control', 'no-cache');
        res.setHeader('Connection', 'keep-alive');

        if (!upstreamRes.body) {
          req.off('close', onClientClose);
          res.end();
          return;
        }

        const reader = upstreamRes.body.getReader();
        try {
          while (true) {
            if (abortController.signal.aborted) {
              await reader.cancel().catch(() => {});
              break;
            }
            const { done, value } = await reader.read();
            if (done) break;
            res.write(value);
          }
        } finally {
          req.off('close', onClientClose);
          res.end();
        }
      } catch (error) {
        if (!res.headersSent) {
          res.status(500).json({ error: (error as Error).message });
        } else {
          res.end();
        }
      }
    });

    // ==========================================
    // AI Enrich Task (Read Materials & Fill Card)
    // ==========================================
    app.post('/api/ai/enrich-task', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '请先登录账号以启用 AI 智能点亮与讲义生成' });
          return;
        }

        const {
          projectId,
          taskId,
          documentIds,
          targetLevel,
          focusPrompt,
          provider,
          baseUrl,
          apiKey,
          model,
          stream,
        } = req.body;

        if (!projectId || !taskId) {
          res.status(400).json({ error: '缺少 projectId 或 taskId' });
          return;
        }

        const projectData = await storage.readProject(projectId);
        if (!projectData) {
          res.status(404).json({ error: '未找到目标项目' });
          return;
        }
        if (projectData.project.userId && projectData.project.userId !== user.id) {
          res.status(403).json({ error: '无权操作其他用户的学习项目' });
          return;
        }

        const taskResult = await TaskService.get(projectId, taskId);
        if (!taskResult.success || !taskResult.data) {
          res.status(404).json({ error: (taskResult as any).error || '未找到目标学习节点' });
          return;
        }

        const task = taskResult.data;
        const materialSnippets = await collectTaskMaterialSnippets(user.id, projectId, task, documentIds);
        const projectTopic = projectData?.project?.name || '专属学习技能树';

        const persistAndSync = async (rawDescription: string) => {
          const richDescription = cleanMarkdownFence(rawDescription);
          const newStatus = task.status === 'todo' ? 'in-progress' : task.status;
          const updateRes = await TaskService.update(projectId, taskId, {
            description: richDescription,
            status: newStatus,
          });
          const finalTask = updateRes.success ? updateRes.data : { ...task, description: richDescription, status: newStatus };
          if (projectData?.project && finalTask) {
            vaultService.syncTaskNote(projectData.project, finalTask as any).catch(err => {
              console.warn('[Vault] Auto-sync on enrich-task failed:', err);
            });
          }
          return { richDescription, finalTask };
        };

        if (stream) {
          const abortController = new AbortController();
          const onClientClose = () => {
            if (!res.writableEnded) {
              abortController.abort();
            }
          };
          req.on('close', onClientClose);

          try {
            const upstreamRes = await aiService.streamEnrichTaskNotes({
              taskTitle: task.title,
              taskDescription: task.description,
              projectTopic,
              materialSnippets: materialSnippets || '（未检索到直接上传的讲义文件，请结合标准知识库与权威技术原理深入阐述）',
              targetLevel,
              focusPrompt,
              provider,
              baseUrl,
              apiKey,
              model,
              signal: abortController.signal,
            });

            if (!upstreamRes.ok) {
              const errText = await upstreamRes.text().catch(() => '');
              let msg = `AI 生成讲义失败 (${upstreamRes.status})`;
              try {
                const parsed = JSON.parse(errText);
                if (parsed.error?.message) msg = parsed.error.message;
              } catch {}
              res.status(upstreamRes.status).json({ error: msg });
              return;
            }

            await streamOpenAIDeltaSSE(upstreamRes, res, async (fullText) => {
              if (!fullText.trim()) {
                throw new Error('AI 未返回有效讲义内容');
              }
              const { richDescription, finalTask } = await persistAndSync(fullText);
              return { description: richDescription, task: finalTask };
            });
          } finally {
            req.off('close', onClientClose);
          }
          return;
        }

        const richDescription = await aiService.enrichTaskNotes({
          taskTitle: task.title,
          taskDescription: task.description,
          projectTopic,
          materialSnippets: materialSnippets || '（未检索到直接上传的讲义文件，请结合标准知识库与权威技术原理深入阐述）',
          targetLevel,
          focusPrompt,
          provider,
          baseUrl,
          apiKey,
          model,
        });

        const { finalTask } = await persistAndSync(richDescription);

        res.json({
          success: true,
          description: richDescription,
          task: finalTask,
        });
      } catch (err: any) {
        console.error('enrich-task error:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: err.message || 'AI 研读资料填充失败' });
        } else {
          res.write(`data: ${JSON.stringify({ type: 'error', message: err.message || 'AI 研读资料填充失败' })}\n\n`);
          res.end();
        }
      }
    });

    // ==========================================
    // AI Explain Highlight / Annotation
    // ==========================================
    app.post('/api/ai/explain-annotation', async (req, res) => {
      if (!requireAiAccess(req, res)) return;
      try {
        const {
          selectedText,
          comment,
          taskTitle,
          contextText,
          intent,
          projectId,
          provider,
          baseUrl,
          apiKey,
          model,
          stream,
        } = req.body;

        if (!selectedText) {
          res.status(400).json({ error: '缺少划选文字' });
          return;
        }

        let chapterContext = '';
        const user = getAuthUser(req);
        if (user && projectId) {
          try {
            const docs = await documentService.list(user.id, projectId);
            if (docs.length > 0) {
              const targetDoc = await documentService.get(user.id, docs[0].id);
              if (targetDoc) {
                chapterContext = await ragService.getPreciseContext(targetDoc, {
                  title: taskTitle || '',
                });
              }
            }
          } catch {}
        }

        const mergedContext = chapterContext
          ? `${contextText || ''}\n\n【教材关联原文章节背景】：\n${chapterContext.slice(0, 3500)}`
          : contextText;

        if (stream) {
          const abortController = new AbortController();
          const onClientClose = () => {
            if (!res.writableEnded) {
              abortController.abort();
            }
          };
          req.on('close', onClientClose);

          try {
            const upstreamRes = await aiService.streamExplainAnnotation({
              selectedText,
              comment,
              taskTitle: taskTitle || '当前课件',
              contextText: mergedContext,
              intent,
              provider,
              baseUrl,
              apiKey,
              model,
              signal: abortController.signal,
            });

            if (!upstreamRes.ok) {
              const errText = await upstreamRes.text().catch(() => '');
              let msg = `AI 解答失败 (${upstreamRes.status})`;
              try {
                const parsed = JSON.parse(errText);
                if (parsed.error?.message) msg = parsed.error.message;
              } catch {}
              res.status(upstreamRes.status).json({ error: msg });
              return;
            }

            await streamOpenAIDeltaSSE(upstreamRes, res, async (fullText) => ({
              reply: cleanMarkdownFence(fullText),
            }));
          } finally {
            req.off('close', onClientClose);
          }
          return;
        }

        const reply = await aiService.explainAnnotation({
          selectedText,
          comment,
          taskTitle: taskTitle || '当前课件',
          contextText: mergedContext,
          intent,
          provider,
          baseUrl,
          apiKey,
          model,
        });

        res.json({ success: true, reply });
      } catch (err: any) {
        console.error('explain-annotation error:', err);
        if (!res.headersSent) {
          res.status(500).json({ error: err.message || 'AI 划词答疑失败' });
        } else {
          res.write(`data: ${JSON.stringify({ type: 'error', message: err.message || 'AI 划词答疑失败' })}\n\n`);
          res.end();
        }
      }
    });

    // ==========================================
    // User Document / Knowledge Base Routes
    // ==========================================
    app.get('/api/documents', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.json({ success: true, data: [] });
          return;
        }
        const projectId = req.query.projectId as string | undefined;
        const docs = await documentService.list(user.id, projectId);
        res.json({ success: true, data: docs });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/documents/:id', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '未登录' });
          return;
        }
        const doc = await documentService.get(user.id, req.params.id);
        if (!doc) {
          res.status(404).json({ error: '资料未找到或无权访问' });
          return;
        }
        res.json({ success: true, data: doc });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    const uploadTempDir = path.join(os.tmpdir(), 'roadmap-skill-uploads');
    if (!fs.existsSync(uploadTempDir)) {
      fs.mkdirSync(uploadTempDir, { recursive: true });
    }
    const uploadHandler = multer({
      storage: multer.diskStorage({
        destination: (_req, _file, cb) => cb(null, uploadTempDir),
        filename: (_req, _file, cb) => cb(null, `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`),
      }),
      limits: {
        fileSize: 100 * 1024 * 1024, // 100MB on disk, not RAM
      },
    });

    app.post('/api/documents/upload', uploadHandler.single('file'), async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '请先登录账号以上传个人专属资料' });
          return;
        }
        const file = req.file;
        if (!file) {
          res.status(400).json({ error: '未接收到上传的文件内容' });
          return;
        }

        // Recover proper UTF-8 filename if transmitted with latin1 encoding
        let originalName = file.originalname;
        try {
          originalName = Buffer.from(file.originalname, 'latin1').toString('utf8');
        } catch {}

        const ext = (originalName.split('.').pop() || 'txt').toLowerCase();
        const { projectId, projectName, title, tags } = req.body;
        const finalTitle = title || originalName.replace(/\.[^/.]+$/, '');

        let parsedTags: string[] = [];
        if (tags) {
          try {
            parsedTags = typeof tags === 'string' ? JSON.parse(tags) : tags;
          } catch {
            parsedTags = [];
          }
        }

        const fileBuffer = file.buffer ?? (file.path ? await fs.promises.readFile(file.path) : undefined);
        if (!fileBuffer) {
          res.status(400).json({ error: '未能读取上传文件数据' });
          return;
        }

        const doc = await documentService.create(user.id, {
          projectId: projectId || undefined,
          projectName: projectName || undefined,
          title: finalTitle,
          originalName,
          fileType: ext,
          buffer: fileBuffer,
          tags: parsedTags,
        });

        res.json({ success: true, data: doc });
      } catch (error) {
        console.error('Document upload error:', error);
        res.status(400).json({ error: (error as Error).message });
      } finally {
        if (req.file?.path) {
          fs.promises.unlink(req.file.path).catch(() => {});
        }
      }
    });

    // Multi-channel Concurrent Chunk Upload Endpoint
    app.post('/api/documents/upload-chunk', uploadHandler.single('chunk'), async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '请先登录账号后上传资料' });
          return;
        }

        const chunkFile = req.file;
        if (!chunkFile) {
          res.status(400).json({ error: '分片二进制数据缺失' });
          return;
        }

        const uploadId = req.body.uploadId;
        const chunkIndex = parseInt(req.body.chunkIndex, 10);
        const totalChunks = parseInt(req.body.totalChunks, 10);

        if (!uploadId || isNaN(chunkIndex) || isNaN(totalChunks)) {
          res.status(400).json({ error: '分片元参数无效' });
          return;
        }

        const chunkBuffer = chunkFile.buffer ?? (chunkFile.path ? await fs.promises.readFile(chunkFile.path) : undefined);
        if (!chunkBuffer) {
          res.status(400).json({ error: '分片数据读取失败' });
          return;
        }

        const result = await documentService.saveChunk(uploadId, chunkIndex, totalChunks, chunkBuffer, user.id);
        res.json({ success: true, ...result });
      } catch (error) {
        console.error('Chunk upload error:', error);
        res.status(400).json({ error: (error as Error).message });
      } finally {
        if (req.file?.path) {
          fs.promises.unlink(req.file.path).catch(() => {});
        }
      }
    });

    // Merge Chunks and Finalize Document
    app.post('/api/documents/merge-chunks', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '请先登录账号后操作资料' });
          return;
        }

        const { uploadId, totalChunks, originalName, fileType, title, projectId, projectName, tags } = req.body;
        if (!uploadId || !totalChunks || !originalName) {
          res.status(400).json({ error: '缺少必要的合并参数' });
          return;
        }

        let parsedTags: string[] = [];
        if (tags) {
          try {
            parsedTags = Array.isArray(tags) ? tags : JSON.parse(tags);
          } catch {
            parsedTags = [];
          }
        }

        const doc = await documentService.mergeChunks(user.id, {
          uploadId,
          totalChunks: parseInt(totalChunks, 10),
          originalName,
          fileType: fileType || 'pdf',
          title,
          projectId: projectId || undefined,
          projectName: projectName || undefined,
          tags: parsedTags,
        });

        res.json({ success: true, data: doc });
      } catch (error) {
        console.error('Merge chunks error:', error);
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/documents', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '请先登录账号以上传个人专属资料' });
          return;
        }
        const { title, originalName, fileType, content, base64, tags, projectId, projectName } = req.body;
        const doc = await documentService.create(user.id, {
          projectId,
          projectName,
          title,
          originalName,
          fileType,
          content,
          base64,
          tags,
        });
        res.json({ success: true, data: doc });
      } catch (error) {
        res.status(400).json({ error: (error as Error).message });
      }
    });

    app.put('/api/documents/:id', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '未登录' });
          return;
        }
        const { projectId, projectName, title, tags } = req.body;
        const doc = await documentService.update(user.id, req.params.id, {
          projectId,
          projectName,
          title,
          tags,
        });
        if (!doc) {
          res.status(404).json({ error: '资料未找到或无权修改' });
          return;
        }
        res.json({ success: true, data: doc });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.delete('/api/documents/:id', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (!user) {
          res.status(401).json({ error: '未登录' });
          return;
        }
        const success = await documentService.delete(user.id, req.params.id);
        res.json({ success });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

        // ==========================================
    // AI Skill Tree Generator from Materials (with Deep Book Pipeline)
    // ==========================================
    app.post('/api/ai/generate-roadmap', async (req, res) => {
      const isStream = req.body?.stream === true;

      const sendProgress = (step: number, totalSteps: number, message: string, percent: number) => {
        if (isStream) {
          res.write(`data: ${JSON.stringify({ type: 'progress', step, totalSteps, message, percent })}\n\n`);
          if ((res as any).flush) (res as any).flush();
        }
      };

      try {
        const user = getAuthUser(req);
        if (!user) {
          if (isStream) {
            res.write(`data: ${JSON.stringify({ type: 'error', error: '请先登录账号以生成您的专属技能树' })}\n\n`);
            res.end();
          } else {
            res.status(401).json({ error: '请先登录账号以生成您的专属技能树' });
          }
          return;
        }

        if (isStream) {
          res.setHeader('Content-Type', 'text/event-stream');
          res.setHeader('Cache-Control', 'no-cache');
          res.setHeader('Connection', 'keep-alive');
        }

        const {
          documentIds,
          rawMaterialText,
          topicName,
          targetLevel,
          provider,
          baseUrl,
          apiKey,
          model,
        } = req.body;

        sendProgress(1, 4, '准备解析教材与参考资料...', 10);

        let rawPlan: unknown = null;

        // Try Deep Book Pipeline if an uploaded document is selected
        if (Array.isArray(documentIds) && documentIds.length > 0) {
          const doc = await documentService.get(user.id, documentIds[0]);
          if (doc) {
            let bookFilePath = doc.filePath;
            if (!bookFilePath || !fs.existsSync(bookFilePath)) {
              // Create temporary file from doc content if raw file missing
              const tempDir = path.join(os.tmpdir(), 'book_pipeline');
              if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });
              bookFilePath = path.join(tempDir, `${doc.id}.txt`);
              fs.writeFileSync(bookFilePath, doc.content, 'utf-8');
            }

            try {
              sendProgress(1, 4, `启动沙箱解析《${doc.title}》目录树与知识章节...`, 15);
              const parsedBook = await bookPipelineService.parseBookFile(bookFilePath);
              if (parsedBook && parsedBook.chapter_count > 1) {
                rawPlan = await bookPipelineService.generateDeepSkillTree({
                  bookData: parsedBook,
                  topicName: topicName || doc.title,
                  documentId: doc.id,
                  targetLevel,
                  provider,
                  baseUrl,
                  apiKey,
                  model,
                  onProgress: (p) => sendProgress(p.step, p.totalSteps, p.message, p.percent),
                });
              }
            } catch (err: any) {
              console.warn('Deep book pipeline fallback to standard:', err.message);
            }
          }
        }

        // Fallback to standard generation if deep pipeline not applicable
        if (!rawPlan) {
          sendProgress(2, 4, '正在梳理教材资料并规划专属技能树...', 45);
          let combinedMaterial = rawMaterialText || '';

          if (Array.isArray(documentIds) && documentIds.length > 0) {
            for (const docId of documentIds) {
              const doc = await documentService.get(user.id, docId);
              if (doc && doc.content) {
                combinedMaterial += `\n\n【教材/资料：《${doc.title}》】\n${doc.content.slice(0, 15000)}`;
              }
            }
          }

          if (!combinedMaterial.trim()) {
            throw new Error('未提供任何教材文本或未选中有效资料');
          }

          rawPlan = await aiService.generateSkillTreePlan({
            materialText: combinedMaterial,
            topicName: topicName || '专属学习技能树',
            targetLevel: targetLevel || '初学者至实战专家',
            provider,
            baseUrl,
            apiKey,
            model,
          });
        }

        const parsedPlan = GeneratedPlanSchema.safeParse(rawPlan);
        if (!parsedPlan.success) {
          const issueText = parsedPlan.error.issues
            .slice(0, 5)
            .map((i) => `${i.path.join('.') || 'root'}: ${i.message}`)
            .join('; ');
          throw new Error(`AI 生成的技能树结构未通过 Schema 校验: ${issueText}`);
        }
        const plan: GeneratedPlan = parsedPlan.data;

        sendProgress(4, 4, '正在存储并编排可视化拓扑视图...', 95);

        let existingProject: ProjectData | null = null;
        let targetProjId = req.body.projectId;
        if (!targetProjId && Array.isArray(documentIds) && documentIds.length > 0) {
          const firstDoc = await documentService.get(user.id, documentIds[0]);
          if (firstDoc?.projectId) {
            targetProjId = firstDoc.projectId;
          }
        }
        if (targetProjId) {
          try {
            const loaded = await storage.readProject(targetProjId);
            if (loaded && (!loaded.project.userId || loaded.project.userId === user.id)) {
              existingProject = loaded;
            }
          } catch {}
        }

        const projectId = existingProject ? existingProject.project.id : `proj_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;
        const now = new Date().toISOString();

        const milestones: Milestone[] = plan.milestones.map((m, idx) => ({
          id: `ms_${Date.now()}_${idx}`,
          projectId,
          title: m.title,
          description: '',
          targetDate: '',
          status: 'planned',
          order: m.order ?? idx + 1,
          completedAt: null,
          createdAt: now,
          updatedAt: now,
        }));

        const milestoneIdMap: Record<string, string> = {};
        plan.milestones.forEach((m, idx) => {
          milestoneIdMap[m.id] = milestones[idx].id;
        });

        const taskIdMap: Record<string, string> = {};
        const tasks: Task[] = plan.tasks.map((t, idx) => {
          const newTaskId = `task_${Date.now()}_${idx}_${Math.random().toString(36).substring(2, 6)}`;
          taskIdMap[t.id] = newTaskId;
          return {
            id: newTaskId,
            projectId,
            title: t.title,
            subtitle: t.subtitle || '',
            description: t.description || t.summary || '',
            status: idx === 0 ? 'in-progress' : 'todo',
            priority: t.priority,
            milestoneId: (t.milestoneId && milestoneIdMap[t.milestoneId]) || milestones[0]?.id || null,
            assignee: null,
            estimatedHours: null,
            actualHours: null,
            startDate: null,
            dueDate: null,
            completedAt: null,
            tags: t.tags,
            sourceRef: t.sourceRef,
            metadata: {},
            createdAt: now,
            updatedAt: now,
          };
        });

        const graphId = existingProject?.dependencyViews?.[0]?.id || `view_${Date.now()}`;
        const nodes: DependencyViewNode[] = tasks.map((t, idx) => ({
          taskId: t.id,
          x: 60 + 280 * (idx % 3),
          y: 120 + 180 * Math.floor(idx / 3),
          collapsed: false,
          note: t.title,
        }));

        const mappedDependencies = plan.dependencies.map((dep) => ({
          source: taskIdMap[dep.source] || dep.source,
          target: taskIdMap[dep.target] || dep.target,
          type: dep.type,
        }));
        const dagValidation = validateAndRepairDag(tasks, mappedDependencies);
        if (dagValidation.warnings.length > 0) {
          console.error('[generate-roadmap] DAG validation warnings:', dagValidation.warnings);
        }

        const edges: DependencyViewEdge[] = dagValidation.validDependencies.map((dep, idx) => ({
          id: `edge_${Date.now()}_${idx}`,
          fromTaskId: dep.source,
          toTaskId: dep.target,
          kind: 'hard' as const,
          createdAt: now,
        }));

        const finalProjectName = existingProject ? existingProject.project.name : (plan.name || topicName);

        const dependencyView: DependencyView = {
          id: graphId,
          projectId,
          name: '技能拓扑树',
          description: `基于《${finalProjectName}》由沙箱与大模型深度解构构建的认知进阶路径`,
          dimension: null,
          revision: 1,
          nodes,
          edges,
          createdAt: now,
          updatedAt: now,
        };

        const projectData: ProjectData = {
          version: 1,
          project: {
            id: projectId,
            name: finalProjectName,
            description: plan.description || existingProject?.project?.description || '根据教材自动提炼生成的专属技能树',
            projectType: 'skill-tree',
            status: 'active',
            startDate: existingProject?.project?.startDate || now,
            targetDate: existingProject?.project?.targetDate || '',
            userId: user.id, // Strictly isolated per user!
            createdAt: existingProject?.project?.createdAt || now,
            updatedAt: now,
          },
          milestones,
          tasks,
          tags: existingProject?.tags || [],
          dependencyViews: [dependencyView],
        };

        await storage.saveFullProject(projectData);

        // Auto-bind source document(s) to this project
        if (Array.isArray(documentIds)) {
          for (const docId of documentIds) {
            await documentService.update(user.id, docId, {
              projectId,
              projectName: finalProjectName,
            }).catch(() => {});
          }
        }

        if (isStream) {
          res.write(`data: ${JSON.stringify({ type: 'done', data: projectData, dagWarnings: dagValidation.warnings })}\n\n`);
          res.end();
        } else {
          res.json({ success: true, data: projectData, dagWarnings: dagValidation.warnings });
        }
      } catch (err: any) {
        console.error('generate-roadmap error:', err);
        if (isStream) {
          res.write(`data: ${JSON.stringify({ type: 'error', error: err.message || '生成技能树失败' })}\n\n`);
          res.end();
        } else {
          res.status(500).json({ error: err.message || '生成技能树失败' });
        }
      }
    });

    app.get('/api/projects', async (req, res) => {
      try {
        const user = getAuthUser(req);
        const projects = await storage.listProjects(user?.id);
        res.json(projects);
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/projects/:id', async (req, res) => {
      try {
        const user = getAuthUser(req);
        const project = await storage.readProject(req.params.id, user?.id);
        if (!project) {
          res.status(404).json({ error: 'Project not found' });
          return;
        }
        res.json(project);
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.use('/api/projects/:projectId/dependency-views', async (req, res, next) => {
      if (!(await requireProjectAccess(req, res, req.params.projectId))) return;
      next();
    });

    app.use('/api/projects/:projectId/tags', async (req, res, next) => {
      if (!(await requireProjectAccess(req, res, req.params.projectId))) return;
      next();
    });

    app.get('/api/projects/:projectId/dependency-views', async (req, res) => {
      try {
        const result = await dependencyViewService.list(req.params.projectId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/projects/:projectId/dependency-views', async (req, res) => {
      try {
        const result = await dependencyViewService.create(req.params.projectId, req.body);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/projects/:projectId/dependency-views/:viewId', async (req, res) => {
      try {
        const result = await dependencyViewService.get(req.params.projectId, req.params.viewId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/projects/:projectId/dependency-views/:viewId', async (req, res) => {
      try {
        const result = await dependencyViewService.update(req.params.projectId, req.params.viewId, req.body);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.delete('/api/projects/:projectId/dependency-views/:viewId', async (req, res) => {
      try {
        const result = await dependencyViewService.delete(req.params.projectId, req.params.viewId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/projects/:projectId/dependency-views/:viewId/nodes', async (req, res) => {
      try {
        const result = await dependencyViewService.addNode(req.params.projectId, req.params.viewId, req.body);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/projects/:projectId/dependency-views/:viewId/nodes/:taskId', async (req, res) => {
      try {
        const result = await dependencyViewService.updateNode(
          req.params.projectId,
          req.params.viewId,
          req.params.taskId,
          req.body
        );
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/projects/:projectId/dependency-views/:viewId/nodes', async (req, res) => {
      try {
        const result = await dependencyViewService.batchUpdateNodes(
          req.params.projectId,
          req.params.viewId,
          req.body
        );
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.delete('/api/projects/:projectId/dependency-views/:viewId/nodes/:taskId', async (req, res) => {
      try {
        const result = await dependencyViewService.removeNode(req.params.projectId, req.params.viewId, req.params.taskId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/projects/:projectId/dependency-views/:viewId/edges', async (req, res) => {
      try {
        const result = await dependencyViewService.addEdge(req.params.projectId, req.params.viewId, req.body);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/projects/:projectId/dependency-views/:viewId/edges/:edgeId', async (req, res) => {
      try {
        const result = await dependencyViewService.updateEdge(
          req.params.projectId,
          req.params.viewId,
          req.params.edgeId,
          req.body
        );
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.delete('/api/projects/:projectId/dependency-views/:viewId/edges/:edgeId', async (req, res) => {
      try {
        const result = await dependencyViewService.removeEdge(req.params.projectId, req.params.viewId, req.params.edgeId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: unwrapDependencyViewMutation(result.data) });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/projects/:projectId/dependency-views/:viewId/analyze', async (req, res) => {
      try {
        const result = await dependencyViewService.analyze(req.params.projectId, req.params.viewId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: result.data });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/tasks', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (requireAuthMode && !user) {
          res.status(401).json({ error: '未登录或登录已过期' });
          return;
        }
        const filters: Record<string, unknown> = { ...req.query, userId: user?.id };

        // Convert includeCompleted from string to boolean
        if (filters.includeCompleted !== undefined) {
          filters.includeCompleted = filters.includeCompleted === 'true';
        }

        const tasks = await storage.searchTasks(filters as any);
        res.json(tasks);
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    // ==========================================
    // Annotations & Questions APIs for Agent Pairing
    // ==========================================
    const notesDir = process.env.NOTES_DIR
      ? path.resolve(process.env.NOTES_DIR)
      : path.join(aiConfigDir, 'notes');
    const annotationsFile = path.join(notesDir, 'user_annotations.json');
    const annotationsMdFile = path.join(notesDir, '我的学习批注与疑问.md');

    function loadAnnotations(): any[] {
      try {
        if (!fs.existsSync(annotationsFile)) return [];
        return JSON.parse(fs.readFileSync(annotationsFile, 'utf-8'));
      } catch {
        return [];
      }
    }

    function syncAnnotationsToFile(list: any[]) {
      try {
        if (!fs.existsSync(notesDir)) {
          fs.mkdirSync(notesDir, { recursive: true });
        }
        fs.writeFileSync(annotationsFile, JSON.stringify(list, null, 2), 'utf-8');

        let md = '# 我的学习批注与疑问清单 (实时同步)\n\n';
        md += '> **说明**：你在 Web 端对讲义任何划词产生的批注和疑问都会自动同步于此，支持通过 AI 导师一键解析！\n\n';
        md += `*最近更新时间：${new Date().toLocaleString('zh-CN')}*\n\n---\n\n`;

        if (list.length === 0) {
          md += '*当前暂无批注记录。在课程讲义中用鼠标划选任意文字，即可添加批注！*\n';
        } else {
          const groups: Record<string, any[]> = {};
          for (const item of list) {
            const title = item.taskTitle || '未分类模块';
            if (!groups[title]) groups[title] = [];
            groups[title].push(item);
          }
          for (const [title, items] of Object.entries(groups)) {
            md += `### 【${title}】\n\n`;
            items.forEach((it, idx) => {
              md += `#### 疑问 ${idx + 1}（${it.createdAt || ''}）\n`;
              md += `> **划选原文**：\n> \`\`\`text\n> ${it.selectedText}\n> \`\`\`\n\n`;
              md += `**我的问题/批注**：\n**${it.comment}**\n\n`;
              md += `---\n\n`;
            });
          }
        }
        fs.writeFileSync(annotationsMdFile, md, 'utf-8');
      } catch (err) {
        console.error('Failed to sync annotations to file:', err);
      }
    }

    app.get('/api/annotations', (req, res) => {
      try {
        const user = getAuthUser(req);
        if (requireAuthMode && !user) {
          res.status(401).json({ error: '未登录或登录已过期' });
          return;
        }
        let list = loadAnnotations();
        if (user) {
          list = list.filter((item: any) => !item.userId || item.userId === user.id);
        } else {
          list = list.filter((item: any) => !item.userId);
        }
        res.json({ success: true, data: list });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/annotations', (req, res) => {
      try {
        const user = getAuthUser(req);
        if (requireAuthMode && !user) {
          res.status(401).json({ error: '未登录或登录已过期' });
          return;
        }
        const { taskId, taskTitle, selectedText, comment, aiResponse, aiStatus } = req.body;
        if (!selectedText) {
          res.status(400).json({ error: 'selectedText is required' });
          return;
        }
        const list = loadAnnotations();
        const newAnnotation = {
          id: 'ann_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
          userId: user ? user.id : undefined,
          taskId: taskId || '',
          taskTitle: taskTitle || '',
          selectedText: selectedText.trim(),
          comment: (comment || '').trim(),
          aiResponse: aiResponse || undefined,
          aiStatus: aiStatus || (aiResponse ? 'answered' : 'idle'),
          createdAt: new Date().toLocaleString('zh-CN'),
          status: 'pending'
        };
        list.unshift(newAnnotation);
        syncAnnotationsToFile(list);
        res.json({ success: true, data: newAnnotation });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/annotations/:id', (req, res) => {
      try {
        const user = getAuthUser(req);
        const { id } = req.params;
        const { comment, aiResponse, aiStatus } = req.body;
        let list = loadAnnotations();
        const index = list.findIndex((it: any) => it.id === id);
        if (index === -1) {
          res.status(404).json({ error: '批注未找到' });
          return;
        }
        if (list[index].userId && list[index].userId !== user?.id) {
          res.status(403).json({ error: '无权修改其他用户的批注' });
          return;
        }
        if (comment !== undefined) list[index].comment = comment;
        if (aiResponse !== undefined) list[index].aiResponse = aiResponse;
        if (aiStatus !== undefined) list[index].aiStatus = aiStatus;
        list[index].updatedAt = new Date().toLocaleString('zh-CN');
        syncAnnotationsToFile(list);
        res.json({ success: true, data: list[index] });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.delete('/api/annotations/:id', (req, res) => {
      try {
        const user = getAuthUser(req);
        const { id } = req.params;
        let list = loadAnnotations();
        const target = list.find((it: any) => it.id === id);
        if (target && target.userId && target.userId !== user?.id) {
          res.status(403).json({ error: '无权删除其他用户的批注' });
          return;
        }
        list = list.filter((item: any) => item.id !== id);
        syncAnnotationsToFile(list);
        res.json({ success: true });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/projects', async (req, res) => {
      try {
        const user = getAuthUser(req);
        const project = await storage.createProject(req.body, user?.id);
        res.json({ success: true, data: project });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/projects', async (req, res) => {
      try {
        const user = getAuthUser(req);
        const { projectId, ...updateData } = req.body;
        if (!(await requireProjectAccess(req, res, projectId))) return;
        const project = await storage.updateProject(projectId, updateData, user?.id);
        res.json({ success: true, data: project });
      } catch (error) {
        const msg = (error as Error).message;
        res.status(msg.includes('无权') ? 403 : 500).json({ error: msg });
      }
    });

    app.delete('/api/projects', async (req, res) => {
      try {
        const user = getAuthUser(req);
        const { projectId } = req.query;
        if (!(await requireProjectAccess(req, res, projectId as string))) return;
        await storage.deleteProject(projectId as string, user?.id);
        res.json({ success: true });
      } catch (error) {
        const msg = (error as Error).message;
        res.status(msg.includes('无权') ? 403 : 500).json({ error: msg });
      }
    });

    app.post('/api/tasks', async (req, res) => {
      try {
        const { projectId, ...taskData } = req.body;
        if (!(await requireProjectAccess(req, res, projectId))) return;
        const result = await TaskService.create(projectId, taskData);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: result.data });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/tasks', async (req, res) => {
      try {
        const { projectId, taskId, ...updateData } = req.body;
        if (!(await requireProjectAccess(req, res, projectId))) return;
        const result = await TaskService.update(projectId, taskId, updateData);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }

        // Asynchronously sync updated task note to Obsidian Vault
        if (result.data) {
          storage.readProject(projectId).then((proj) => {
            if (proj?.project) {
              vaultService.syncTaskNote(proj.project, result.data!).catch(e => {
                console.warn('[Vault] Auto-sync on task update failed:', e);
              });
            }
          }).catch(() => {});
        }

        res.json({ success: true, data: result.data });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.delete('/api/tasks', async (req, res) => {
      try {
        const { projectId, taskId } = req.query;
        if (!(await requireProjectAccess(req, res, projectId as string))) return;
        const result = await TaskService.delete(projectId as string, taskId as string);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    // ==========================================
    // Obsidian Vault & Syncthing Integration APIs
    // ==========================================
    app.get('/api/vault/status', (req, res) => {
      if (requireAuthMode && !getAuthUser(req)) {
        res.status(401).json({ available: false, error: '未登录或登录已过期' });
        return;
      }
      try {
        const status = vaultService.getStatus();
        res.json(status);
      } catch (err: any) {
        res.status(500).json({ available: false, error: err.message });
      }
    });

    app.post('/api/vault/sync-task', async (req, res) => {
      try {
        const { projectId, taskId } = req.body;
        if (!projectId || !taskId) {
          res.status(400).json({ success: false, error: '缺少 projectId 或 taskId' });
          return;
        }
        if (!(await requireProjectAccess(req, res, projectId))) return;

        const projectData = await storage.readProject(projectId);
        if (!projectData?.project) {
          res.status(404).json({ success: false, error: '未找到对应项目' });
          return;
        }

        const taskResult = await TaskService.get(projectId, taskId);
        if (!taskResult.success || !taskResult.data) {
          res.status(404).json({ success: false, error: '未找到对应节点' });
          return;
        }

        // Extract incoming & outgoing relations from views
        const views = projectData.dependencyViews || [];
        const incoming: string[] = [];
        const outgoing: string[] = [];
        const taskMap = new Map<string, string>();
        for (const t of projectData.tasks) {
          taskMap.set(t.id, t.title);
        }

        for (const v of views) {
          for (const edge of v.edges) {
            if (edge.toTaskId === taskId && taskMap.has(edge.fromTaskId)) {
              incoming.push(taskMap.get(edge.fromTaskId)!);
            }
            if (edge.fromTaskId === taskId && taskMap.has(edge.toTaskId)) {
              outgoing.push(taskMap.get(edge.toTaskId)!);
            }
          }
        }

        const syncResult = await vaultService.syncTaskNote(
          projectData.project,
          taskResult.data,
          {
            incoming: Array.from(new Set(incoming)),
            outgoing: Array.from(new Set(outgoing)),
          }
        );

        res.json(syncResult);
      } catch (err: any) {
        console.error('sync-task vault error:', err);
        res.status(500).json({ success: false, error: err.message });
      }
    });

    app.post('/api/vault/sync-project', async (req, res) => {
      try {
        const { projectId } = req.body;
        if (!projectId) {
          res.status(400).json({ success: false, error: '缺少 projectId' });
          return;
        }
        if (!(await requireProjectAccess(req, res, projectId))) return;

        const projectData = await storage.readProject(projectId);
        if (!projectData?.project) {
          res.status(404).json({ success: false, error: '未找到对应项目' });
          return;
        }

        const views = projectData.dependencyViews || [];
        const edges: Array<{ fromTaskId: string; toTaskId: string }> = [];
        for (const v of views) {
          for (const e of v.edges) {
            edges.push({ fromTaskId: e.fromTaskId, toTaskId: e.toTaskId });
          }
        }

        const result = await vaultService.syncProjectAll(
          projectData.project,
          projectData.tasks,
          edges
        );

        res.json(result);
      } catch (err: any) {
        console.error('sync-project vault error:', err);
        res.status(500).json({ success: false, error: err.message });
      }
    });

    app.get('/api/vault/read-task', async (req, res) => {
      try {
        const { projectId, taskId } = req.query;
        if (!projectId || !taskId) {
          res.status(400).json({ exists: false, error: '缺少参数' });
          return;
        }
        if (!(await requireProjectAccess(req, res, projectId as string))) return;

        const projectData = await storage.readProject(projectId as string);
        if (!projectData?.project) {
          res.status(404).json({ exists: false, error: '项目不存在' });
          return;
        }

        const taskResult = await TaskService.get(projectId as string, taskId as string);
        if (!taskResult.success || !taskResult.data) {
          res.status(404).json({ exists: false, error: '任务不存在' });
          return;
        }

        const readResult = vaultService.readTaskNote(projectData.project, taskResult.data);
        res.json(readResult);
      } catch (err: any) {
        res.status(500).json({ exists: false, error: err.message });
      }
    });

    app.post('/api/projects/:projectId/tags', async (req, res) => {
      try {
        const { projectId } = req.params;
        const result = await tagService.create(projectId, req.body);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: result.data });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/projects/:projectId/tags', async (req, res) => {
      try {
        const { projectId } = req.params;
        const result = await tagService.list(projectId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: result.data });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.put('/api/projects/:projectId/tags/:tagId', async (req, res) => {
      try {
        const { projectId, tagId } = req.params;
        const result = await tagService.update(projectId, tagId, req.body);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: result.data });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.delete('/api/projects/:projectId/tags/:tagId', async (req, res) => {
      try {
        const { projectId, tagId } = req.params;
        const result = await tagService.delete(projectId, tagId);
        if (!result.success) {
          const statusCode = result.code === 'NOT_FOUND' ? 404 : 400;
          res.status(statusCode).json({ error: result.error });
          return;
        }
        res.json({ success: true, data: result.data });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.get('/api/backup', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (requireAuthMode && !user) {
          res.status(401).json({ error: '未登录或登录已过期' });
          return;
        }
        const backup = await storage.exportAllData();
        const filteredProjects = backup.projects.filter((p) => {
          if (p.project.userId) {
            return Boolean(user && p.project.userId === user.id);
          }
          return !requireAuthMode;
        });
        const filename = `roadmap-skill-backup-${new Date().toISOString().split('T')[0]}.json`;
        res.setHeader('Content-Type', 'application/json');
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
        res.json({ ...backup, projects: filteredProjects });
      } catch (error) {
        res.status(500).json({ error: (error as Error).message });
      }
    });

    app.post('/api/backup', async (req, res) => {
      try {
        const user = getAuthUser(req);
        if (requireAuthMode && !user) {
          res.status(401).json({ error: '未登录或登录已过期' });
          return;
        }
        const incoming = req.body;
        if (Array.isArray(incoming?.projects)) {
          for (const proj of incoming.projects) {
            const id = proj?.project?.id;
            if (!id || typeof id !== 'string') continue;
            try {
              const existing = await storage.readProject(id);
              if (existing?.project.userId && existing.project.userId !== user?.id) {
                res.status(403).json({ success: false, error: '无权覆盖其他用户的项目备份' });
                return;
              }
            } catch {
              // Invalid project IDs are handled and reported by storage.importAllData
            }
          }
        }
        const result = await storage.importAllData(incoming);
        res.json(result);
      } catch (error) {
        res.status(400).json({
          success: false,
          error: (error as Error).message,
        });
      }
    });

    const distPath = resolveAppPath();
    app.use(express.static(distPath));

    app.get('*', (req, res) => {
      if (req.path.startsWith('/api')) {
        res.status(404).json({ error: 'API not found' });
        return;
      }
      res.sendFile(path.join(distPath, 'index.html'));
    });

    const server = app.listen(port, '127.0.0.1');

    server.once('listening', () => {
      console.error(`Web interface server running at http://localhost:${port}`);
      resolve(server);
    });

    server.once('error', (error: NodeJS.ErrnoException) => {
      if (error.code === 'EADDRINUSE') {
        reject(new Error(`Port ${port} is already in use`));
        return;
      }

      reject(error);
    });
  });
}

// Start server if run directly
if (process.argv[1]?.endsWith('server.js')) {
  const port = parseInt(process.argv[2] || '7860', 10);
  createServer(port).catch(err => {
    console.error('Failed to start server:', err);
    process.exit(1);
  });
}
