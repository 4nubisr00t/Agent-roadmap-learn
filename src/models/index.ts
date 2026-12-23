/**
 * Data models and canonical Zod schemas for Roadmap Skill MCP Server
 * All dates are stored as ISO 8601 strings
 */

import { z } from 'zod';

export type ProjectType = 'roadmap' | 'skill-tree' | 'kanban';
export type ProjectStatus = 'active' | 'completed' | 'archived';
export type TaskStatus = 'todo' | 'in-progress' | 'review' | 'done';
export type TaskPriority = 'low' | 'medium' | 'high' | 'critical';
export type MilestoneStatus = 'planned' | 'active' | 'completed';

export const ProjectTypeSchema = z.enum(['roadmap', 'skill-tree', 'kanban']);
export const ProjectStatusSchema = z.enum(['active', 'completed', 'archived']);
export const TaskStatusSchema = z.enum(['todo', 'in-progress', 'review', 'done']);
export const TaskPrioritySchema = z.enum(['low', 'medium', 'high', 'critical']);
export const MilestoneStatusSchema = z.enum(['planned', 'active', 'completed']);

export interface TaskSourceRef {
  documentId: string;
  chapterIndex?: number;
  chapterTitle?: string;
  pageRange?: string;
}

export const TaskSourceRefSchema = z.object({
  documentId: z.string().min(1),
  chapterIndex: z.number().int().nonnegative().optional(),
  chapterTitle: z.string().optional(),
  pageRange: z.string().optional(),
});

export interface Project {
  id: string;
  name: string;
  description: string;
  projectType: ProjectType;
  status: ProjectStatus;
  startDate: string; // ISO 8601 date string
  targetDate: string; // ISO 8601 date string
  userId?: string; // Optional user ID for multi-tenant isolation
  createdAt: string; // ISO 8601 datetime string
  updatedAt: string; // ISO 8601 datetime string
}

export const ProjectSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  description: z.string(),
  projectType: ProjectTypeSchema.optional().default('roadmap'),
  status: ProjectStatusSchema,
  startDate: z.string(),
  targetDate: z.string(),
  userId: z.string().optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export interface Task {
  id: string;
  projectId: string;
  title: string;
  subtitle?: string; // One-line descriptive subtitle shown beneath the concise title
  description: string;
  status: TaskStatus;
  priority: TaskPriority;
  tags: string[]; // Array of tag IDs
  dueDate: string | null; // ISO 8601 date string or null
  assignee: string | null;
  milestoneId?: string | null;
  estimatedHours?: number | null;
  actualHours?: number | null;
  startDate?: string | null;
  sourceRef?: TaskSourceRef;
  metadata?: Record<string, unknown>;
  createdAt: string; // ISO 8601 datetime string
  updatedAt: string; // ISO 8601 datetime string
  completedAt: string | null; // ISO 8601 datetime string or null
}

export const TaskSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  description: z.string(),
  status: TaskStatusSchema,
  priority: TaskPrioritySchema,
  tags: z.array(z.string()),
  dueDate: z.string().nullable(),
  assignee: z.string().nullable(),
  milestoneId: z.string().nullable().optional(),
  estimatedHours: z.number().nullable().optional(),
  actualHours: z.number().nullable().optional(),
  startDate: z.string().nullable().optional(),
  sourceRef: TaskSourceRefSchema.optional(),
  metadata: z.record(z.unknown()).optional(),
  createdAt: z.string(),
  updatedAt: z.string(),
  completedAt: z.string().nullable(),
});

export interface DependencyViewNode {
  taskId: string;
  x: number;
  y: number;
  collapsed: boolean;
  note: string | null;
}

export interface DependencyViewEdge {
  id: string;
  fromTaskId: string;
  toTaskId: string;
  kind: 'hard';
  createdAt: string; // ISO 8601 datetime string
}

export interface DependencyView {
  id: string;
  projectId: string;
  name: string;
  description: string;
  dimension: string | null;
  createdAt: string; // ISO 8601 datetime string
  updatedAt: string; // ISO 8601 datetime string
  revision: number;
  nodes: DependencyViewNode[];
  edges: DependencyViewEdge[];
}

export interface Tag {
  id: string;
  name: string;
  color: string; // Hex color code (e.g., "#FF5733")
  description: string;
  createdAt: string; // ISO 8601 datetime string
}

export interface Milestone {
  id: string;
  projectId: string;
  title: string;
  description: string;
  targetDate: string; // ISO 8601 date string
  status?: MilestoneStatus;
  order?: number;
  completedAt: string | null; // ISO 8601 datetime string or null
  createdAt: string; // ISO 8601 datetime string
  updatedAt: string; // ISO 8601 datetime string
}

export const MilestoneSchema = z.object({
  id: z.string().min(1),
  projectId: z.string().min(1),
  title: z.string().min(1),
  description: z.string(),
  targetDate: z.string(),
  status: MilestoneStatusSchema.optional(),
  order: z.number().int().nonnegative().optional(),
  completedAt: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

export const GeneratedPlanMilestoneSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  order: z.number().int().nonnegative().optional(),
  chapterIndices: z.array(z.number().int()).optional(),
});

export const GeneratedPlanTaskSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  subtitle: z.string().optional(),
  description: z.string().optional(),
  summary: z.string().optional(),
  milestoneId: z.string().optional(),
  chapterIndex: z.number().int().optional(),
  priority: TaskPrioritySchema.optional().default('medium'),
  tags: z.array(z.string()).optional().default([]),
  sourceRef: TaskSourceRefSchema.optional(),
});

export const GeneratedPlanDependencySchema = z.object({
  source: z.string().min(1),
  target: z.string().min(1),
  type: z.string().optional(),
});

export const GeneratedPlanSchema = z.object({
  name: z.string().optional(),
  description: z.string().optional(),
  milestones: z.array(GeneratedPlanMilestoneSchema).min(1, 'Plan must include at least one milestone'),
  tasks: z.array(GeneratedPlanTaskSchema).min(1, 'Plan must include at least one task'),
  dependencies: z.array(GeneratedPlanDependencySchema).optional().default([]),
});

export type GeneratedPlan = z.infer<typeof GeneratedPlanSchema>;
export type GeneratedPlanMilestone = z.infer<typeof GeneratedPlanMilestoneSchema>;
export type GeneratedPlanTask = z.infer<typeof GeneratedPlanTaskSchema>;
export type GeneratedPlanDependency = z.infer<typeof GeneratedPlanDependencySchema>;

export interface ProjectData {
  version: number;
  project: Project;
  milestones: Milestone[];
  tasks: Task[];
  tags: Tag[];
  dependencyViews: DependencyView[];
}

// Filter types for search operations
export interface TaskSearchFilters {
  projectId?: string;
  userId?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  tags?: string[];
  assignee?: string;
  dueBefore?: string; // ISO 8601 date string
  dueAfter?: string; // ISO 8601 date string
  searchText?: string;
  includeCompleted?: boolean; // Whether to include completed (done) tasks, default: false
}

// Input types for creating/updating entities
export interface CreateProjectInput {
  name: string;
  description: string;
  projectType: ProjectType;
  startDate: string;
  targetDate: string;
}

export interface UpdateProjectInput {
  name?: string;
  description?: string;
  projectType?: ProjectType;
  status?: ProjectStatus;
  startDate?: string;
  targetDate?: string;
}

export interface CreateTaskInput {
  projectId: string;
  title: string;
  description: string;
  priority?: TaskPriority;
  tags?: string[];
  dueDate?: string;
  assignee?: string;
}

export interface UpdateTaskInput {
  title?: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  tags?: string[];
  dueDate?: string | null;
  assignee?: string | null;
  milestoneId?: string | null;
  sourceRef?: TaskSourceRef | null;
}

export interface CreateDependencyViewInput {
  projectId: string;
  name: string;
  description: string;
  dimension?: string | null;
}

export interface UpdateDependencyViewInput {
  name?: string;
  description?: string;
  dimension?: string | null;
}

export interface AddDependencyViewNodeInput {
  taskId: string;
  x?: number;
  y?: number;
  collapsed?: boolean;
  note?: string | null;
}

export interface UpdateDependencyViewNodeInput {
  x?: number;
  y?: number;
  collapsed?: boolean;
  note?: string | null;
}

export interface AddDependencyViewEdgeInput {
  fromTaskId: string;
  toTaskId: string;
}

export interface UpdateDependencyViewEdgeInput {
  fromTaskId?: string;
  toTaskId?: string;
}

export interface DependencyViewAnalysis {
  viewId: string;
  revision: number;
  topologicalOrder: string[];
  layers: string[][];
  readyTaskIds: string[];
  blockedTaskIds: string[];
  roots: string[];
  leaves: string[];
  isolatedTaskIds: string[];
}

export interface CreateTagInput {
  projectId: string;
  name: string;
  color?: string;
  description?: string;
}

export interface CreateMilestoneInput {
  projectId: string;
  title: string;
  description: string;
  targetDate: string;
}


// Summary types for compact tool responses (verbose=false)
export interface TaskSummary {
  id: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  assignee: string | null;
  tags: string[];
}

export interface ProjectSummary {
  id: string;
  name: string;
  projectType: ProjectType;
  status: ProjectStatus;
  targetDate: string;
  taskCount: number;
  dependencyViewCount?: number;
  tags?: Array<{ id: string; name: string; color: string }>;
}
