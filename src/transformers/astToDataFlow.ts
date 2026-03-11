import { AstNodeType } from '../parsers/types'
import type { UnifiedAstNode, SourceRange } from '../parsers/types'
import type {
  DataFlowStep,
  DataFlowResult,
  DataRow,
  DataRecord,
  DataValue,
  FieldDef,
} from './dataFlowTypes'
import {
  extractSchema,
  generateRows,
  generateJoinRows,
  resetRowIds,
} from './sampleDataGenerator'

// ---------------------------------------------------------------------------
// Public API
// ---------------------------------------------------------------------------

export function astToDataFlow(
  ast: UnifiedAstNode,
  originalQuery: string,
  customData?: DataRecord[] | null,
): DataFlowResult {
  resetRowIds()
  const schema = extractSchema(ast)

  if (isMongoPipeline(ast)) {
    return { steps: buildMongoSteps(ast, originalQuery, schema, customData), schema }
  }
  return { steps: buildSqlSteps(ast, originalQuery, schema, customData), schema }
}

// ---------------------------------------------------------------------------
// Detection
// ---------------------------------------------------------------------------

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

function isMongoPipeline(ast: UnifiedAstNode): boolean {
  if (ast.type === AstNodeType.PIPELINE) return true
  return ast.children.some((c) => MONGO_STAGE_TYPES.has(c.type))
}

// ---------------------------------------------------------------------------
// SQL Steps Builder
// ---------------------------------------------------------------------------

type StepBuilder = (
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  ctx: BuildContext,
) => StepBuildResult

interface StepBuildResult {
  steps: Omit<DataFlowStep, 'stepNumber'>[]
  data: DataRow[]
}

interface BuildContext {
  schema: ReturnType<typeof extractSchema>
  customData?: DataRecord[] | null
}

const SQL_CLAUSE_ORDER: {
  type: AstNodeType
  build: StepBuilder
}[] = [
  { type: AstNodeType.CTE, build: buildCteDataStep },
  { type: AstNodeType.FROM, build: buildFromDataStep },
  { type: AstNodeType.JOIN, build: buildJoinDataStep },
  { type: AstNodeType.WHERE, build: buildWhereDataStep },
  { type: AstNodeType.GROUP_BY, build: buildGroupByDataStep },
  { type: AstNodeType.HAVING, build: buildHavingDataStep },
  { type: AstNodeType.SELECT, build: buildSelectDataStep },
  { type: AstNodeType.WINDOW, build: buildWindowDataStep },
  { type: AstNodeType.UNION, build: buildUnionDataStep },
  { type: AstNodeType.ORDER_BY, build: buildOrderByDataStep },
  { type: AstNodeType.LIMIT, build: buildLimitDataStep },
]

function buildSqlSteps(
  ast: UnifiedAstNode,
  query: string,
  schema: ReturnType<typeof extractSchema>,
  customData?: DataRecord[] | null,
): DataFlowStep[] {
  const clauseMap = new Map<AstNodeType, UnifiedAstNode[]>()
  collectClauses(ast, clauseMap)

  const ctx: BuildContext = { schema, customData }
  let currentData: DataRow[] = []
  const rawSteps: Omit<DataFlowStep, 'stepNumber'>[] = []

  for (const entry of SQL_CLAUSE_ORDER) {
    const clauseNodes = clauseMap.get(entry.type) ?? []
    if (clauseNodes.length > 0) {
      const result = entry.build(clauseNodes, query, currentData, ctx)
      rawSteps.push(...result.steps)
      currentData = result.data
    }
  }

  return rawSteps.map((step, idx) => ({ ...step, stepNumber: idx + 1 }))
}

// ---------------------------------------------------------------------------
// SQL clause step builders
// ---------------------------------------------------------------------------

function buildCteDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []

  for (const node of nodes) {
    const cteName = node.label || 'cte'
    const fields = ctx.schema.tables[cteName] || ctx.schema.tables['_default'] || defaultFields()
    const cteRows = generateRows(cteName, fields, 4)

    steps.push({
      title: `Define CTE "${cteName}"`,
      description: `Define temporary result set "${cteName}" for later reference.`,
      operation: 'cte',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData: [],
      outputData: cteRows,
      animation: { type: 'passthrough' },
    })
  }

  return { steps, data: currentData }
}

function buildFromDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  _currentData: DataRow[],
  ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let resultData: DataRow[] = []

  for (const node of nodes) {
    const tables = node.children.filter((c) => c.type === AstNodeType.TABLE)
    const tableNames = tables.map((t) => t.label).filter(Boolean)
    const tableName = tableNames[0] || node.label || 'source'

    let rows: DataRow[]
    if (ctx.customData) {
      rows = ctx.customData.map((record, i) => ({
        id: `row-custom-${i + 1}`,
        fields: record,
      }))
    } else {
      const fields = ctx.schema.tables[tableName] || ctx.schema.tables['_default'] || defaultFields()
      rows = generateRows(tableName, fields, 6)
    }

    resultData = rows

    steps.push({
      title: `Read from ${tableName}`,
      description: `Load all rows from ${tableNames.length > 1 ? tableNames.join(', ') : tableName}.`,
      operation: 'read',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData: [],
      outputData: rows,
      animation: { type: 'passthrough' },
    })
  }

  return { steps, data: resultData }
}

function buildJoinDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const joinType = (node.metadata?.joinType as string | undefined)?.toUpperCase() || 'JOIN'
    const tables = node.children.filter((c) => c.type === AstNodeType.TABLE)
    const tableName = tables.map((t) => t.label).join(', ') || 'table'

    const conditions = node.children.filter(
      (c) => c.type === AstNodeType.CONDITION || c.type === AstNodeType.EXPRESSION,
    )
    const condLabel = conditions.map((c) => c.label).join(' AND ') || ''

    const keyMatch = condLabel.match(/(\w+)\s*=\s*\w+\.(\w+)/i)
    const joinKey = keyMatch?.[2] ?? 'id'

    const firstTableName = tables[0]?.label || tableName
    const secondaryFieldDefs = ctx.schema.tables[firstTableName] || [
      { name: joinKey, type: 'number' as const },
      { name: 'value', type: 'string' as const },
    ]
    const primaryKeyValues = data.map((r) => r.fields[joinKey] ?? r.fields['id'] ?? null)
    const secondaryRows = generateJoinRows(firstTableName, secondaryFieldDefs, joinKey, primaryKeyValues, 5)

    const inputData = data.map((r) => ({ ...r, fields: { ...r.fields } }))
    const outputData: DataRow[] = []
    const matchingIndices: number[] = []

    for (let i = 0; i < data.length; i++) {
      const row = data[i]!
      const keyVal = row.fields[joinKey] ?? row.fields['id']
      const matchingSecondary = secondaryRows.find((sr) => sr.fields[joinKey] === keyVal)

      if (matchingSecondary) {
        matchingIndices.push(i)
        outputData.push({
          id: row.id,
          fields: { ...row.fields, ...matchingSecondary.fields },
          rowStatus: 'merged',
        })
      } else if (joinType.includes('LEFT') || joinType.includes('FULL')) {
        outputData.push({
          id: row.id,
          fields: { ...row.fields },
          rowStatus: 'included',
        })
      }
    }

    data = outputData.map((r) => ({ id: r.id, fields: { ...r.fields } }))

    steps.push({
      title: `${joinType} with ${tableName}`,
      description: `Combine rows with ${tableName} using ${joinType}${condLabel ? ` on ${condLabel}` : ''}.`,
      operation: 'join',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData,
      outputData,
      secondaryInput: { label: tableName, rows: secondaryRows },
      animation: { type: 'join-merge', matchingIndices },
    })
  }

  return { steps, data }
}

function buildWhereDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const condText = node.description || node.label || 'condition'
    const condInfo = parseSimpleCondition(node)

    const inputData = data.map((r) => ({ ...r, fields: { ...r.fields } }))
    const matchingIndices: number[] = []
    const outputData: DataRow[] = []

    for (let i = 0; i < data.length; i++) {
      const row = data[i]!
      const matches = condInfo ? evaluateCondition(row.fields, condInfo) : i < 4

      if (matches) {
        matchingIndices.push(i)
        outputData.push({ id: row.id, fields: { ...row.fields }, rowStatus: 'included' })
      }
    }

    const markedInput: DataRow[] = inputData.map((r, i) => ({
      ...r,
      rowStatus: matchingIndices.includes(i) ? 'included' as const : 'excluded' as const,
    }))

    data = outputData.map((r) => ({ id: r.id, fields: { ...r.fields } }))

    steps.push({
      title: 'Filter rows (WHERE)',
      description: `Keep rows where ${condText}.`,
      operation: 'filter',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData: markedInput,
      outputData: data,
      animation: { type: 'filter-highlight', matchingIndices },
    })
  }

  return { steps, data }
}

function buildGroupByDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const groupCols = collectChildLabels(node)
    const groupCol = groupCols[0] || node.label || 'group'

    const groupValues = new Map<string, DataRow[]>()
    for (const row of data) {
      const firstNonIdKey = Object.keys(row.fields).find((k) => k !== 'id' && k !== '_id')
      const keyVal = String(row.fields[groupCol] ?? (firstNonIdKey ? row.fields[firstNonIdKey] : 'group') ?? 'group')
      if (!groupValues.has(keyVal)) groupValues.set(keyVal, [])
      groupValues.get(keyVal)!.push(row)
    }

    const groupColors: Record<string, number> = {}
    let colorIdx = 0
    for (const key of groupValues.keys()) {
      groupColors[key] = colorIdx++
    }

    const inputData: DataRow[] = data.map((row) => {
      const firstNonIdKey = Object.keys(row.fields).find((k) => k !== 'id' && k !== '_id')
      const keyVal = String(row.fields[groupCol] ?? (firstNonIdKey ? row.fields[firstNonIdKey] : 'group') ?? 'group')
      return { id: row.id, fields: { ...row.fields }, groupKey: keyVal }
    })

    const outputData: DataRow[] = []
    for (const [key, rows] of groupValues) {
      const record: DataRecord = { [groupCol]: key, count: rows.length }

      const firstRow = rows[0]
      if (firstRow) {
        for (const fieldName of Object.keys(firstRow.fields)) {
          if (fieldName === groupCol) continue
          const vals = rows
            .map((r) => r.fields[fieldName])
            .filter((v): v is number => typeof v === 'number')
          if (vals.length > 0) {
            record[`sum_${fieldName}`] = vals.reduce((a, b) => a + b, 0)
          }
        }
      }

      outputData.push({ id: `group-${key}`, fields: record, groupKey: key })
    }

    data = outputData.map((r) => ({ id: r.id, fields: { ...r.fields } }))

    steps.push({
      title: 'Group results',
      description: `Group rows by ${groupCols.join(', ') || groupCol}.`,
      operation: 'group',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData,
      outputData,
      animation: { type: 'group-color', groupColors },
    })
  }

  return { steps, data }
}

function buildHavingDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const condText = node.description || node.label || 'group condition'

    const matchingIndices: number[] = []
    for (let i = 0; i < data.length; i++) {
      if (i < Math.ceil(data.length * 0.66)) matchingIndices.push(i)
    }

    const markedInput: DataRow[] = data.map((r, i) => ({
      id: r.id,
      fields: { ...r.fields },
      rowStatus: matchingIndices.includes(i) ? 'included' as const : 'excluded' as const,
    }))

    const outputData: DataRow[] = matchingIndices
      .map((i) => data[i])
      .filter((r): r is DataRow => r != null)
      .map((r) => ({ id: r.id, fields: { ...r.fields } }))

    data = outputData

    steps.push({
      title: 'Filter groups (HAVING)',
      description: `Keep groups where ${condText}.`,
      operation: 'filter',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData: markedInput,
      outputData: data,
      animation: { type: 'filter-highlight', matchingIndices },
    })
  }

  return { steps, data }
}

function buildSelectDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const selectCols = node.children
      .filter(
        (c) =>
          c.type === AstNodeType.COLUMN ||
          c.type === AstNodeType.FUNCTION ||
          c.type === AstNodeType.EXPRESSION,
      )
      .map((c) => c.label)
      .filter(Boolean)

    const isSelectAll = selectCols.length === 0 || selectCols.includes('*')

    if (isSelectAll) {
      steps.push({
        title: 'Select all columns',
        description: 'Keep all columns (SELECT *).',
        operation: 'project',
        nodeId: node.id,
        astNodeType: node.type,
        sourceRange: node.sourceRange,
        queryFragment: extractFragment(query, node.sourceRange),
        inputData: data,
        outputData: data,
        animation: { type: 'passthrough' },
      })
    } else {
      const inputData = data.map((r) => ({ ...r, fields: { ...r.fields } }))
      const outputData: DataRow[] = data.map((row) => {
        const newFields: DataRecord = {}
        const fieldStatus: Record<string, 'kept' | 'removed' | 'added'> = {}

        for (const key of Object.keys(row.fields)) {
          const isSelected = selectCols.some(
            (col) => col === key || col.endsWith(`.${key}`) || col.includes(`(${key})`) || col.includes(`AS ${key}`),
          )
          if (isSelected) {
            newFields[key] = row.fields[key] ?? null
            fieldStatus[key] = 'kept'
          }
        }

        for (const col of selectCols) {
          const aliasMatch = col.match(/\bAS\s+(\w+)/i)
          const alias = aliasMatch?.[1]
          if (alias && !(alias in newFields)) {
            newFields[alias] = '<computed>'
            fieldStatus[alias] = 'added'
          } else if (!(col in newFields) && !col.includes('.') && !col.includes('(')) {
            const matching = Object.keys(row.fields).find((k) => k.endsWith(col))
            if (matching) {
              newFields[col] = row.fields[matching] ?? null
              fieldStatus[col] = 'kept'
            } else {
              newFields[col] = row.fields[col] ?? null
              fieldStatus[col] = 'kept'
            }
          }
        }

        if (Object.keys(newFields).length === 0) {
          return { id: row.id, fields: { ...row.fields } }
        }

        return { id: row.id, fields: newFields, fieldStatus }
      })

      const markedInput: DataRow[] = inputData.map((r) => {
        const fieldStatus: Record<string, 'kept' | 'removed'> = {}
        for (const key of Object.keys(r.fields)) {
          const isSelected = selectCols.some(
            (col) => col === key || col.endsWith(`.${key}`) || col.includes(`(${key})`),
          )
          fieldStatus[key] = isSelected ? 'kept' : 'removed'
        }
        return { ...r, fieldStatus }
      })

      data = outputData.map((r) => ({ id: r.id, fields: { ...r.fields } }))

      steps.push({
        title: 'Select columns',
        description: `Project: ${selectCols.join(', ')}.`,
        operation: 'project',
        nodeId: node.id,
        astNodeType: node.type,
        sourceRange: node.sourceRange,
        queryFragment: extractFragment(query, node.sourceRange),
        inputData: markedInput,
        outputData,
        animation: { type: 'reshape' },
      })
    }
  }

  return { steps, data }
}

function buildWindowDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const winLabel = node.label || node.description || 'window function'
    const safeName = winLabel.replace(/[^a-zA-Z0-9_]/g, '_')

    const outputData: DataRow[] = data.map((row, i) => ({
      id: row.id,
      fields: { ...row.fields, [safeName]: i + 1 },
      fieldStatus: { [safeName]: 'added' as const },
    }))

    const prevData = data
    data = outputData.map((r) => ({ id: r.id, fields: { ...r.fields } }))

    steps.push({
      title: 'Apply window function',
      description: `Compute: ${winLabel}.`,
      operation: 'window',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData: prevData,
      outputData,
      animation: { type: 'reshape' },
    })
  }

  return { steps, data }
}

function buildUnionDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const extra: DataRow[] = currentData.slice(0, 3).map((r, i) => ({
      id: `union-${i + 1}`,
      fields: Object.fromEntries(
        Object.entries(r.fields).map(([k, v]) => [k, typeof v === 'number' ? (v as number) + 100 : `${String(v)}_u`]),
      ),
      rowStatus: 'new' as const,
    }))

    const outputData = [...data, ...extra]
    data = outputData.map((r) => ({ id: r.id, fields: { ...r.fields } }))

    steps.push({
      title: 'Combine with UNION',
      description: `Combine result set with ${node.label || 'another query'}.`,
      operation: 'union',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData: currentData,
      outputData,
      secondaryInput: { label: 'UNION query', rows: extra },
      animation: { type: 'passthrough' },
    })
  }

  return { steps, data }
}

function buildOrderByDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const sortCols = collectChildLabels(node)
    const sortCol = sortCols[0] || node.label || ''
    const isDesc = sortCol.toUpperCase().includes('DESC')
    const colName = sortCol.replace(/\s*(ASC|DESC)\s*/gi, '').trim()

    const indexed = data.map((row, i) => ({ row, originalIndex: i }))

    indexed.sort((a, b) => {
      const firstKey = Object.keys(a.row.fields)[0] ?? ''
      const va = a.row.fields[colName] ?? a.row.fields[firstKey] ?? 0
      const vb = b.row.fields[colName] ?? b.row.fields[firstKey] ?? 0
      let cmp = 0
      if (typeof va === 'number' && typeof vb === 'number') {
        cmp = va - vb
      } else {
        cmp = String(va).localeCompare(String(vb))
      }
      return isDesc ? -cmp : cmp
    })

    const sortPermutation = indexed.map((item) => item.originalIndex)
    const outputData = indexed.map((item) => ({ id: item.row.id, fields: { ...item.row.fields } }))
    const inputData = data.map((r) => ({ id: r.id, fields: { ...r.fields } }))

    data = outputData

    steps.push({
      title: 'Sort results',
      description: `Sort by ${sortCols.join(', ') || colName}${isDesc ? ' (descending)' : ''}.`,
      operation: 'sort',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData,
      outputData,
      animation: { type: 'reorder', sortPermutation },
    })
  }

  return { steps, data }
}

function buildLimitDataStep(
  nodes: UnifiedAstNode[],
  query: string,
  currentData: DataRow[],
  _ctx: BuildContext,
): StepBuildResult {
  const steps: Omit<DataFlowStep, 'stepNumber'>[] = []
  let data = currentData

  for (const node of nodes) {
    const countStr = node.metadata?.count ?? node.label?.match(/\d+/)?.[0] ?? '3'
    const count = Number(countStr)
    const keepCount = Math.min(count, data.length)

    const inputData: DataRow[] = data.map((r, i) => ({
      id: r.id,
      fields: { ...r.fields },
      rowStatus: i < keepCount ? 'included' as const : 'excluded' as const,
    }))

    const outputData = data.slice(0, keepCount).map((r) => ({ id: r.id, fields: { ...r.fields } }))
    data = outputData

    steps.push({
      title: `Limit to ${count} rows`,
      description: `Return only the first ${count} rows.`,
      operation: 'limit',
      nodeId: node.id,
      astNodeType: node.type,
      sourceRange: node.sourceRange,
      queryFragment: extractFragment(query, node.sourceRange),
      inputData,
      outputData,
      animation: { type: 'truncate', keepCount },
    })
  }

  return { steps, data }
}

// ---------------------------------------------------------------------------
// MongoDB Steps Builder
// ---------------------------------------------------------------------------

function buildMongoSteps(
  ast: UnifiedAstNode,
  query: string,
  schema: ReturnType<typeof extractSchema>,
  customData?: DataRecord[] | null,
): DataFlowStep[] {
  const stages =
    ast.type === AstNodeType.PIPELINE
      ? ast.children
      : ast.children.filter((c) => MONGO_STAGE_TYPES.has(c.type))

  const rawSteps: Omit<DataFlowStep, 'stepNumber'>[] = []

  let currentData: DataRow[]
  if (customData) {
    currentData = customData.map((record, i) => ({
      id: `row-custom-${i + 1}`,
      fields: record,
    }))
  } else {
    const fields = schema.tables['_default'] || defaultFields()
    currentData = generateRows('collection', fields, 6)
  }

  for (const stage of stages) {
    const result = buildMongoStageStep(stage, query, currentData)
    rawSteps.push(...result.steps)
    currentData = result.data
  }

  return rawSteps.map((step, idx) => ({ ...step, stepNumber: idx + 1 }))
}

function buildMongoStageStep(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  switch (stage.type) {
    case AstNodeType.STAGE_MATCH:
      return buildMongoMatch(stage, query, currentData)
    case AstNodeType.STAGE_GROUP:
      return buildMongoGroup(stage, query, currentData)
    case AstNodeType.STAGE_PROJECT:
      return buildMongoProject(stage, query, currentData)
    case AstNodeType.STAGE_SORT:
      return buildMongoSort(stage, query, currentData)
    case AstNodeType.STAGE_LIMIT:
      return buildMongoLimit(stage, query, currentData)
    case AstNodeType.STAGE_UNWIND:
      return buildMongoUnwind(stage, query, currentData)
    case AstNodeType.STAGE_LOOKUP:
      return buildMongoLookup(stage, query, currentData)
    case AstNodeType.STAGE_ADD_FIELDS:
      return buildMongoAddFields(stage, query, currentData)
    case AstNodeType.STAGE_FACET:
      return buildMongoFacet(stage, query, currentData)
    case AstNodeType.STAGE_COUNT:
      return buildMongoCount(stage, query, currentData)
    case AstNodeType.STAGE_BUCKET:
      return buildMongoBucket(stage, query, currentData)
    case AstNodeType.STAGE_REPLACE_ROOT:
      return buildMongoReplaceRoot(stage, query, currentData)
    default:
      return buildMongoGenericStage(stage, query, currentData)
  }
}

function buildMongoMatch(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const condInfo = parseSimpleCondition(stage)
  const matchingIndices: number[] = []
  for (let i = 0; i < currentData.length; i++) {
    const row = currentData[i]!
    const matches = condInfo ? evaluateCondition(row.fields, condInfo) : i < 4
    if (matches) matchingIndices.push(i)
  }

  const markedInput: DataRow[] = currentData.map((r, i) => ({
    id: r.id,
    fields: { ...r.fields },
    rowStatus: matchingIndices.includes(i) ? 'included' as const : 'excluded' as const,
  }))

  const outputData: DataRow[] = matchingIndices
    .map((i) => currentData[i])
    .filter((r): r is DataRow => r != null)
    .map((r) => ({ id: r.id, fields: { ...r.fields } }))

  return {
    steps: [{
      title: 'Filter ($match)',
      description: `Filter documents where ${stage.description || stage.label || 'conditions are met'}.`,
      operation: 'filter',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: markedInput,
      outputData,
      animation: { type: 'filter-highlight', matchingIndices },
    }],
    data: outputData,
  }
}

function buildMongoGroup(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const groupBy = (stage.metadata?.groupBy as string | undefined)?.replace(/^\$/, '') || '_id'

  const groupValues = new Map<string, DataRow[]>()
  for (const row of currentData) {
    const firstKey = Object.keys(row.fields)[0] ?? 'all'
    const key = String(row.fields[groupBy] ?? row.fields[firstKey] ?? 'all')
    if (!groupValues.has(key)) groupValues.set(key, [])
    groupValues.get(key)!.push(row)
  }

  const groupColors: Record<string, number> = {}
  let ci = 0
  for (const key of groupValues.keys()) groupColors[key] = ci++

  const inputData: DataRow[] = currentData.map((row) => {
    const firstKey = Object.keys(row.fields)[0] ?? 'all'
    const key = String(row.fields[groupBy] ?? row.fields[firstKey] ?? 'all')
    return { id: row.id, fields: { ...row.fields }, groupKey: key }
  })

  const accumulators = stage.children.filter((c) => c.type === AstNodeType.ACCUMULATOR)
  const outputData: DataRow[] = []

  for (const [key, rows] of groupValues) {
    const record: DataRecord = { _id: key }
    for (const acc of accumulators) {
      const accLabel = acc.label || 'count'
      record[accLabel] = rows.length
    }
    if (accumulators.length === 0) {
      record['count'] = rows.length
    }
    outputData.push({ id: `group-${key}`, fields: record, groupKey: key })
  }

  return {
    steps: [{
      title: 'Group ($group)',
      description: `Group by ${groupBy}${accumulators.length ? ', computing ' + accumulators.map((a) => a.label).join(', ') : ''}.`,
      operation: 'group',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData,
      outputData,
      animation: { type: 'group-color', groupColors },
    }],
    data: outputData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

function buildMongoProject(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const projFields = stage.children
    .filter((c) => c.type === AstNodeType.FIELD)
    .map((c) => c.label)
    .filter(Boolean)

  const outputData: DataRow[] = currentData.map((row) => {
    if (projFields.length === 0) return { id: row.id, fields: { ...row.fields } }

    const newFields: DataRecord = {}
    const fieldStatus: Record<string, 'kept' | 'added'> = {}

    for (const f of projFields) {
      const cleanName = f.replace(/^\$/, '')
      if (cleanName in row.fields) {
        newFields[cleanName] = row.fields[cleanName] ?? null
        fieldStatus[cleanName] = 'kept'
      } else {
        newFields[cleanName] = '<computed>'
        fieldStatus[cleanName] = 'added'
      }
    }

    if (Object.keys(newFields).length === 0) return { id: row.id, fields: { ...row.fields } }
    return { id: row.id, fields: newFields, fieldStatus }
  })

  return {
    steps: [{
      title: 'Reshape ($project)',
      description: `Project: ${projFields.join(', ') || 'specified fields'}.`,
      operation: 'project',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData,
      animation: { type: 'reshape' },
    }],
    data: outputData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

function buildMongoSort(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const sortLabel = stage.description || stage.label || 'field'
  const isDesc = sortLabel.includes('-1') || sortLabel.toLowerCase().includes('desc')
  const firstFieldKey = currentData[0] ? Object.keys(currentData[0].fields)[0] ?? 'value' : 'value'
  const colName = sortLabel.replace(/[^a-zA-Z0-9_]/g, ' ').trim().split(/\s+/)[0] || firstFieldKey

  const indexed = currentData.map((row, i) => ({ row, originalIndex: i }))
  indexed.sort((a, b) => {
    const va = a.row.fields[colName] ?? 0
    const vb = b.row.fields[colName] ?? 0
    const cmp = typeof va === 'number' && typeof vb === 'number' ? va - vb : String(va).localeCompare(String(vb))
    return isDesc ? -cmp : cmp
  })

  return {
    steps: [{
      title: 'Sort ($sort)',
      description: `Sort documents by ${sortLabel}.`,
      operation: 'sort',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData: indexed.map((item) => ({ id: item.row.id, fields: { ...item.row.fields } })),
      animation: { type: 'reorder', sortPermutation: indexed.map((item) => item.originalIndex) },
    }],
    data: indexed.map((item) => ({ id: item.row.id, fields: { ...item.row.fields } })),
  }
}

function buildMongoLimit(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const countStr = stage.metadata?.count ?? stage.label?.match(/\d+/)?.[0] ?? '3'
  const count = Number(countStr)
  const keepCount = Math.min(count, currentData.length)

  return {
    steps: [{
      title: `Limit ($limit ${count})`,
      description: `Return only the first ${count} documents.`,
      operation: 'limit',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r, i) => ({
        id: r.id,
        fields: { ...r.fields },
        rowStatus: i < keepCount ? 'included' as const : 'excluded' as const,
      })),
      outputData: currentData.slice(0, keepCount).map((r) => ({ id: r.id, fields: { ...r.fields } })),
      animation: { type: 'truncate', keepCount },
    }],
    data: currentData.slice(0, keepCount).map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

function buildMongoUnwind(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const field = ((stage.metadata?.path as string | undefined) || stage.label || '').replace(/^\$/, '') || 'items'

  const outputData: DataRow[] = []
  for (const row of currentData) {
    const val = row.fields[field]
    if (Array.isArray(val) && val.length > 0) {
      for (let j = 0; j < val.length; j++) {
        outputData.push({
          id: `${row.id}-unwind-${j}`,
          fields: { ...row.fields, [field]: val[j] ?? null },
          rowStatus: 'new',
        })
      }
    } else {
      for (let j = 0; j < 2; j++) {
        outputData.push({
          id: `${row.id}-unwind-${j}`,
          fields: { ...row.fields, [field]: `${field}_${j + 1}` },
          rowStatus: 'new',
        })
      }
    }
  }

  return {
    steps: [{
      title: 'Flatten ($unwind)',
      description: `Flatten the "${field}" array — one document per element.`,
      operation: 'unwind',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData,
      animation: { type: 'expand' },
    }],
    data: outputData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

function buildMongoLookup(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const from = (stage.metadata?.from as string | undefined) || 'collection'
  const localField = ((stage.metadata?.localField as string | undefined) || '_id').replace(/^\$/, '')
  const foreignField = ((stage.metadata?.foreignField as string | undefined) || '_id').replace(/^\$/, '')
  const asField = (stage.metadata?.as as string | undefined) || `${from}_docs`

  const secondaryRows: DataRow[] = Array.from({ length: 4 }, (_, i) => ({
    id: `lookup-${i + 1}`,
    fields: {
      [foreignField]: currentData[i]?.fields[localField] ?? i + 1,
      [`${from}_name`]: `item_${i + 1}`,
      [`${from}_value`]: (i + 1) * 10,
    },
  }))

  const matchingIndices: number[] = []
  const outputData: DataRow[] = currentData.map((row, i) => {
    const localVal = row.fields[localField]
    const matched = secondaryRows.filter((sr) => sr.fields[foreignField] === localVal)
    if (matched.length > 0) matchingIndices.push(i)
    return {
      id: row.id,
      fields: {
        ...row.fields,
        [asField]: matched.length > 0 ? `[${matched.length} docs]` : '[]',
      },
      rowStatus: matched.length > 0 ? 'merged' as const : 'included' as const,
    }
  })

  return {
    steps: [{
      title: 'Join ($lookup)',
      description: `Join with "${from}" collection on ${localField} = ${foreignField}.`,
      operation: 'join',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData,
      secondaryInput: { label: from, rows: secondaryRows },
      animation: { type: 'join-merge', matchingIndices },
    }],
    data: outputData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

function buildMongoAddFields(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const addedFields = stage.children
    .filter((c) => c.type === AstNodeType.FIELD)
    .map((c) => c.label)
    .filter(Boolean)

  const outputData: DataRow[] = currentData.map((row) => {
    const newFields: DataRecord = { ...row.fields }
    const fieldStatus: Record<string, 'added'> = {}
    for (const f of addedFields) {
      newFields[f] = '<computed>'
      fieldStatus[f] = 'added'
    }
    return { id: row.id, fields: newFields, fieldStatus }
  })

  return {
    steps: [{
      title: 'Add fields ($addFields)',
      description: `Add computed fields: ${addedFields.join(', ') || 'new fields'}.`,
      operation: 'other',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData,
      animation: { type: 'reshape' },
    }],
    data: outputData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

function buildMongoFacet(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const pipelines = stage.children.map((c) => c.label).filter(Boolean)
  const pipelineNames = pipelines.length > 0 ? pipelines : ['pipeline_a', 'pipeline_b']

  const outputData: DataRow[] = [{
    id: 'facet-result',
    fields: Object.fromEntries(
      pipelineNames.map((p) => [p, `[${currentData.length} docs]`]),
    ),
  }]

  return {
    steps: [{
      title: 'Split ($facet)',
      description: `Process through parallel pipelines: ${pipelineNames.join(', ')}.`,
      operation: 'facet',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData,
      animation: { type: 'branch' },
    }],
    data: outputData,
  }
}

function buildMongoCount(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const countField = stage.label || 'count'
  const outputData: DataRow[] = [{
    id: 'count-result',
    fields: { [countField]: currentData.length },
  }]

  return {
    steps: [{
      title: 'Count ($count)',
      description: `Count documents → "${countField}".`,
      operation: 'group',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData,
      animation: { type: 'group-color', groupColors: { all: 0 } },
    }],
    data: outputData,
  }
}

function buildMongoBucket(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const groupField = stage.label || stage.description || 'field'
  const outputData: DataRow[] = [
    { id: 'bucket-1', fields: { _id: 'low', count: Math.ceil(currentData.length / 2) } },
    { id: 'bucket-2', fields: { _id: 'high', count: Math.floor(currentData.length / 2) } },
  ]

  return {
    steps: [{
      title: 'Bucket ($bucket)',
      description: `Categorize documents by ${groupField} into buckets.`,
      operation: 'group',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData,
      animation: { type: 'group-color', groupColors: { low: 0, high: 1 } },
    }],
    data: outputData,
  }
}

function buildMongoReplaceRoot(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  const newRoot = stage.description || stage.label || 'nested document'

  return {
    steps: [{
      title: 'Replace root ($replaceRoot)',
      description: `Replace each document root with ${newRoot}.`,
      operation: 'project',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      animation: { type: 'reshape' },
    }],
    data: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

function buildMongoGenericStage(
  stage: UnifiedAstNode,
  query: string,
  currentData: DataRow[],
): StepBuildResult {
  return {
    steps: [{
      title: stage.label || stage.type,
      description: stage.description || `Execute ${stage.type} stage.`,
      operation: 'other',
      nodeId: stage.id,
      astNodeType: stage.type,
      sourceRange: stage.sourceRange,
      queryFragment: extractFragment(query, stage.sourceRange),
      inputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      outputData: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
      animation: { type: 'passthrough' },
    }],
    data: currentData.map((r) => ({ id: r.id, fields: { ...r.fields } })),
  }
}

// ---------------------------------------------------------------------------
// Shared Helpers
// ---------------------------------------------------------------------------

function collectClauses(
  node: UnifiedAstNode,
  map: Map<AstNodeType, UnifiedAstNode[]>,
): void {
  const CLAUSE_TYPES = new Set<AstNodeType>([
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
    AstNodeType.SUBQUERY,
    AstNodeType.TABLE,
  ])

  for (const child of node.children) {
    if (CLAUSE_TYPES.has(child.type)) {
      const list = map.get(child.type) ?? []
      list.push(child)
      map.set(child.type, list)
    }
    if (child.type === AstNodeType.ROOT || child.type === AstNodeType.UNION) {
      collectClauses(child, map)
    }
  }
}

function collectChildLabels(node: UnifiedAstNode): string[] {
  return node.children.map((c) => c.label).filter(Boolean)
}

function extractFragment(query: string, range?: SourceRange): string | undefined {
  if (!range) return undefined
  if (range.from < 0 || range.to > query.length || range.from >= range.to) return undefined
  return query.slice(range.from, range.to)
}

function defaultFields(): FieldDef[] {
  return [
    { name: 'id', type: 'number' },
    { name: 'name', type: 'string' },
    { name: 'status', type: 'string' },
    { name: 'amount', type: 'number' },
  ]
}

// ---------------------------------------------------------------------------
// Simple condition evaluator (best-effort)
// ---------------------------------------------------------------------------

interface ConditionInfo {
  field: string
  operator: string
  value: DataValue
}

function parseSimpleCondition(node: UnifiedAstNode): ConditionInfo | null {
  const text = node.description || node.label || ''

  const strEq = text.match(/(\w+)\s*=\s*['"]([^'"]+)['"]/i)
  if (strEq?.[1] && strEq[2]) return { field: strEq[1], operator: '=', value: strEq[2] }

  const numEq = text.match(/(\w+)\s*=\s*(\d+(?:\.\d+)?)\b/i)
  if (numEq?.[1] && numEq[2]) return { field: numEq[1], operator: '=', value: parseFloat(numEq[2]) }

  const gte = text.match(/(\w+)\s*>=\s*(\d+(?:\.\d+)?)/i)
  if (gte?.[1] && gte[2]) return { field: gte[1], operator: '>=', value: parseFloat(gte[2]) }

  const gt = text.match(/(\w+)\s*>\s*(\d+(?:\.\d+)?)/i)
  if (gt?.[1] && gt[2]) return { field: gt[1], operator: '>', value: parseFloat(gt[2]) }

  const lt = text.match(/(\w+)\s*<\s*(\d+(?:\.\d+)?)/i)
  if (lt?.[1] && lt[2]) return { field: lt[1], operator: '<', value: parseFloat(lt[2]) }

  const neq = text.match(/(\w+)\s*!=\s*['"]([^'"]+)['"]/i)
  if (neq?.[1] && neq[2]) return { field: neq[1], operator: '!=', value: neq[2] }

  return null
}

function evaluateCondition(fields: DataRecord, cond: ConditionInfo): boolean {
  const val = fields[cond.field]
  if (val === undefined || val === null) return false

  switch (cond.operator) {
    case '=':
      return val === cond.value || String(val) === String(cond.value)
    case '!=':
      return val !== cond.value && String(val) !== String(cond.value)
    case '>':
      return typeof val === 'number' && typeof cond.value === 'number' && val > cond.value
    case '<':
      return typeof val === 'number' && typeof cond.value === 'number' && val < cond.value
    case '>=':
      return typeof val === 'number' && typeof cond.value === 'number' && val >= cond.value
    default:
      return true
  }
}
