/**
 * Deterministic DAG validator and repair utility for generated learning roadmaps.
 * Removes self-loops, dangling edges, duplicates, and breaks cycles deterministically.
 */

export interface DagTaskNode {
  id: string;
  milestoneId?: string | null;
}

export interface DagDependencyEdge {
  source: string;
  target: string;
  type?: string;
}

export interface DagValidationStats {
  removedSelfLoops: number;
  removedDangling: number;
  removedDuplicates: number;
  brokenCycles: number;
}

export interface DagValidationResult {
  validDependencies: DagDependencyEdge[];
  topologicalOrder: string[];
  layers: string[][];
  orphanTaskIds: string[];
  warnings: string[];
  repaired: boolean;
  stats: DagValidationStats;
}

/**
 * Validate and repair a set of tasks and prerequisite edges into a valid DAG.
 */
export function validateAndRepairDag(
  tasks: DagTaskNode[],
  dependencies: DagDependencyEdge[]
): DagValidationResult {
  const warnings: string[] = [];
  const stats: DagValidationStats = {
    removedSelfLoops: 0,
    removedDangling: 0,
    removedDuplicates: 0,
    brokenCycles: 0,
  };

  const taskOrder = new Map<string, number>();
  const taskIds: string[] = [];
  for (const task of tasks) {
    if (!taskOrder.has(task.id)) {
      taskOrder.set(task.id, taskIds.length);
      taskIds.push(task.id);
    }
  }
  const validIds = new Set(taskIds);

  // Step 1: Filter self-loops, dangling references, and duplicate edges
  const seenEdges = new Set<string>();
  const candidateEdges: DagDependencyEdge[] = [];

  for (const dep of dependencies) {
    if (!dep || typeof dep.source !== 'string' || typeof dep.target !== 'string') {
      stats.removedDangling++;
      warnings.push('已移除无效的空依赖边');
      continue;
    }

    if (dep.source === dep.target) {
      stats.removedSelfLoops++;
      warnings.push(`已移除自环依赖: ${dep.source} -> ${dep.target}`);
      continue;
    }

    if (!validIds.has(dep.source) || !validIds.has(dep.target)) {
      stats.removedDangling++;
      warnings.push(`已移除悬空依赖: ${dep.source} -> ${dep.target}`);
      continue;
    }

    const edgeKey = `${dep.source}\0${dep.target}`;
    if (seenEdges.has(edgeKey)) {
      stats.removedDuplicates++;
      continue;
    }
    seenEdges.add(edgeKey);
    candidateEdges.push({
      source: dep.source,
      target: dep.target,
      ...(dep.type ? { type: dep.type } : {}),
    });
  }

  // Step 2: Deterministic cycle breaking using DFS back-edge removal
  // Sort edges deterministically by (source order, target order)
  candidateEdges.sort((a, b) => {
    const sa = taskOrder.get(a.source) ?? 0;
    const sb = taskOrder.get(b.source) ?? 0;
    if (sa !== sb) return sa - sb;
    return (taskOrder.get(a.target) ?? 0) - (taskOrder.get(b.target) ?? 0);
  });

  const adj = new Map<string, string[]>();
  const canReach = (start: string, target: string): boolean => {
    const visited = new Set<string>();
    const stack = [start];
    while (stack.length > 0) {
      const node = stack.pop()!;
      if (node === target) return true;
      if (visited.has(node)) continue;
      visited.add(node);
      const nexts = adj.get(node);
      if (nexts) {
        for (const n of nexts) {
          if (!visited.has(n)) stack.push(n);
        }
      }
    }
    return false;
  };

  const validDependencies: DagDependencyEdge[] = [];
  for (const edge of candidateEdges) {
    // Adding edge (source -> target) creates a cycle iff target can already reach source
    if (canReach(edge.target, edge.source)) {
      stats.brokenCycles++;
      warnings.push(`检测到环路，已断开回边: ${edge.source} -> ${edge.target}`);
      continue;
    }
    validDependencies.push(edge);
    if (!adj.has(edge.source)) adj.set(edge.source, []);
    adj.get(edge.source)!.push(edge.target);
  }

  // Step 3: Kahn's algorithm for deterministic topological order and layers
  const inDegree = new Map<string, number>();
  const outDegree = new Map<string, number>();
  for (const id of taskIds) {
    inDegree.set(id, 0);
    outDegree.set(id, 0);
  }
  for (const edge of validDependencies) {
    inDegree.set(edge.target, (inDegree.get(edge.target) ?? 0) + 1);
    outDegree.set(edge.source, (outDegree.get(edge.source) ?? 0) + 1);
  }

  const topologicalOrder: string[] = [];
  const layers: string[][] = [];
  let currentLayer = taskIds.filter((id) => (inDegree.get(id) ?? 0) === 0);

  while (currentLayer.length > 0) {
    currentLayer.sort((a, b) => (taskOrder.get(a) ?? 0) - (taskOrder.get(b) ?? 0));
    layers.push(currentLayer);
    const nextLayer: string[] = [];

    for (const id of currentLayer) {
      topologicalOrder.push(id);
      const neighbors = adj.get(id) ?? [];
      for (const next of neighbors) {
        const updated = (inDegree.get(next) ?? 0) - 1;
        inDegree.set(next, updated);
        if (updated === 0) {
          nextLayer.push(next);
        }
      }
    }
    currentLayer = nextLayer;
  }

  // Step 4: Detect isolated orphan nodes when graph has multiple nodes
  const orphanTaskIds =
    taskIds.length > 1
      ? taskIds.filter((id) => {
          const incoming = validDependencies.some((e) => e.target === id);
          const outgoing = (outDegree.get(id) ?? 0) > 0;
          return !incoming && !outgoing;
        })
      : [];

  if (orphanTaskIds.length > 0) {
    warnings.push(`发现 ${orphanTaskIds.length} 个孤立节点: ${orphanTaskIds.join(', ')}`);
  }

  const repaired =
    stats.removedSelfLoops > 0 ||
    stats.removedDangling > 0 ||
    stats.removedDuplicates > 0 ||
    stats.brokenCycles > 0;

  return {
    validDependencies,
    topologicalOrder,
    layers,
    orphanTaskIds,
    warnings,
    repaired,
    stats,
  };
}
