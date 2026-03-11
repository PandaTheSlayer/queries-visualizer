import { AstNodeType } from '../parsers/types'
import type { UnifiedAstNode } from '../parsers/types'
import type { DataRow, DataRecord, DataValue, SchemaInfo, FieldDef } from './dataFlowTypes'

// ---------------------------------------------------------------------------
// Dictionaries for realistic-looking sample data
// ---------------------------------------------------------------------------

const NAMES = ['Alice', 'Bob', 'Charlie', 'Diana', 'Eve', 'Frank', 'Grace', 'Hank', 'Ivy', 'Jack']
const STATUSES = ['active', 'inactive', 'pending', 'settled', 'cancelled', 'completed', 'open', 'closed']
const CATEGORIES = ['electronics', 'books', 'clothing', 'food', 'health', 'music', 'games', 'tools']
const CITIES = ['New York', 'London', 'Tokyo', 'Paris', 'Berlin', 'Sydney', 'Toronto', 'Mumbai']
const DEPARTMENTS = ['engineering', 'marketing', 'sales', 'design', 'finance', 'support', 'hr', 'operations']

const STRING_POOLS: Record<string, string[]> = {
  name: NAMES,
  first_name: NAMES,
  last_name: NAMES,
  username: NAMES.map((n) => n.toLowerCase()),
  status: STATUSES,
  state: STATUSES,
  category: CATEGORIES,
  type: CATEGORIES,
  city: CITIES,
  location: CITIES,
  country: CITIES,
  department: DEPARTMENTS,
  team: DEPARTMENTS,
}

// ---------------------------------------------------------------------------
// Schema extraction from AST
// ---------------------------------------------------------------------------

interface ExtractedColumn {
  table?: string
  column: string
  inferredType?: 'string' | 'number' | 'boolean' | 'date'
  literalValues?: DataValue[]
}

/**
 * Walk the AST and extract schema information: table names, column names,
 * types inferred from context (comparisons, aggregations), and literal values.
 */
export function extractSchema(ast: UnifiedAstNode): SchemaInfo {
  const columns: ExtractedColumn[] = []
  walkForSchema(ast, columns)

  // Group columns by table — if no table context, use '_default'
  const tableMap = new Map<string, Map<string, ExtractedColumn>>()

  for (const col of columns) {
    const tableName = col.table || '_default'
    if (!tableMap.has(tableName)) tableMap.set(tableName, new Map())
    const colMap = tableMap.get(tableName)!
    const existing = colMap.get(col.column)
    if (existing) {
      // Merge type / values
      if (col.inferredType && !existing.inferredType) existing.inferredType = col.inferredType
      if (col.literalValues) {
        existing.literalValues = [...(existing.literalValues || []), ...col.literalValues]
      }
    } else {
      colMap.set(col.column, { ...col })
    }
  }

  const schema: SchemaInfo = { tables: {} }
  for (const [table, colMap] of tableMap) {
    schema.tables[table] = Array.from(colMap.values()).map((col) => ({
      name: col.column,
      type: col.inferredType || guessTypeFromName(col.column),
      possibleValues: col.literalValues,
    }))
  }

  return schema
}

function walkForSchema(node: UnifiedAstNode, columns: ExtractedColumn[]): void {
  // Extract column references
  if (node.type === AstNodeType.COLUMN || node.type === AstNodeType.FIELD) {
    const parts = node.label.split('.')
    const colName = parts.length > 1 ? (parts[parts.length - 1] ?? parts[0] ?? 'unknown') : (parts[0] ?? 'unknown')
    const tableName = parts.length > 1 ? parts[0] : undefined
    columns.push({ table: tableName, column: colName })
  }

  // Look at conditions for type inference and literal values
  if (node.type === AstNodeType.CONDITION || node.type === AstNodeType.EXPRESSION) {
    extractFromCondition(node, columns)
  }

  // Aggregation functions → numeric inference
  if (node.type === AstNodeType.FUNCTION || node.type === AstNodeType.ACCUMULATOR) {
    const funcLabel = node.label.toUpperCase()
    if (['SUM', 'AVG', 'MIN', 'MAX', 'COUNT', '$SUM', '$AVG', '$MIN', '$MAX'].includes(funcLabel)) {
      for (const child of node.children) {
        if (child.type === AstNodeType.COLUMN || child.type === AstNodeType.FIELD) {
          columns.push({
            table: undefined,
            column: child.label.replace(/^.*\./, ''),
            inferredType: 'number',
          })
        }
      }
    }
  }

  // MongoDB stage-specific extraction
  if (node.type === AstNodeType.STAGE_MATCH) {
    for (const child of node.children) {
      if (child.type === AstNodeType.FIELD) {
        columns.push({ column: child.label.replace(/^\$/, '') })
      }
    }
  }

  if (node.type === AstNodeType.STAGE_GROUP) {
    const groupBy = node.metadata?.groupBy as string | undefined
    if (groupBy) {
      columns.push({ column: groupBy.replace(/^\$/, '') })
    }
  }

  for (const child of node.children) {
    walkForSchema(child, columns)
  }
}

function extractFromCondition(node: UnifiedAstNode, columns: ExtractedColumn[]): void {
  const label = node.label || node.description || ''

  // Pattern: column = 'string_value' or column = "string_value"
  const strMatch = label.match(/(\w+)\s*=\s*['"]([^'"]+)['"]/i)
  if (strMatch && strMatch[1] && strMatch[2]) {
    columns.push({
      column: strMatch[1],
      inferredType: 'string',
      literalValues: [strMatch[2]],
    })
  }

  // Pattern: column = number or column > number etc.
  const numMatch = label.match(/(\w+)\s*[=<>!]+\s*(\d+(?:\.\d+)?)/i)
  if (numMatch && numMatch[1] && numMatch[2] && !strMatch) {
    columns.push({
      column: numMatch[1],
      inferredType: 'number',
      literalValues: [parseFloat(numMatch[2])],
    })
  }

  // Recurse into children
  for (const child of node.children) {
    if (child.type === AstNodeType.COLUMN || child.type === AstNodeType.FIELD) {
      columns.push({ column: child.label.replace(/^.*\./, '') })
    }
  }
}

function guessTypeFromName(name: string): 'string' | 'number' | 'boolean' | 'date' {
  const lower = name.toLowerCase()
  if (/^(id|_id|count|amount|total|price|quantity|sum|avg|num|number|age|score|rating|balance)/.test(lower)) return 'number'
  if (/^(is_|has_|can_|enabled|active|visible|deleted)/.test(lower)) return 'boolean'
  if (/(date|time|created|updated|timestamp|_at)$/.test(lower)) return 'date'
  return 'string'
}

// ---------------------------------------------------------------------------
// Row generation
// ---------------------------------------------------------------------------

let globalRowId = 0

function nextRowId(): string {
  return `row-${++globalRowId}`
}

export function resetRowIds(): void {
  globalRowId = 0
}

/**
 * Generate sample rows for a table using its schema.
 * Uses deterministic seeding based on table name for reproducibility.
 */
export function generateRows(
  tableName: string,
  fields: FieldDef[],
  count: number = 6,
  seed: number = 0,
): DataRow[] {
  const hasId = fields.some((f) => f.name.toLowerCase() === 'id' || f.name.toLowerCase() === '_id')
  const effectiveFields: FieldDef[] = hasId ? fields : [{ name: 'id', type: 'number' }, ...fields]

  const rows: DataRow[] = []
  const baseSeed = hashString(tableName) + seed

  for (let i = 0; i < count; i++) {
    const record: DataRecord = {}
    for (const field of effectiveFields) {
      record[field.name] = generateValue(field, i, baseSeed + i)
    }
    rows.push({ id: nextRowId(), fields: record })
  }

  return rows
}

function generateValue(field: FieldDef, index: number, seed: number): DataValue {
  // If we have specific possible values, use them
  if (field.possibleValues && field.possibleValues.length > 0) {
    if (index < 4) {
      const val = field.possibleValues[index % field.possibleValues.length]
      return val ?? null
    } else {
      return generateAlternateValue(field, index, seed)
    }
  }

  // Check string pools for the field name
  const poolKey = field.name.toLowerCase().replace(/[^a-z_]/g, '')
  const pool = STRING_POOLS[poolKey]
  if (pool && field.type === 'string') {
    return pool[(seed + index) % pool.length] ?? field.name
  }

  switch (field.type) {
    case 'number':
      if (field.name.toLowerCase().includes('id') || field.name.toLowerCase() === '_id') {
        return index + 1
      }
      return seededRandom(seed + index, 1, 1000)
    case 'boolean':
      return index % 2 === 0
    case 'date':
      return `2024-0${(index % 9) + 1}-${String((index * 5 + 3) % 28 + 1).padStart(2, '0')}`
    case 'string':
    default:
      return `${field.name}_${index + 1}`
  }
}

function generateAlternateValue(field: FieldDef, index: number, seed: number): DataValue {
  switch (field.type) {
    case 'number':
      return seededRandom(seed + index + 100, 1, 1000)
    case 'string': {
      const poolKey = field.name.toLowerCase().replace(/[^a-z_]/g, '')
      const pool = STRING_POOLS[poolKey]
      if (pool) {
        const unusedValues = pool.filter((v) => !field.possibleValues?.includes(v))
        if (unusedValues.length > 0) return unusedValues[index % unusedValues.length] ?? field.name
      }
      return `${field.name}_other_${index}`
    }
    case 'boolean':
      return index % 3 !== 0
    case 'date':
      return `2023-${String((index % 12) + 1).padStart(2, '0')}-15`
    default:
      return `val_${index}`
  }
}

/**
 * Generate rows for a secondary (join) table that partially overlaps
 * with the primary table's key values.
 */
export function generateJoinRows(
  tableName: string,
  fields: FieldDef[],
  primaryKeyField: string,
  primaryKeyValues: DataValue[],
  count: number = 5,
): DataRow[] {
  const hasId = fields.some((f) => f.name === primaryKeyField)
  const effectiveFields: FieldDef[] = hasId ? fields : [{ name: primaryKeyField, type: 'number' }, ...fields]
  const baseSeed = hashString(tableName) + 500

  const rows: DataRow[] = []
  for (let i = 0; i < count; i++) {
    const record: DataRecord = {}
    for (const field of effectiveFields) {
      if (field.name === primaryKeyField) {
        if (i < 3 && i < primaryKeyValues.length) {
          const pkVal = primaryKeyValues[i]
          record[field.name] = pkVal !== undefined ? pkVal : i + 1
        } else {
          record[field.name] = i + 100
        }
      } else {
        record[field.name] = generateValue(field, i, baseSeed + i)
      }
    }
    rows.push({ id: nextRowId(), fields: record })
  }

  return rows
}

// ---------------------------------------------------------------------------
// Utilities
// ---------------------------------------------------------------------------

function hashString(s: string): number {
  let hash = 0
  for (let i = 0; i < s.length; i++) {
    hash = ((hash << 5) - hash + s.charCodeAt(i)) | 0
  }
  return Math.abs(hash)
}

function seededRandom(seed: number, min: number, max: number): number {
  const x = Math.sin(seed * 9301 + 49297) * 233280
  const normalized = x - Math.floor(x)
  return Math.round(min + normalized * (max - min))
}
