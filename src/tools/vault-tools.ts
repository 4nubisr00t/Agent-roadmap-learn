import { z } from 'zod';
import { storage } from '../storage/index.js';
import { TaskService } from '../services/task-service.js';
import { vaultService } from '../services/vault-service.js';
import { documentService } from '../services/document-service.js';
import { ragService } from '../services/rag-service.js';

export const syncTaskNoteToVaultTool = {
  name: 'sync_task_note_to_vault',
  description:
    'Write or update a finalized Markdown knowledge note for a roadmap task into the Obsidian vault, stably keyed by task.id in YAML frontmatter (prevents orphan files on rename and collisions on duplicate titles). Optionally updates the task description and marks the task completed.',
  inputSchema: z.object({
    projectId: z.string().min(1, 'Project ID is required'),
    taskId: z.string().min(1, 'Task ID is required'),
    content: z.string().optional().describe('Optional finalized Markdown note body to save to the task before syncing'),
    markCompleted: z.boolean().optional().default(false).describe('Whether to mark the task status as done before syncing'),
  }),
  async execute(input: {
    projectId: string;
    taskId: string;
    content?: string;
    markCompleted?: boolean;
  }) {
    const projectData = await storage.readProject(input.projectId);
    if (!projectData?.project) {
      return { success: false, error: `Project not found: ${input.projectId}` };
    }

    const existingTaskRes = await TaskService.get(input.projectId, input.taskId);
    if (!existingTaskRes.success || !existingTaskRes.data) {
      return { success: false, error: `Task not found: ${input.taskId}` };
    }

    let task = existingTaskRes.data;
    if (input.content !== undefined || input.markCompleted) {
      const updateRes = await TaskService.update(input.projectId, input.taskId, {
        ...(input.content !== undefined ? { description: input.content } : {}),
        ...(input.markCompleted ? { status: 'done' as const } : {}),
      });
      if (!updateRes.success) {
        return {
          success: false,
          error: updateRes.error || 'Failed to update task before syncing to vault',
        };
      }
      if (!updateRes.data) {
        return {
          success: false,
          error: 'Failed to update task before syncing to vault',
        };
      }
      task = updateRes.data;
    }

    const views = projectData.dependencyViews || [];
    const taskTitleMap = new Map<string, string>();
    for (const t of projectData.tasks) {
      taskTitleMap.set(t.id, t.id === task.id ? task.title : t.title);
    }

    const incoming: string[] = [];
    const outgoing: string[] = [];
    for (const view of views) {
      for (const edge of view.edges) {
        if (edge.toTaskId === task.id && taskTitleMap.has(edge.fromTaskId)) {
          incoming.push(taskTitleMap.get(edge.fromTaskId)!);
        }
        if (edge.fromTaskId === task.id && taskTitleMap.has(edge.toTaskId)) {
          outgoing.push(taskTitleMap.get(edge.toTaskId)!);
        }
      }
    }

    const syncResult = await vaultService.syncTaskNote(projectData.project, task, {
      incoming: Array.from(new Set(incoming)),
      outgoing: Array.from(new Set(outgoing)),
    });

    if (!syncResult.success) {
      return {
        success: false,
        error: syncResult.error || 'Failed to sync task note to Obsidian vault',
      };
    }

    return {
      success: true,
      data: {
        taskId: task.id,
        title: task.title,
        status: task.status,
        filePath: syncResult.filePath,
        relativePath: syncResult.relativePath,
        renamedFrom: syncResult.renamedFrom,
      },
    };
  },
};

export const getTaskSourceContextTool = {
  name: 'get_task_source_context',
  description:
    'Retrieve a task sourceRef (documentId, chapterIndex, chapterTitle, pageRange) and, when available, the relevant excerpt from the linked textbook/document.',
  inputSchema: z.object({
    projectId: z.string().min(1, 'Project ID is required'),
    taskId: z.string().min(1, 'Task ID is required'),
  }),
  async execute(input: { projectId: string; taskId: string }) {
    const projectData = await storage.readProject(input.projectId);
    if (!projectData?.project) {
      return { success: false, error: `Project not found: ${input.projectId}` };
    }

    const taskRes = await TaskService.get(input.projectId, input.taskId);
    if (!taskRes.success || !taskRes.data) {
      return { success: false, error: `Task not found: ${input.taskId}` };
    }

    const task = taskRes.data;
    const ownerUserId = projectData.project.userId;
    let excerpt: string | null = null;

    if (task.sourceRef?.documentId && ownerUserId) {
      try {
        const doc = await documentService.get(ownerUserId, task.sourceRef.documentId);
        if (doc) {
          excerpt = await ragService.getPreciseContext(doc, {
            title: task.sourceRef.chapterTitle || task.title,
            description: task.description,
            tags: task.tags,
          });
        }
      } catch (err) {
        console.error('[MCP get_task_source_context] Document excerpt fetch skipped:', err);
      }
    }

    return {
      success: true,
      data: {
        taskId: task.id,
        title: task.title,
        sourceRef: task.sourceRef ?? null,
        excerpt,
      },
    };
  },
};
