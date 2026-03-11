import { Parser as SqlParser } from 'node-sql-parser';
import type {
  Parser,
  ParseResult,
  ParseError,
  UnifiedAstNode,
  SourceRange,
  Dialect,
} from '../types';
import { AstNodeType } from '../types';

// ────────────────────────────────────────────────────────────────────────────────
// ID generation
// ────────────────────────────────────────────────────────────────────────────────

let _idCounter = 0;

function resetIds(): void {
  _idCounter = 0;
}

function nextId(prefix: string): string {
  return `${prefix}_${_idCounter++}`;
}

// ────────────────────────────────────────────────────────────────────────────────
// Node factory
// ────────────────────────────────────────────────────────────────────────────────

function makeNode(
  type: AstNodeType,
  label: string,
  opts: {
    description?: string;
    sourceRange?: SourceRange;
    children?: UnifiedAstNode[];
    metadata?: Record<string, unknown>;
  } = {},
): UnifiedAstNode {
  return {
    id: nextId(type.toLowerCase()),
    type,
    label,
    description: opts.description,
    sourceRange: opts.sourceRange,
    children: opts.children ?? [],
    metadata: opts.metadata,
  };
}

// ────────────────────────────────────────────────────────────────────────────────
// Source-range helpers
// ────────────────────────────────────────────────────────────────────────────────

/**
 * Case-insensitive search for `needle` inside `haystack`, starting from `searchFrom`.
 * Returns a SourceRange or undefined if not found.
 */
function findRange(
  haystack: string,
  needle: string,
  searchFrom = 0,
): SourceRange | undefined {
  if (!needle) return undefined;
  const idx = haystack.toLowerCase().indexOf(needle.toLowerCase(), searchFrom);
  if (idx === -1) return undefined;
  return { from: idx, to: idx + needle.length };
}

/**
 * Use the library's `exprToSQL` to reconstruct a SQL fragment, then locate it
 * in the original source. This is a pragmatic approach since node-sql-parser
 * doesn't provide source locations from `astify`.
 */
function exprRange(
  sqlParser: SqlParser,
  expr: unknown,
  source: string,
  searchFrom = 0,
): SourceRange | undefined {
  try {
    const sql = sqlParser.exprToSQL(expr);
    return findRange(source, stripBackticks(sql), searchFrom);
  } catch {
    return undefined;
  }
}

/**
 * Reconstruct a full statement via `sqlify` and locate it in the original source.
 */
function stmtRange(
  sqlParser: SqlParser,
  ast: unknown,
  source: string,
  searchFrom = 0,
): SourceRange | undefined {
  try {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const sql = sqlParser.sqlify(ast as any);
    return findRange(source, stripBackticks(sql), searchFrom);
  } catch {
    return undefined;
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Expression → label helpers
// ────────────────────────────────────────────────────────────────────────────────

function stripBackticks(s: string): string {
  return s.replace(/`/g, '');
}

/** Use the library to render an expression as SQL, falling back to manual reconstruction. */
function exprLabel(sqlParser: SqlParser, expr: unknown): string {
  if (!expr) return '?';
  try {
    const sql = sqlParser.exprToSQL(expr);
    return stripBackticks(sql);
  } catch {
    return fallbackExprLabel(expr);
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function fallbackExprLabel(expr: any): string {
  if (!expr) return '?';
  if (typeof expr === 'string') return expr;
  switch (expr.type) {
    case 'column_ref': {
      const tbl = expr.table ? `${expr.table}.` : '';
      const col =
        typeof expr.column === 'string'
          ? expr.column
          : expr.column?.expr?.value ?? '*';
      return `${tbl}${col}`;
    }
    case 'star':
      return '*';
    case 'number':
      return String(expr.value);
    case 'single_quote_string':
    case 'string':
    case 'double_quote_string':
      return `'${expr.value}'`;
    case 'null':
      return 'NULL';
    case 'bool':
      return String(expr.value);
    case 'param':
      return `:${expr.value}`;
    case 'aggr_func': {
      const distinct = expr.args?.distinct ? 'DISTINCT ' : '';
      const argStr = expr.args?.expr ? fallbackExprLabel(expr.args.expr) : '';
      return `${expr.name}(${distinct}${argStr})`;
    }
    case 'function': {
      const name = extractFunctionName(expr);
      const args =
        expr.args?.value?.map((a: any) => fallbackExprLabel(a)).join(', ') ?? '';
      return `${name}(${args})`;
    }
    case 'binary_expr':
      return `${fallbackExprLabel(expr.left)} ${expr.operator} ${fallbackExprLabel(expr.right)}`;
    case 'expr_list':
      return expr.value?.map((v: any) => fallbackExprLabel(v)).join(', ') ?? '';
    case 'interval':
      return `INTERVAL ${fallbackExprLabel(expr.expr)} ${expr.unit}`;
    case 'cast':
      return `CAST(${fallbackExprLabel(expr.expr)} AS ${expr.target?.[0]?.dataType ?? '?'})`;
    case 'case':
      return 'CASE ...';
    default:
      if (expr.value !== undefined) return String(expr.value);
      return expr.type ?? '?';
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function extractFunctionName(expr: any): string {
  if (!expr?.name) return 'FUNC';
  if (typeof expr.name === 'string') return expr.name;
  if (expr.name?.name) {
    if (Array.isArray(expr.name.name)) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return expr.name.name.map((n: any) => n.value ?? n).join('.');
    }
    return String(expr.name.name);
  }
  return 'FUNC';
}

/** Truncate a label to a maximum length. */
function truncate(s: string, max: number): string {
  return s.length > max ? s.slice(0, max - 3) + '...' : s;
}

// ────────────────────────────────────────────────────────────────────────────────
// Walk context
// ────────────────────────────────────────────────────────────────────────────────

interface WalkContext {
  sqlParser: SqlParser;
  source: string;
  sourceMap: Map<string, SourceRange>;
  errors: ParseError[];
}

function recordRange(ctx: WalkContext, n: UnifiedAstNode): void {
  if (n.sourceRange) {
    ctx.sourceMap.set(n.id, n.sourceRange);
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Top-level dispatch
// ────────────────────────────────────────────────────────────────────────────────

/** Handle UNION chains (linked list via `_next` / `set_op`) or a single SELECT. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkStatement(ast: any, ctx: WalkContext): UnifiedAstNode {
  if (ast._next) {
    return walkUnion(ast, ctx);
  }
  if (ast.type === 'select') {
    return walkSelect(ast, ctx);
  }
  // Non-SELECT (INSERT, UPDATE, etc.) — not the primary target but be robust
  const n = makeNode(AstNodeType.UNKNOWN, ast.type?.toUpperCase() ?? 'UNKNOWN');
  recordRange(ctx, n);
  return n;
}

// ── UNION ───────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkUnion(ast: any, ctx: WalkContext): UnifiedAstNode {
  const children: UnifiedAstNode[] = [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  let current: any = ast;
  while (current) {
    try {
      children.push(walkSelect(current, ctx));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error in UNION branch: ${msg}` });
    }
    if (current._next) {
      const setOp = current.set_op?.toUpperCase() ?? 'UNION';
      const marker = makeNode(AstNodeType.UNION, setOp, {
        sourceRange: findRange(ctx.source, setOp),
      });
      recordRange(ctx, marker);
      children.push(marker);
    }
    current = current._next ?? null;
  }

  const unionNode = makeNode(AstNodeType.UNION, 'UNION', {
    children,
    sourceRange: stmtRange(ctx.sqlParser, ast, ctx.source),
  });
  recordRange(ctx, unionNode);
  return unionNode;
}

// ── SELECT ──────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkSelect(ast: any, ctx: WalkContext): UnifiedAstNode {
  const children: UnifiedAstNode[] = [];

  // CTEs (WITH)
  if (ast.with && Array.isArray(ast.with)) {
    for (const cte of ast.with) {
      try {
        children.push(walkCte(cte, ctx));
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        ctx.errors.push({ message: `Error parsing CTE: ${msg}` });
      }
    }
  }

  // SELECT columns
  try {
    children.push(walkColumns(ast, ctx));
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    ctx.errors.push({ message: `Error parsing columns: ${msg}` });
  }

  // FROM (base tables only, joins handled separately)
  if (ast.from) {
    try {
      const fromResult = walkFrom(ast.from, ctx);
      children.push(fromResult.fromNode);
      children.push(...fromResult.joinNodes);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing FROM: ${msg}` });
    }
  }

  // WHERE
  if (ast.where) {
    try {
      children.push(walkWhere(ast.where, ctx));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing WHERE: ${msg}` });
    }
  }

  // GROUP BY
  if (ast.groupby?.columns && ast.groupby.columns.length > 0) {
    try {
      children.push(walkGroupBy(ast.groupby, ctx));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing GROUP BY: ${msg}` });
    }
  }

  // HAVING
  if (ast.having) {
    try {
      children.push(walkHaving(ast.having, ctx));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing HAVING: ${msg}` });
    }
  }

  // WINDOW clause (named windows at statement level)
  if (ast.window) {
    try {
      children.push(walkNamedWindow(ast.window, ctx));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing WINDOW: ${msg}` });
    }
  }

  // ORDER BY
  if (ast.orderby) {
    try {
      children.push(walkOrderBy(ast.orderby, ctx));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing ORDER BY: ${msg}` });
    }
  }

  // LIMIT
  if (ast.limit) {
    try {
      children.push(walkLimit(ast.limit, ctx));
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing LIMIT: ${msg}` });
    }
  }

  const selectStmt = makeNode(AstNodeType.ROOT, 'Query', {
    children,
    sourceRange: stmtRange(ctx.sqlParser, ast, ctx.source),
  });
  recordRange(ctx, selectStmt);
  return selectStmt;
}

// ── CTE ─────────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkCte(cte: any, ctx: WalkContext): UnifiedAstNode {
  const cteName: string = cte.name?.value ?? cte.name ?? '?';
  const subChildren: UnifiedAstNode[] = [];

  if (cte.stmt?.ast) {
    subChildren.push(walkStatement(cte.stmt.ast, ctx));
  }

  const cteNode = makeNode(AstNodeType.CTE, `WITH ${cteName}`, {
    children: subChildren,
    description: `Common Table Expression "${cteName}"`,
    metadata: { cteName },
    sourceRange: findRange(ctx.source, `${cteName} AS`),
  });
  recordRange(ctx, cteNode);
  return cteNode;
}

// ── COLUMNS (SELECT clause) ────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkColumns(ast: any, ctx: WalkContext): UnifiedAstNode {
  const children: UnifiedAstNode[] = [];
  const columns = ast.columns;

  if (columns === '*') {
    children.push(
      makeNode(AstNodeType.COLUMN, '*', { metadata: { star: true } }),
    );
  } else if (Array.isArray(columns)) {
    for (const col of columns) {
      try {
        children.push(walkColumnExpr(col, ctx));
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        ctx.errors.push({ message: `Error parsing column: ${msg}` });
      }
    }
  }

  const distinctPrefix = ast.distinct ? 'SELECT DISTINCT' : 'SELECT';
  const selectNode = makeNode(AstNodeType.SELECT, distinctPrefix, {
    children,
    sourceRange: findRange(ctx.source, distinctPrefix),
  });
  recordRange(ctx, selectNode);
  return selectNode;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkColumnExpr(col: any, ctx: WalkContext): UnifiedAstNode {
  const expr = col.expr;
  const alias = resolveAlias(col.as);
  const rawLabel = exprLabel(ctx.sqlParser, expr);
  const label = alias ? `${rawLabel} AS ${alias}` : rawLabel;
  const nodeType = classifyColumnExpr(expr);
  const children: UnifiedAstNode[] = [];

  // Window function → add WINDOW child
  if (expr?.over) {
    const windowChild = walkWindowSpec(expr.over, ctx);
    if (windowChild) children.push(windowChild);
  }

  // Subquery in expression
  if (isSubquery(expr)) {
    const sub = walkStatement(expr.ast ?? expr.expr?.ast ?? expr, ctx);
    children.push(sub);
  }

  // Aggregate function → add EXPRESSION child for arguments
  if (expr?.type === 'aggr_func' && expr.args?.expr) {
    children.push(
      makeNode(AstNodeType.EXPRESSION, fallbackExprLabel(expr.args.expr), {
        metadata: { argType: expr.args.expr.type },
      }),
    );
  }

  const n = makeNode(nodeType, label, {
    children,
    metadata: {
      ...(alias ? { alias } : {}),
      exprType: expr?.type,
      ...(expr?.type === 'aggr_func' ? { functionName: expr.name, aggregate: true } : {}),
      ...(expr?.type === 'function' ? { functionName: extractFunctionName(expr) } : {}),
    },
    sourceRange: exprRange(ctx.sqlParser, expr, ctx.source),
  });
  recordRange(ctx, n);
  return n;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function resolveAlias(as: any): string | null {
  if (!as) return null;
  if (typeof as === 'string') return as;
  if (as.value) return String(as.value);
  return String(as);
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function classifyColumnExpr(expr: any): AstNodeType {
  if (!expr) return AstNodeType.COLUMN;
  switch (expr.type) {
    case 'aggr_func':
    case 'function':
      return AstNodeType.FUNCTION;
    case 'binary_expr':
    case 'case':
    case 'cast':
    case 'interval':
      return AstNodeType.EXPRESSION;
    case 'column_ref':
    case 'star':
    default:
      return AstNodeType.COLUMN;
  }
}

// ── WINDOW spec ─────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkWindowSpec(over: any, ctx: WalkContext): UnifiedAstNode | null {
  if (!over) return null;

  const spec =
    over.as_window_specification?.window_specification ??
    over.as_window_specification ??
    null;

  // Named window reference (e.g. OVER w)
  if (!spec && typeof over.as_window_specification === 'string') {
    return makeNode(AstNodeType.WINDOW, `OVER ${over.as_window_specification}`);
  }
  if (!spec) return makeNode(AstNodeType.WINDOW, 'OVER ()');

  const parts: string[] = [];

  if (spec.partitionby && Array.isArray(spec.partitionby) && spec.partitionby.length > 0) {
    const cols = spec.partitionby
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((p: any) => exprLabel(ctx.sqlParser, p.expr ?? p))
      .join(', ');
    parts.push(`PARTITION BY ${cols}`);
  }

  if (spec.orderby && Array.isArray(spec.orderby) && spec.orderby.length > 0) {
    const cols = spec.orderby
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      .map((o: any) => `${exprLabel(ctx.sqlParser, o.expr)} ${o.type ?? 'ASC'}`)
      .join(', ');
    parts.push(`ORDER BY ${cols}`);
  }

  if (spec.window_frame_clause) {
    parts.push(String(spec.window_frame_clause));
  }

  const label = parts.length > 0 ? `OVER (${parts.join(' ')})` : 'OVER ()';
  return makeNode(AstNodeType.WINDOW, label, {
    metadata: { partitionby: spec.partitionby, orderby: spec.orderby },
  });
}

// ── FROM ────────────────────────────────────────────────────────────────────────

interface FromResult {
  fromNode: UnifiedAstNode;
  joinNodes: UnifiedAstNode[];
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkFrom(from: any, ctx: WalkContext): FromResult {
  const tables: UnifiedAstNode[] = [];
  const joinNodes: UnifiedAstNode[] = [];
  const items = Array.isArray(from) ? from : [from];

  for (const item of items) {
    try {
      if (item.join) {
        joinNodes.push(walkJoin(item, ctx));
      } else if (item.expr?.ast) {
        // Subquery in FROM
        tables.push(walkSubqueryFrom(item, ctx));
      } else if (item.table) {
        tables.push(walkTable(item, ctx));
      } else if (item.type === 'dual') {
        tables.push(makeNode(AstNodeType.TABLE, 'DUAL'));
      }
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      ctx.errors.push({ message: `Error parsing FROM item: ${msg}` });
    }
  }

  const fromNode = makeNode(AstNodeType.FROM, 'FROM', {
    children: tables,
    sourceRange: findRange(ctx.source, 'FROM'),
  });
  recordRange(ctx, fromNode);

  return { fromNode, joinNodes };
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkTable(item: any, ctx: WalkContext): UnifiedAstNode {
  const db = item.db ? `${item.db}.` : '';
  const tableName: string = item.table ?? '?';
  const alias = item.as ? ` ${item.as}` : '';
  const label = `${db}${tableName}${alias}`;

  const tableNode = makeNode(AstNodeType.TABLE, label, {
    metadata: { table: tableName, alias: item.as, database: item.db },
    sourceRange: findRange(
      ctx.source,
      item.as ? `${tableName} ${item.as}` : tableName,
    ),
  });
  recordRange(ctx, tableNode);
  return tableNode;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkJoin(item: any, ctx: WalkContext): UnifiedAstNode {
  const joinType: string = item.join ?? 'JOIN';
  const children: UnifiedAstNode[] = [];

  // The joined table or subquery
  if (item.expr?.ast) {
    children.push(walkSubqueryFrom(item, ctx));
  } else if (item.table) {
    children.push(walkTable(item, ctx));
  }

  // ON condition
  if (item.on) {
    const onLabel = exprLabel(ctx.sqlParser, item.on);
    const condNode = makeNode(AstNodeType.CONDITION, `ON ${onLabel}`, {
      sourceRange: exprRange(ctx.sqlParser, item.on, ctx.source),
    });
    recordRange(ctx, condNode);
    children.push(condNode);
  }

  // USING clause
  if (item.using) {
    const usingCols = Array.isArray(item.using) ? item.using.join(', ') : String(item.using);
    children.push(makeNode(AstNodeType.CONDITION, `USING (${usingCols})`));
  }

  // Build the join label
  const tablePart = item.expr?.ast
    ? `(subquery)${item.as ? ` ${item.as}` : ''}`
    : `${item.table ?? '?'}${item.as ? ` ${item.as}` : ''}`;
  const onPart = item.on ? ` ON ${exprLabel(ctx.sqlParser, item.on)}` : '';
  const label = truncate(`${joinType} ${tablePart}${onPart}`, 200);

  const joinNode = makeNode(AstNodeType.JOIN, label, {
    children,
    metadata: { joinType, table: item.table, alias: item.as },
    sourceRange: findRange(ctx.source, `${joinType} ${item.table ?? ''}`),
  });
  recordRange(ctx, joinNode);
  return joinNode;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkSubqueryFrom(item: any, ctx: WalkContext): UnifiedAstNode {
  const subAst = item.expr?.ast;
  const alias = item.as ? ` ${item.as}` : '';
  const children: UnifiedAstNode[] = [];

  if (subAst) {
    children.push(walkStatement(subAst, ctx));
  }

  const subNode = makeNode(AstNodeType.SUBQUERY, `(subquery)${alias}`, {
    children,
    metadata: { alias: item.as },
    sourceRange: stmtRange(ctx.sqlParser, subAst, ctx.source),
  });
  recordRange(ctx, subNode);
  return subNode;
}

// ── WHERE ───────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkWhere(where: any, ctx: WalkContext): UnifiedAstNode {
  const children = flattenConditions(where, ctx);

  const whereNode = makeNode(AstNodeType.WHERE, 'WHERE', {
    children,
    sourceRange: findRange(ctx.source, 'WHERE'),
  });
  recordRange(ctx, whereNode);
  return whereNode;
}

/**
 * Flatten AND / OR trees into CONDITION children. Each leaf condition
 * becomes a CONDITION node. Subqueries within conditions are recursed into.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function flattenConditions(expr: any, ctx: WalkContext): UnifiedAstNode[] {
  if (!expr) return [];

  // Binary AND / OR → flatten into siblings
  if (expr.type === 'binary_expr' && (expr.operator === 'AND' || expr.operator === 'OR')) {
    const left = flattenConditions(expr.left, ctx);
    const right = flattenConditions(expr.right, ctx);
    return [...left, ...right];
  }

  // Leaf condition
  const children: UnifiedAstNode[] = [];
  walkExprForSubqueries(expr, ctx, children);

  const label = exprLabel(ctx.sqlParser, expr);
  const condNode = makeNode(AstNodeType.CONDITION, label, {
    children,
    metadata: { operator: expr.operator },
    sourceRange: exprRange(ctx.sqlParser, expr, ctx.source),
  });
  recordRange(ctx, condNode);
  return [condNode];
}

/**
 * Walk an expression recursively looking for embedded subqueries
 * (e.g. `EXISTS (SELECT ...)`, `IN (SELECT ...)`, scalar subqueries).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkExprForSubqueries(expr: any, ctx: WalkContext, into: UnifiedAstNode[]): void {
  if (!expr || typeof expr !== 'object') return;

  if (isSubquery(expr)) {
    const sub = walkStatement(expr.ast ?? expr, ctx);
    const subNode = makeNode(AstNodeType.SUBQUERY, '(subquery)', {
      children: [sub],
      sourceRange: stmtRange(ctx.sqlParser, expr.ast ?? expr, ctx.source),
    });
    recordRange(ctx, subNode);
    into.push(subNode);
    return;
  }

  // Recurse into common sub-fields
  for (const key of ['left', 'right', 'expr', 'args', 'value']) {
    const child = expr[key];
    if (child && typeof child === 'object') {
      if (Array.isArray(child)) {
        for (const item of child) {
          if (item && typeof item === 'object') {
            walkExprForSubqueries(item, ctx, into);
          }
        }
      } else {
        walkExprForSubqueries(child, ctx, into);
      }
    }
  }
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function isSubquery(expr: any): boolean {
  if (!expr) return false;
  if (expr.type === 'select') return true;
  if (expr.ast && expr.ast.type === 'select') return true;
  return false;
}

// ── GROUP BY ────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkGroupBy(groupby: any, ctx: WalkContext): UnifiedAstNode {
  const columns = groupby?.columns ?? groupby;
  const children: UnifiedAstNode[] = [];

  if (Array.isArray(columns)) {
    for (const col of columns) {
      const label = exprLabel(ctx.sqlParser, col);
      const child = makeNode(AstNodeType.COLUMN, label, {
        sourceRange: exprRange(ctx.sqlParser, col, ctx.source),
      });
      recordRange(ctx, child);
      children.push(child);
    }
  }

  const colLabels = children.map((c) => c.label).join(', ');
  const groupNode = makeNode(AstNodeType.GROUP_BY, `GROUP BY ${colLabels}`, {
    children,
    sourceRange: findRange(ctx.source, 'GROUP BY'),
  });
  recordRange(ctx, groupNode);
  return groupNode;
}

// ── HAVING ──────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkHaving(having: any, ctx: WalkContext): UnifiedAstNode {
  const children = flattenConditions(having, ctx);
  const havingNode = makeNode(AstNodeType.HAVING, 'HAVING', {
    children,
    sourceRange: findRange(ctx.source, 'HAVING'),
  });
  recordRange(ctx, havingNode);
  return havingNode;
}

// ── WINDOW (named, statement-level) ─────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkNamedWindow(windowClause: any, _ctx: WalkContext): UnifiedAstNode {
  const winExprs = windowClause.expr ?? [];
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const winChildren = winExprs.map((w: any) =>
    makeNode(AstNodeType.WINDOW, `WINDOW ${w.name}`, {
      metadata: { windowName: w.name },
    }),
  );
  return makeNode(AstNodeType.WINDOW, 'WINDOW', { children: winChildren });
}

// ── ORDER BY ────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkOrderBy(orderby: any[], ctx: WalkContext): UnifiedAstNode {
  const children: UnifiedAstNode[] = [];

  for (const item of orderby) {
    const dir = item.type ?? 'ASC';
    const label = `${exprLabel(ctx.sqlParser, item.expr)} ${dir}`;
    const child = makeNode(AstNodeType.EXPRESSION, label, {
      metadata: { direction: dir },
      sourceRange: exprRange(ctx.sqlParser, item.expr, ctx.source),
    });
    recordRange(ctx, child);
    children.push(child);
  }

  const parts = children.map((c) => c.label).join(', ');
  const orderNode = makeNode(AstNodeType.ORDER_BY, `ORDER BY ${parts}`, {
    children,
    sourceRange: findRange(ctx.source, 'ORDER BY'),
  });
  recordRange(ctx, orderNode);
  return orderNode;
}

// ── LIMIT ───────────────────────────────────────────────────────────────────────

// eslint-disable-next-line @typescript-eslint/no-explicit-any
function walkLimit(limit: any, ctx: WalkContext): UnifiedAstNode {
  let label = 'LIMIT';

  if (limit.value && Array.isArray(limit.value)) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const vals = limit.value.map((v: any) => v.value ?? '?');
    if (limit.seperator === ',') {
      label = `LIMIT ${vals.join(', ')}`;
    } else if (vals.length === 2) {
      label = `LIMIT ${vals[0]} OFFSET ${vals[1]}`;
    } else {
      label = `LIMIT ${vals.join(', ')}`;
    }
  } else if (limit.value !== undefined) {
    label = `LIMIT ${limit.value}`;
  }

  const limitNode = makeNode(AstNodeType.LIMIT, label, {
    metadata: { value: limit.value },
    sourceRange: findRange(ctx.source, 'LIMIT'),
  });
  recordRange(ctx, limitNode);
  return limitNode;
}

// ────────────────────────────────────────────────────────────────────────────────
// Build unified AST from a parsed raw AST (used by the class)
// ────────────────────────────────────────────────────────────────────────────────

function buildAstFromRaw(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  rawAst: any,
  ctx: WalkContext,
): UnifiedAstNode {
  if (Array.isArray(rawAst)) {
    if (rawAst.length === 1 && rawAst[0] != null) {
      return walkStatement(rawAst[0], ctx);
    }
    const children = rawAst.map((stmt) => {
      try {
        return walkStatement(stmt, ctx);
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : String(e);
        ctx.errors.push({ message: `Error walking statement: ${msg}` });
        return makeNode(AstNodeType.UNKNOWN, 'ERROR');
      }
    });
    return makeNode(AstNodeType.ROOT, 'Statements', { children });
  }
  return walkStatement(rawAst, ctx);
}

// ────────────────────────────────────────────────────────────────────────────────
// Collect source ranges from a tree (post-hoc, for any ranges assigned directly)
// ────────────────────────────────────────────────────────────────────────────────

function collectSourceRanges(n: UnifiedAstNode, map: Map<string, SourceRange>): void {
  if (n.sourceRange) {
    map.set(n.id, n.sourceRange);
  }
  for (const child of n.children) {
    collectSourceRanges(child, map);
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Public: MySQLParser class
// ────────────────────────────────────────────────────────────────────────────────

export class MySQLParser implements Parser {
  readonly dialect: Dialect = 'mysql';
  private sqlParser = new SqlParser();

  parse(query: string): ParseResult {
    resetIds();

    const sourceMap = new Map<string, SourceRange>();
    const errors: ParseError[] = [];

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let rawAst: any;
    try {
      rawAst = this.sqlParser.astify(query, { database: 'MySQL' });
    } catch (e: unknown) {
      const errMsg = e instanceof Error ? e.message : String(e);
      const parseError: ParseError = { message: errMsg };

      // Try to extract line/column from error message
      const locMatch = errMsg.match(/line\s+(\d+)\s+col(?:umn)?\s+(\d+)/i);
      if (locMatch && locMatch[1] && locMatch[2]) {
        parseError.line = parseInt(locMatch[1], 10);
        parseError.column = parseInt(locMatch[2], 10);
      }

      // Also check for PEG.js-style location
      if (e && typeof e === 'object' && 'location' in e) {
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        const loc = (e as any).location;
        if (loc?.start) {
          parseError.line = loc.start.line;
          parseError.column = loc.start.column;
          parseError.offset = loc.start.offset;
        }
      }

      return {
        ast: makeNode(AstNodeType.ROOT, 'Query (parse error)', {
          description: errMsg,
        }),
        sourceMap,
        errors: [parseError],
        dialect: this.dialect,
        rawAst: undefined,
      };
    }

    const ctx: WalkContext = {
      sqlParser: this.sqlParser,
      source: query,
      sourceMap,
      errors,
    };

    let ast: UnifiedAstNode;
    try {
      ast = buildAstFromRaw(rawAst, ctx);
    } catch (e: unknown) {
      const msg = e instanceof Error ? e.message : String(e);
      errors.push({ message: `Error building AST: ${msg}` });
      ast = makeNode(AstNodeType.ROOT, 'Query (partial)', {
        sourceRange: { from: 0, to: query.length },
      });
    }

    // Ensure the root has a full-source range
    if (!ast.sourceRange) {
      ast.sourceRange = { from: 0, to: query.length };
    }

    // Merge any ranges collected during walk into the sourceMap
    collectSourceRanges(ast, sourceMap);

    return {
      ast,
      sourceMap,
      errors,
      dialect: this.dialect,
      rawAst,
    };
  }
}

// ────────────────────────────────────────────────────────────────────────────────
// Public: factory function
// ────────────────────────────────────────────────────────────────────────────────

export function createMySqlParser(): MySQLParser {
  return new MySQLParser();
}

export default createMySqlParser;

// Re-export helpers for testing
export {
  makeNode,
  exprLabel as exprToString,
  fallbackExprLabel,
  flattenConditions,
  walkColumnExpr as buildColumnNode,
  walkFrom as buildFromNode,
  walkWhere as buildWhereNode,
  buildAstFromRaw as buildAstFromParsed,
  collectSourceRanges,
  resetIds,
  nextId,
};
