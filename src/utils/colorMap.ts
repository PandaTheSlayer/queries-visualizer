import { AstNodeType } from '../parsers/types'

export const nodeColorMap: Record<string, string> = {
  [AstNodeType.SELECT]: 'var(--node-select)',
  [AstNodeType.FROM]: 'var(--node-table)',
  [AstNodeType.JOIN]: 'var(--node-join)',
  [AstNodeType.WHERE]: 'var(--node-where)',
  [AstNodeType.HAVING]: 'var(--node-where)',
  [AstNodeType.CONDITION]: 'var(--node-where)',
  [AstNodeType.GROUP_BY]: 'var(--node-group)',
  [AstNodeType.ORDER_BY]: 'var(--node-order)',
  [AstNodeType.LIMIT]: 'var(--node-order)',
  [AstNodeType.TABLE]: 'var(--node-table)',
  [AstNodeType.COLUMN]: 'var(--node-select)',
  [AstNodeType.FUNCTION]: 'var(--node-output)',
  [AstNodeType.WINDOW]: 'var(--node-output)',
  [AstNodeType.EXPRESSION]: 'var(--node-default)',
  [AstNodeType.CTE]: 'var(--node-stage)',
  [AstNodeType.SUBQUERY]: 'var(--node-stage)',
  [AstNodeType.UNION]: 'var(--node-stage)',
  // MongoDB
  [AstNodeType.STAGE_MATCH]: 'var(--node-where)',
  [AstNodeType.STAGE_GROUP]: 'var(--node-group)',
  [AstNodeType.STAGE_LOOKUP]: 'var(--node-join)',
  [AstNodeType.STAGE_UNWIND]: 'var(--node-join)',
  [AstNodeType.STAGE_PROJECT]: 'var(--node-select)',
  [AstNodeType.STAGE_SORT]: 'var(--node-order)',
  [AstNodeType.STAGE_LIMIT]: 'var(--node-order)',
  [AstNodeType.STAGE_ADD_FIELDS]: 'var(--node-select)',
  [AstNodeType.STAGE_FACET]: 'var(--node-stage)',
  [AstNodeType.STAGE_COUNT]: 'var(--node-group)',
  [AstNodeType.STAGE_BUCKET]: 'var(--node-group)',
  [AstNodeType.STAGE_REPLACE_ROOT]: 'var(--node-output)',
  [AstNodeType.STAGE_OUT]: 'var(--node-output)',
  [AstNodeType.STAGE_MERGE]: 'var(--node-output)',
  [AstNodeType.PIPELINE]: 'var(--node-stage)',
  [AstNodeType.FIELD]: 'var(--node-default)',
  [AstNodeType.ACCUMULATOR]: 'var(--node-group)',
  [AstNodeType.OPERATOR]: 'var(--node-output)',
  [AstNodeType.ROOT]: 'var(--node-default)',
  [AstNodeType.UNKNOWN]: 'var(--node-default)',
}

export function getNodeColor(type: AstNodeType | string): string {
  return nodeColorMap[type] || 'var(--node-default)'
}
