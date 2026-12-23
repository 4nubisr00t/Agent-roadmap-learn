import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { validateAndRepairDag } from '../../src/utils/dag-validator.js';
import { VaultService } from '../../src/services/vault-service.js';
import { createServer } from '../../src/server.js';
import { storage } from '../../src/storage/index.js';
import { ListToolsRequestSchema } from '@modelcontextprotocol/sdk/types.js';
import { syncTaskNoteToVaultTool, getTaskSourceContextTool } from '../../src/tools/vault-tools.js';
import type { Task } from '../../src/models/index.js';

describe('validateAndRepairDag', () => {
  it('removes self-loops, dangling dependencies, and duplicate edges', () => {
    const result = validateAndRepairDag(
      [{ id: 'a' }, { id: 'b' }, { id: 'c' }],
      [
        { source: 'a', target: 'a' },
        { source: 'a', target: 'missing' },
        { source: 'a', target: 'b' },
        { source: 'a', target: 'b' },
        { source: 'b', target: 'c' },
      ]
    );

    expect(result.repaired).toBe(true);
    expect(result.stats.removedSelfLoops).toBe(1);
    expect(result.stats.removedDangling).toBe(1);
    expect(result.stats.removedDuplicates).toBe(1);
    expect(result.stats.brokenCycles).toBe(0);
    expect(result.validDependencies).toEqual([
      { source: 'a', target: 'b' },
      { source: 'b', target: 'c' },
    ]);
    expect(result.topologicalOrder).toEqual(['a', 'b', 'c']);
    expect(result.layers).toEqual([['a'], ['b'], ['c']]);
    expect(result.orphanTaskIds).toEqual([]);
  });

  it('deterministically breaks cycles and records warnings', () => {
    const result = validateAndRepairDag(
      [{ id: 't1' }, { id: 't2' }, { id: 't3' }, { id: 't_orphan' }],
      [
        { source: 't1', target: 't2' },
        { source: 't2', target: 't3' },
        { source: 't3', target: 't1' },
      ]
    );

    expect(result.repaired).toBe(true);
    expect(result.stats.brokenCycles).toBe(1);
    expect(result.validDependencies).toEqual([
      { source: 't1', target: 't2' },
      { source: 't2', target: 't3' },
    ]);
    expect(result.topologicalOrder).toContain('t1');
    expect(result.topologicalOrder).toContain('t2');
    expect(result.topologicalOrder).toContain('t3');
    expect(result.topologicalOrder).toHaveLength(4);
    expect(result.topologicalOrder.indexOf('t1')).toBeLessThan(result.topologicalOrder.indexOf('t2'));
    expect(result.topologicalOrder.indexOf('t2')).toBeLessThan(result.topologicalOrder.indexOf('t3'));
    expect(result.orphanTaskIds).toEqual(['t_orphan']);
    expect(result.warnings.some((w) => w.includes('环路'))).toBe(true);
    expect(result.warnings.some((w) => w.includes('孤立节点'))).toBe(true);
  });
});

describe('VaultService task.id-keyed sync', () => {
  let tempVault: string;
  let prevVaultEnv: string | undefined;

  beforeEach(() => {
    tempVault = fs.mkdtempSync(path.join(os.tmpdir(), 'roadmap-vault-test-'));
    prevVaultEnv = process.env.OBSIDIAN_VAULT_PATH;
    process.env.OBSIDIAN_VAULT_PATH = tempVault;
  });

  afterEach(() => {
    if (prevVaultEnv === undefined) {
      delete process.env.OBSIDIAN_VAULT_PATH;
    } else {
      process.env.OBSIDIAN_VAULT_PATH = prevVaultEnv;
    }
    fs.rmSync(tempVault, { recursive: true, force: true });
  });

  function makeTask(overrides: Partial<Task> & { id: string; title: string }): Task {
    const now = new Date().toISOString();
    return {
      projectId: 'proj_test',
      description: 'Original note content',
      status: 'in-progress',
      priority: 'high',
      tags: ['ch1'],
      dueDate: null,
      assignee: null,
      createdAt: now,
      updatedAt: now,
      completedAt: null,
      ...overrides,
    };
  }

  it('writes sourceRef frontmatter and renames note cleanly without leaving orphan files', async () => {
    const service = new VaultService();
    const project = { id: 'proj_test', name: 'TestBook' };

    const first = await service.syncTaskNote(
      project,
      makeTask({
        id: 'task_alpha_001',
        title: 'Old Title',
        sourceRef: {
          documentId: 'doc_book_1',
          chapterIndex: 3,
          chapterTitle: 'Memory Paging',
          pageRange: '42-68',
        },
      })
    );
    expect(first.success).toBe(true);
    expect(first.filePath).toBeTruthy();

    const rawFirst = fs.readFileSync(first.filePath!, 'utf-8');
    expect(rawFirst).toContain('id: "task_alpha_001"');
    expect(rawFirst).toContain('sourceDocumentId: "doc_book_1"');
    expect(rawFirst).toContain('sourceChapterIndex: 3');
    expect(rawFirst).toContain('sourcePageRange: "42-68"');

    const renamed = await service.syncTaskNote(
      project,
      makeTask({
        id: 'task_alpha_001',
        title: 'New Title',
        description: 'Updated body',
      })
    );
    expect(renamed.success).toBe(true);
    expect(renamed.renamedFrom).toBe(first.filePath);
    expect(fs.existsSync(first.filePath!)).toBe(false);
    expect(fs.existsSync(renamed.filePath!)).toBe(true);

    const projectDir = path.dirname(renamed.filePath!);
    const mdFiles = fs.readdirSync(projectDir).filter((f) => f.endsWith('.md'));
    expect(mdFiles).toEqual(['New Title.md']);

    const readBack = service.readTaskNote(project, { id: 'task_alpha_001', title: 'Anything Else' });
    expect(readBack.exists).toBe(true);
    expect(readBack.content).toContain('Updated body');
  });

  it('disambiguates identical titles so two distinct tasks never overwrite each other', async () => {
    const service = new VaultService();
    const project = { id: 'proj_test', name: 'CollisionBook' };

    const res1 = await service.syncTaskNote(
      project,
      makeTask({ id: 'task_first_aaaa11', title: 'Overview', description: 'First overview' })
    );
    const res2 = await service.syncTaskNote(
      project,
      makeTask({ id: 'task_second_bbbb22', title: 'Overview', description: 'Second overview' })
    );

    expect(res1.success).toBe(true);
    expect(res2.success).toBe(true);
    expect(res1.filePath).not.toBe(res2.filePath);
    expect(fs.readFileSync(res1.filePath!, 'utf-8')).toContain('First overview');
    expect(fs.readFileSync(res2.filePath!, 'utf-8')).toContain('Second overview');
  });
});

describe('MCP Vault & Source tools', () => {
  let tempVault: string;
  let prevVaultEnv: string | undefined;
  let createdProjectId: string | null = null;

  beforeEach(() => {
    tempVault = fs.mkdtempSync(path.join(os.tmpdir(), 'roadmap-mcp-vault-'));
    prevVaultEnv = process.env.OBSIDIAN_VAULT_PATH;
    process.env.OBSIDIAN_VAULT_PATH = tempVault;
  });

  afterEach(async () => {
    if (createdProjectId) {
      await storage.deleteProject(createdProjectId).catch(() => {});
      createdProjectId = null;
    }
    if (prevVaultEnv === undefined) {
      delete process.env.OBSIDIAN_VAULT_PATH;
    } else {
      process.env.OBSIDIAN_VAULT_PATH = prevVaultEnv;
    }
    fs.rmSync(tempVault, { recursive: true, force: true });
  });

  it('registers sync_task_note_to_vault and get_task_source_context', async () => {
    const server = createServer() as unknown as {
      _requestHandlers: Map<string, (req: unknown) => Promise<{ tools: Array<{ name: string }> }>>;
    };
    const handler = server._requestHandlers.get(ListToolsRequestSchema.shape.method.value);
    const res = await handler!({ method: 'tools/list', params: {} });
    const names = res.tools.map((t) => t.name);
    expect(names).toContain('sync_task_note_to_vault');
    expect(names).toContain('get_task_source_context');
  });

  it('syncs task note to vault, optionally marks completed, and returns sourceRef', async () => {
    const projData = await storage.createProject({
      name: 'MCP Vault Test Project',
      description: 'Testing vault sync',
      projectType: 'skill-tree',
      startDate: '2026-01-01',
      targetDate: '2026-02-01',
    });
    createdProjectId = projData.project.id;

    const now = new Date().toISOString();
    const taskId = `task_mcp_${Date.now()}`;
    await storage.mutateProject(createdProjectId, async (data) => {
      data.tasks.push({
        id: taskId,
        projectId: createdProjectId!,
        title: 'TCP Handshake',
        description: 'Initial outline',
        status: 'in-progress',
        priority: 'high',
        tags: ['net'],
        dueDate: null,
        assignee: null,
        sourceRef: {
          documentId: 'doc_net_1',
          chapterIndex: 4,
          chapterTitle: 'Transport Layer',
          pageRange: '100-120',
        },
        createdAt: now,
        updatedAt: now,
        completedAt: null,
      });
      return { result: data, shouldSave: true };
    });

    const sourceRes = await getTaskSourceContextTool.execute({
      projectId: createdProjectId,
      taskId,
    });
    expect(sourceRes.success).toBe(true);
    expect(sourceRes.data?.sourceRef?.chapterTitle).toBe('Transport Layer');

    const syncRes = await syncTaskNoteToVaultTool.execute({
      projectId: createdProjectId,
      taskId,
      content: '### Finalized Notes\nThree-way handshake: SYN, SYN-ACK, ACK.',
      markCompleted: true,
    });
    expect(syncRes.success).toBe(true);
    expect(syncRes.data?.status).toBe('done');
    expect(fs.existsSync(syncRes.data!.filePath!)).toBe(true);
    const written = fs.readFileSync(syncRes.data!.filePath!, 'utf-8');
    expect(written).toContain(`id: "${taskId}"`);
    expect(written).toContain('Three-way handshake');
  });
});
