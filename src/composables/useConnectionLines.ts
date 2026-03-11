import { computed, type Ref } from 'vue'
import type { DataFlowStep, ConnectionLine } from '../transformers/dataFlowTypes'

const GROUP_COLORS = [
  '#3b82f6', '#f59e0b', '#10b981', '#ef4444', '#8b5cf6',
  '#06b6d4', '#ec4899', '#f97316',
]

const STAGGER_MS = 80

export function useConnectionLines(step: Ref<DataFlowStep | null>) {
  const lines = computed<ConnectionLine[]>(() => {
    if (!step.value) return []
    return buildLines(step.value)
  })

  return { lines }
}

function buildLines(step: DataFlowStep): ConnectionLine[] {
  const { operation, animation, inputData, outputData, secondaryInput } = step

  switch (operation) {
    case 'filter':
      return buildFilterLines(animation.matchingIndices ?? [], inputData.length, outputData.length)
    case 'sort':
      return buildSortLines(animation.sortPermutation ?? [], inputData.length)
    case 'group':
      return buildGroupLines(inputData, outputData, animation.groupColors ?? {})
    case 'join':
      return buildJoinLines(inputData.length, secondaryInput?.rows.length ?? 0, outputData.length)
    case 'project':
      return buildProjectLines(inputData.length)
    case 'limit':
      return buildLimitLines(inputData.length, animation.keepCount ?? outputData.length)
    case 'read':
    case 'cte':
      return [] // No input → no lines
    default:
      return buildPassthroughLines(Math.min(inputData.length, outputData.length))
  }
}

function buildFilterLines(
  matchingIndices: number[],
  inputCount: number,
  _outputCount: number,
): ConnectionLine[] {
  const matchSet = new Set(matchingIndices)
  const lines: ConnectionLine[] = []
  let outIdx = 0

  for (let i = 0; i < inputCount; i++) {
    if (matchSet.has(i)) {
      lines.push({
        id: `conn-filter-${i}`,
        fromIndex: i,
        toIndex: outIdx++,
        fromSide: 'primary',
        type: 'connected',
        color: '#10b981',
        animationDelay: i * STAGGER_MS,
      })
    } else {
      lines.push({
        id: `conn-filter-out-${i}`,
        fromIndex: i,
        toIndex: null,
        fromSide: 'primary',
        type: 'filtered-out',
        color: '#ef4444',
        animationDelay: i * STAGGER_MS,
      })
    }
  }

  return lines
}

function buildSortLines(permutation: number[], inputCount: number): ConnectionLine[] {
  const lines: ConnectionLine[] = []

  if (permutation.length === 0) {
    // Fallback: 1:1 lines
    for (let i = 0; i < inputCount; i++) {
      lines.push({
        id: `conn-sort-${i}`,
        fromIndex: i,
        toIndex: i,
        fromSide: 'primary',
        type: 'crossing',
        color: '#10b981',
        animationDelay: i * STAGGER_MS,
      })
    }
    return lines
  }

  for (let outIdx = 0; outIdx < permutation.length; outIdx++) {
    const inIdx = permutation[outIdx]!
    lines.push({
      id: `conn-sort-${outIdx}`,
      fromIndex: inIdx,
      toIndex: outIdx,
      fromSide: 'primary',
      type: 'crossing',
      color: '#10b981',
      animationDelay: outIdx * STAGGER_MS,
    })
  }

  return lines
}

function buildGroupLines(
  inputData: { groupKey?: string }[],
  outputData: { groupKey?: string }[],
  groupColors: Record<string, number>,
): ConnectionLine[] {
  const lines: ConnectionLine[] = []

  // Map output group keys to output indices
  const groupToOutIdx = new Map<string, number>()
  for (let i = 0; i < outputData.length; i++) {
    const key = outputData[i]?.groupKey ?? `group-${i}`
    groupToOutIdx.set(key, i)
  }

  for (let i = 0; i < inputData.length; i++) {
    const key = inputData[i]?.groupKey ?? ''
    const outIdx = groupToOutIdx.get(key) ?? 0
    const colorIdx = groupColors[key] ?? 0
    const color = GROUP_COLORS[colorIdx % GROUP_COLORS.length]

    lines.push({
      id: `conn-group-${i}`,
      fromIndex: i,
      toIndex: outIdx,
      fromSide: 'primary',
      type: 'merging',
      color,
      animationDelay: i * STAGGER_MS,
    })
  }

  return lines
}

function buildJoinLines(
  primaryCount: number,
  secondaryCount: number,
  outputCount: number,
): ConnectionLine[] {
  const lines: ConnectionLine[] = []

  // Primary inputs connect to output rows
  for (let i = 0; i < primaryCount; i++) {
    const outIdx = Math.min(i, outputCount - 1)
    lines.push({
      id: `conn-join-p-${i}`,
      fromIndex: i,
      toIndex: outIdx >= 0 ? outIdx : 0,
      fromSide: 'primary',
      type: 'connected',
      color: '#3b82f6',
      animationDelay: i * STAGGER_MS,
    })
  }

  // Secondary inputs converge to corresponding output rows
  for (let i = 0; i < secondaryCount; i++) {
    const outIdx = Math.min(i, outputCount - 1)
    lines.push({
      id: `conn-join-s-${i}`,
      fromIndex: i,
      toIndex: outIdx >= 0 ? outIdx : 0,
      fromSide: 'secondary',
      type: 'merging',
      color: '#8b5cf6',
      animationDelay: (primaryCount + i) * STAGGER_MS,
    })
  }

  return lines
}

function buildProjectLines(count: number): ConnectionLine[] {
  const lines: ConnectionLine[] = []
  for (let i = 0; i < count; i++) {
    lines.push({
      id: `conn-project-${i}`,
      fromIndex: i,
      toIndex: i,
      fromSide: 'primary',
      type: 'connected',
      color: '#6366f1',
      animationDelay: i * STAGGER_MS,
    })
  }
  return lines
}

function buildLimitLines(inputCount: number, keepCount: number): ConnectionLine[] {
  const lines: ConnectionLine[] = []
  for (let i = 0; i < inputCount; i++) {
    if (i < keepCount) {
      lines.push({
        id: `conn-limit-${i}`,
        fromIndex: i,
        toIndex: i,
        fromSide: 'primary',
        type: 'connected',
        color: '#10b981',
        animationDelay: i * STAGGER_MS,
      })
    } else {
      lines.push({
        id: `conn-limit-out-${i}`,
        fromIndex: i,
        toIndex: null,
        fromSide: 'primary',
        type: 'filtered-out',
        color: '#ef4444',
        animationDelay: i * STAGGER_MS,
      })
    }
  }
  return lines
}

function buildPassthroughLines(count: number): ConnectionLine[] {
  const lines: ConnectionLine[] = []
  for (let i = 0; i < count; i++) {
    lines.push({
      id: `conn-pass-${i}`,
      fromIndex: i,
      toIndex: i,
      fromSide: 'primary',
      type: 'connected',
      color: '#64748b',
      animationDelay: i * STAGGER_MS,
    })
  }
  return lines
}
