import type { AstNodeType, SourceRange } from '../parsers/types'

// ---------------------------------------------------------------------------
// Core data types
// ---------------------------------------------------------------------------

export type DataValue = string | number | boolean | null | DataValue[]

export type DataRecord = Record<string, DataValue>

export interface DataRow {
  id: string
  fields: DataRecord
  /** Per-field visual status for animation hints. */
  fieldStatus?: Record<string, 'kept' | 'removed' | 'added' | 'modified' | 'highlighted'>
  /** Row-level visual status. */
  rowStatus?: 'included' | 'excluded' | 'new' | 'merged'
  /** Key used for group colouring. */
  groupKey?: string
}

// ---------------------------------------------------------------------------
// Step types
// ---------------------------------------------------------------------------

export type DataFlowOperation =
  | 'read'
  | 'filter'
  | 'join'
  | 'group'
  | 'project'
  | 'sort'
  | 'limit'
  | 'unwind'
  | 'facet'
  | 'union'
  | 'window'
  | 'cte'
  | 'other'

export interface DataFlowStep {
  stepNumber: number
  title: string
  description: string
  operation: DataFlowOperation
  nodeId: string
  astNodeType: AstNodeType
  sourceRange?: SourceRange
  queryFragment?: string
  inputData: DataRow[]
  outputData: DataRow[]
  /** Secondary input for JOIN / $lookup. */
  secondaryInput?: { label: string; rows: DataRow[] }
  animation: AnimationHint
}

export interface AnimationHint {
  type:
    | 'filter-highlight'
    | 'group-color'
    | 'join-merge'
    | 'reorder'
    | 'truncate'
    | 'reshape'
    | 'expand'
    | 'branch'
    | 'passthrough'
  /** Indices in inputData that match the filter / survive. */
  matchingIndices?: number[]
  /** Mapping from groupKey → color index. */
  groupColors?: Record<string, number>
  /** Permutation array for sort: outputData[i] was inputData[sortPermutation[i]]. */
  sortPermutation?: number[]
  /** Number of rows kept after LIMIT / truncation. */
  keepCount?: number
}

// ---------------------------------------------------------------------------
// Connection lines (side-by-side visualization)
// ---------------------------------------------------------------------------

export interface ConnectionLine {
  id: string
  fromIndex: number
  toIndex: number | null
  fromSide: 'primary' | 'secondary'
  type: 'connected' | 'filtered-out' | 'crossing' | 'merging' | 'fading'
  color?: string
  animationDelay: number
}

// ---------------------------------------------------------------------------
// Result & schema
// ---------------------------------------------------------------------------

export interface DataFlowResult {
  steps: DataFlowStep[]
  schema: SchemaInfo
}

export interface SchemaInfo {
  tables: Record<string, FieldDef[]>
}

export interface FieldDef {
  name: string
  type: 'string' | 'number' | 'boolean' | 'date'
  possibleValues?: DataValue[]
}
