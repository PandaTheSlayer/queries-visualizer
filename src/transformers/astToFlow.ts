import { AstNodeType } from '../parsers/types'
import type { UnifiedAstNode, SourceRange } from '../parsers/types'

export interface FlowNode {
  id: string
  type: 'table' | 'stage' | 'output' | 'cte'
  label: string
  description?: string
  astNodeType: AstNodeType
  sourceRange?: SourceRange
  metadata?: Record<string, unknown>
  width?: number
  height?: number
}

export interface FlowEdge {
  id: string
  source: string
  target: string
  label?: string
  animated?: boolean
}

export interface FlowGraph {
  nodes: FlowNode[]
  edges: FlowEdge[]
}

/**
 * SQL clause execution order — used to sort clauses into the order
 * the database engine actually processes them.
 */
const SQL_EXECUTION_ORDER: AstNodeType[] = [
  AstNodeType.CTE,
  AstNodeType.FROM,
  AstNodeType.JOIN,
  AstNodeType.WHERE,
  AstNodeType.GROUP_BY,
  AstNodeType.HAVING,
  AstNodeType.SELECT,
  AstNodeType.WINDOW,
  AstNodeType.UNION,
  AstNodeType.ORDER_BY,
  AstNodeType.LIMIT,
]

/** MongoDB pipeline stage types (in any order — they execute linearly). */
const MONGO_STAGE_TYPES = new Set<AstNodeType>([
  AstNodeType.STAGE_MATCH,
  AstNodeType.STAGE_GROUP,
  AstNodeType.STAGE_LOOKUP,
  AstNodeType.STAGE_UNWIND,
  AstNodeType.STAGE_PROJECT,
  AstNodeType.STAGE_SORT,
  AstNodeType.STAGE_LIMIT,
  AstNodeType.STAGE_ADD_FIELDS,
  AstNodeType.STAGE_FACET,
  AstNodeType.STAGE_COUNT,
  AstNodeType.STAGE_BUCKET,
  AstNodeType.STAGE_REPLACE_ROOT,
  AstNodeType.STAGE_OUT,
  AstNodeType.STAGE_MERGE,
])

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

/**
 * Convert a UnifiedAstNode tree into a flow graph suitable for
 * Vue Flow / dagre layout.
 *
 * Automatically detects whether the AST represents a SQL query or a
 * MongoDB aggregation pipeline and delegates accordingly.
 */
export function astToFlow(ast: UnifiedAstNode): FlowGraph {
  if (isMongoPipeline(ast)) {
    return buildMongoFlow(ast)
  }
  return buildSqlFlow(ast)
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

function isMongoPipeline(ast: UnifiedAstNode): boolean {
  if (ast.type === AstNodeType.PIPELINE) return true
  return ast.children.some((c) => MONGO_STAGE_TYPES.has(c.type))
}

// ---------------------------------------------------------------------------
// SQL Flow Builder
// ---------------------------------------------------------------------------

function buildSqlFlow(ast: UnifiedAstNode): FlowGraph {
  const nodes: FlowNode[] = []
  const edges: FlowEdge[] = []

  // Collect top-level clause nodes keyed by type.
  // A single query may have multiple JOINs, CTEs, etc.
  const clauseMap = new Map<AstNodeType, UnifiedAstNode[]>()
  collectClauses(ast, clauseMap)

  // We will build a linear "spine" of stage nodes in execution order and
  // then attach side-inputs (tables for JOINs, CTE definitions, etc.).

  const spineNodeIds: string[] = []
  let edgeCounter = 0

  const nextEdgeId = (label?: string): string => {
    edgeCounter++
    return `e-${edgeCounter}${label ? `-${label}` : ''}`
  }

  // --- CTEs -----------------------------------------------------------
  const cteNodes = clauseMap.get(AstNodeType.CTE) ?? []
  const cteFlowIds: string[] = []
  for (const cte of cteNodes) {
    const fNode = makeFlowNode(cte, 'cte')
    nodes.push(fNode)
    cteFlowIds.push(fNode.id)
  }

  // --- FROM -----------------------------------------------------------
  const fromClauses = clauseMap.get(AstNodeType.FROM) ?? []
  for (const fromClause of fromClauses) {
    // FROM may have TABLE children — create a node per table.
    const tables = fromClause.children.filter((c) => c.type === AstNodeType.TABLE)
    if (tables.length > 0) {
      for (const table of tables) {
        const tNode = makeFlowNode(table, 'table')
        nodes.push(tNode)
        spineNodeIds.push(tNode.id)
      }
    } else {
      // Fallback: treat FROM itself as a table node.
      const fNode = makeFlowNode(fromClause, 'table')
      nodes.push(fNode)
      spineNodeIds.push(fNode.id)
    }
  }

  // If there were no FROM clauses but there were tables at the root level,
  // try to pick them up.
  if (fromClauses.length === 0) {
    const rootTables = clauseMap.get(AstNodeType.TABLE) ?? []
    for (const table of rootTables) {
      const tNode = makeFlowNode(table, 'table')
      nodes.push(tNode)
      spineNodeIds.push(tNode.id)
    }
  }

  // CTE edges → first table / FROM node
  if (spineNodeIds.length > 0) {
    for (const cteId of cteFlowIds) {
      edges.push({
        id: nextEdgeId('cte'),
        source: cteId,
        target: spineNodeIds[0]!,
        label: 'CTE',
        animated: true,
      })
    }
  }

  // --- JOINs ----------------------------------------------------------
  const joinClauses = clauseMap.get(AstNodeType.JOIN) ?? []
  for (const join of joinClauses) {
    const joinStage = makeFlowNode(join, 'stage')
    nodes.push(joinStage)

    // Edge from the last spine node → join stage
    if (spineNodeIds.length > 0) {
      edges.push({
        id: nextEdgeId('join-in'),
        source: spineNodeIds[spineNodeIds.length - 1]!,
        target: joinStage.id,
      })
    }

    // The joined table is often a TABLE child of the JOIN node.
    const joinedTables = join.children.filter((c) => c.type === AstNodeType.TABLE)
    for (const jt of joinedTables) {
      const jtNode = makeFlowNode(jt, 'table')
      nodes.push(jtNode)
      edges.push({
        id: nextEdgeId('join-table'),
        source: jtNode.id,
        target: joinStage.id,
        label: 'joined',
      })
    }

    spineNodeIds.push(joinStage.id)
  }

  // --- Remaining clauses in execution order ---------------------------
  const remainingTypes: AstNodeType[] = [
    AstNodeType.WHERE,
    AstNodeType.GROUP_BY,
    AstNodeType.HAVING,
    AstNodeType.SELECT,
    AstNodeType.WINDOW,
    AstNodeType.UNION,
    AstNodeType.ORDER_BY,
    AstNodeType.LIMIT,
  ]

  for (const clauseType of remainingTypes) {
    const clauses = clauseMap.get(clauseType) ?? []
    for (const clause of clauses) {
      const isLast =
        clauseType === AstNodeType.LIMIT ||
        (clauseType === lastClauseType(clauseMap, remainingTypes) &&
          clause === clauses[clauses.length - 1])

      const flowType = isLast ? 'output' : 'stage'
      const sNode = makeFlowNode(clause, flowType)
      nodes.push(sNode)

      if (spineNodeIds.length > 0) {
        edges.push({
          id: nextEdgeId(clauseType),
          source: spineNodeIds[spineNodeIds.length - 1]!,
          target: sNode.id,
        })
      }

      spineNodeIds.push(sNode.id)
    }
  }

  // --- Subqueries (show as separate sub-branches) ---------------------
  const subqueries = clauseMap.get(AstNodeType.SUBQUERY) ?? []
  for (const sq of subqueries) {
    const sqNode = makeFlowNode(sq, 'stage')
    nodes.push(sqNode)
    // Link to the first spine node as a side-input if there is one.
    if (spineNodeIds.length > 0) {
      edges.push({
        id: nextEdgeId('subquery'),
        source: sqNode.id,
        target: spineNodeIds[0]!,
        label: 'subquery',
        animated: true,
      })
    }
  }

  // If there are no output nodes, mark the last spine node as output.
  if (nodes.length > 0 && !nodes.some((n) => n.type === 'output')) {
    const last = nodes.find((n) => n.id === spineNodeIds[spineNodeIds.length - 1])
    if (last) last.type = 'output'
  }

  return { nodes, edges }
}

// ---------------------------------------------------------------------------
// Mongo Flow Builder
// ---------------------------------------------------------------------------

function buildMongoFlow(ast: UnifiedAstNode): FlowGraph {
  const nodes: FlowNode[] = []
  const edges: FlowEdge[] = []

  // The pipeline root's children are the stages, in order.
  const stages = ast.type === AstNodeType.PIPELINE
    ? ast.children
    : ast.children.filter((c) => MONGO_STAGE_TYPES.has(c.type))

  let prevId: string | null = null

  for (let i = 0; i < stages.length; i++) {
    const stage = stages[i]!
    const isLast = i === stages.length - 1
    const flowType = isLast ? 'output' : 'stage'
    const fNode = makeFlowNode(stage, flowType)
    nodes.push(fNode)

    if (prevId) {
      edges.push({
        id: `e-mongo-${i}`,
        source: prevId,
        target: fNode.id,
      })
    }

    prevId = fNode.id
  }

  return { nodes, edges }
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Recursively collect direct clause-level children, grouped by type.
 * We only descend into ROOT nodes and the top-level children; deeper
 * nesting (e.g. columns inside SELECT) is left as metadata.
 */
function collectClauses(
  node: UnifiedAstNode,
  map: Map<AstNodeType, UnifiedAstNode[]>,
): void {
  for (const child of node.children) {
    if (SQL_EXECUTION_ORDER.includes(child.type) || child.type === AstNodeType.SUBQUERY || child.type === AstNodeType.TABLE) {
      const list = map.get(child.type) ?? []
      list.push(child)
      map.set(child.type, list)
    }
    // Recurse into ROOT or UNION nodes to find nested clauses.
    if (child.type === AstNodeType.ROOT || child.type === AstNodeType.UNION) {
      collectClauses(child, map)
    }
  }
}

function makeFlowNode(
  node: UnifiedAstNode,
  type: FlowNode['type'],
): FlowNode {
  return {
    id: `flow-${node.id}`,
    type,
    label: node.label,
    description: node.description,
    astNodeType: node.type,
    sourceRange: node.sourceRange,
    metadata: node.metadata,
  }
}

/**
 * Return the last clause type that actually exists in the map,
 * from the provided ordered list.
 */
function lastClauseType(
  map: Map<AstNodeType, UnifiedAstNode[]>,
  ordered: AstNodeType[],
): AstNodeType | undefined {
  for (let i = ordered.length - 1; i >= 0; i--) {
    const clauseType = ordered[i]!
    const clauses = map.get(clauseType)
    if (clauses && clauses.length > 0) {
      return clauseType
    }
  }
  return undefined
}
