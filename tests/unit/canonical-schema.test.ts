import { describe, it, expect } from 'vitest';
import {
  GeneratedPlanSchema,
  TaskSchema,
  MilestoneSchema,
  ProjectSchema,
} from '../../src/models/index.js';
import { createServer } from '../../src/server.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';

describe('Canonical Zod schemas', () => {
  it('validates a well-formed GeneratedPlan with defaults and sourceRef', () => {
    const result = GeneratedPlanSchema.safeParse({
      name: 'OS Fundamentals',
      description: 'Core OS roadmap',
      milestones: [{ id: 'm1', title: 'Phase 1', order: 1, chapterIndices: [1, 2] }],
      tasks: [
        {
          id: 't1',
          title: 'Virtual Memory',
          milestoneId: 'm1',
          sourceRef: {
            documentId: 'doc_123',
            chapterIndex: 2,
            chapterTitle: 'Memory Management',
            pageRange: '40-68',
          },
        },
      ],
    });

    expect(result.success).toBe(true);
    if (result.success) {
      expect(result.data.tasks[0].priority).toBe('medium');
      expect(result.data.tasks[0].tags).toEqual([]);
      expect(result.data.dependencies).toEqual([]);
      expect(result.data.tasks[0].sourceRef?.documentId).toBe('doc_123');
    }
  });

  it('rejects GeneratedPlan without tasks or milestones or with invalid priority', () => {
    expect(
      GeneratedPlanSchema.safeParse({ milestones: [], tasks: [] }).success
    ).toBe(false);

    expect(
      GeneratedPlanSchema.safeParse({
        milestones: [{ id: 'm1', title: 'Phase 1' }],
        tasks: [{ id: 't1', title: 'Task 1', priority: 'urgent' }],
      }).success
    ).toBe(false);
  });

  it('validates canonical Task, Milestone, and Project schemas with extended optional fields', () => {
    const now = new Date().toISOString();
    expect(
      ProjectSchema.safeParse({
        id: 'p1',
        name: 'Book',
        description: '',
        status: 'active',
        startDate: '2026-01-01',
        targetDate: '2026-02-01',
        createdAt: now,
        updatedAt: now,
      }).success
    ).toBe(true);

    expect(
      MilestoneSchema.safeParse({
        id: 'm1',
        projectId: 'p1',
        title: 'Foundations',
        description: '',
        targetDate: '',
        status: 'planned',
        order: 1,
        completedAt: null,
        createdAt: now,
        updatedAt: now,
      }).success
    ).toBe(true);

    const taskParse = TaskSchema.safeParse({
      id: 't1',
      projectId: 'p1',
      title: 'Paging',
      description: 'Learn page tables',
      status: 'todo',
      priority: 'high',
      tags: ['ch2'],
      dueDate: null,
      assignee: null,
      milestoneId: 'm1',
      estimatedHours: 2.5,
      actualHours: null,
      startDate: null,
      sourceRef: {
        documentId: 'doc_1',
        chapterIndex: 2,
        pageRange: '10-25',
      },
      metadata: { origin: 'book-pipeline' },
      createdAt: now,
      updatedAt: now,
      completedAt: null,
    });
    expect(taskParse.success).toBe(true);
  });
});

describe('MCP template tools registration', () => {
  it('exposes list_templates, get_template, and apply_template', async () => {
    const server = createServer() as unknown as {
      _requestHandlers: Map<string, (req: unknown) => Promise<{ tools: Array<{ name: string }> }>>;
    };
    const handler = server._requestHandlers.get(ListToolsRequestSchema.shape.method.value);
    expect(handler).toBeDefined();
    const res = await handler!({ method: 'tools/list', params: {} });
    const names = res.tools.map((t) => t.name);
    expect(names).toContain('list_templates');
    expect(names).toContain('get_template');
    expect(names).toContain('apply_template');
  });
});
