export type Dialect = 'mysql' | 'clickhouse' | 'mongodb';

export enum AstNodeType {
  // SQL types
  SELECT = 'SELECT',
  FROM = 'FROM',
  JOIN = 'JOIN',
  WHERE = 'WHERE',
  GROUP_BY = 'GROUP_BY',
  HAVING = 'HAVING',
  ORDER_BY = 'ORDER_BY',
  LIMIT = 'LIMIT',
  UNION = 'UNION',
  SUBQUERY = 'SUBQUERY',
  CTE = 'CTE',
  COLUMN = 'COLUMN',
  TABLE = 'TABLE',
  EXPRESSION = 'EXPRESSION',
  FUNCTION = 'FUNCTION',
  WINDOW = 'WINDOW',
  CONDITION = 'CONDITION',
  // MongoDB types
  STAGE_MATCH = 'STAGE_MATCH',
  STAGE_GROUP = 'STAGE_GROUP',
  STAGE_LOOKUP = 'STAGE_LOOKUP',
  STAGE_UNWIND = 'STAGE_UNWIND',
  STAGE_PROJECT = 'STAGE_PROJECT',
  STAGE_SORT = 'STAGE_SORT',
  STAGE_LIMIT = 'STAGE_LIMIT',
  STAGE_ADD_FIELDS = 'STAGE_ADD_FIELDS',
  STAGE_FACET = 'STAGE_FACET',
  STAGE_COUNT = 'STAGE_COUNT',
  STAGE_BUCKET = 'STAGE_BUCKET',
  STAGE_REPLACE_ROOT = 'STAGE_REPLACE_ROOT',
  STAGE_OUT = 'STAGE_OUT',
  STAGE_MERGE = 'STAGE_MERGE',
  PIPELINE = 'PIPELINE',
  FIELD = 'FIELD',
  ACCUMULATOR = 'ACCUMULATOR',
  OPERATOR = 'OPERATOR',
  // Generic
  ROOT = 'ROOT',
  UNKNOWN = 'UNKNOWN',
}

export interface SourceRange {
  from: number;
  to: number;
}

export interface UnifiedAstNode {
  id: string;
  type: AstNodeType;
  label: string;
  description?: string;
  sourceRange?: SourceRange;
  children: UnifiedAstNode[];
  metadata?: Record<string, unknown>;
}

export interface ParseResult {
  ast: UnifiedAstNode;
  sourceMap: Map<string, SourceRange>;
  errors: ParseError[];
  dialect: Dialect;
  rawAst?: unknown;
}

export interface ParseError {
  message: string;
  line?: number;
  column?: number;
  offset?: number;
}

export interface Parser {
  parse(query: string): ParseResult;
  dialect: Dialect;
}
