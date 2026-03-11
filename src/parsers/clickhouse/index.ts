import {
  MySQLParser,
  makeNode,
  collectSourceRanges,
  resetIds,
} from '../mysql/index';
import {
  type Parser,
  type ParseResult,
  type ParseError,
  type UnifiedAstNode,
  type SourceRange,
  AstNodeType,
} from '../types';

// ---------------------------------------------------------------------------
// ClickHouse-specific function registry
// ---------------------------------------------------------------------------

const CH_FUNCTIONS: Record<string, string> = {
  // Conditional aggregates
  countif: 'ClickHouse conditional count — counts rows where the condition is true',
  sumif: 'ClickHouse conditional sum — sums values where the condition is true',
  avgif: 'ClickHouse conditional average',
  minif: 'ClickHouse conditional minimum',
  maxif: 'ClickHouse conditional maximum',
  anyif: 'ClickHouse conditional any — picks an arbitrary value where the condition is true',

  // Array functions
  grouparray: 'ClickHouse aggregate — collects values into an array',
  groupuniqarray: 'ClickHouse aggregate — collects unique values into an array',
  grouparrayinsertat: 'ClickHouse aggregate — inserts values into array at given position',
  arraymap: 'ClickHouse higher-order — applies a lambda to each array element',
  arrayfilter: 'ClickHouse higher-order — filters array elements by a lambda',
  arrayjoin: 'ClickHouse function — unnests an array into rows',

  // Quantile / statistics
  quantile: 'ClickHouse approximate quantile (using t-digest)',
  quantileexact: 'ClickHouse exact quantile',
  quantiles: 'ClickHouse multiple quantiles in one pass',
  quantiletdigest: 'ClickHouse quantile via t-digest algorithm',
  median: 'ClickHouse median (alias for quantile(0.5))',

  // Unique counting
  uniq: 'ClickHouse approximate distinct count (HyperLogLog)',
  uniqexact: 'ClickHouse exact distinct count',
  uniqcombined: 'ClickHouse approximate distinct count (combined algorithm)',
  uniqhll12: 'ClickHouse approximate distinct count (HLL with 12-bit precision)',

  // Date / time
  tostartofweek: 'ClickHouse date function — truncates to start of week',
  tostartofmonth: 'ClickHouse date function — truncates to start of month',
  tostartofday: 'ClickHouse date function — truncates to start of day',
  tostartofhour: 'ClickHouse date function — truncates to start of hour',
  tostartofminute: 'ClickHouse date function — truncates to start of minute',
  tostartoffiveminutes: 'ClickHouse date function — truncates to 5-minute interval',
  tostartoffifteenminutes: 'ClickHouse date function — truncates to 15-minute interval',
  todate: 'ClickHouse — converts value to Date type',
  todatetime: 'ClickHouse — converts value to DateTime type',
  toyear: 'ClickHouse — extracts year from date',
  tomonth: 'ClickHouse — extracts month from date',
  todayofmonth: 'ClickHouse — extracts day of month from date',
  tohour: 'ClickHouse — extracts hour from datetime',
  tominute: 'ClickHouse — extracts minute from datetime',
  tosecond: 'ClickHouse — extracts second from datetime',
  today: 'ClickHouse — returns current date',
  now: 'ClickHouse — returns current datetime',
  yesterday: 'ClickHouse — returns yesterday\'s date',
  datediff: 'ClickHouse — computes difference between two dates in given unit',
  dateadd: 'ClickHouse — adds interval to a date',
  datesub: 'ClickHouse — subtracts interval from a date',

  // Arg min/max
  argmax: 'ClickHouse aggregate — returns the arg value at which val is maximum',
  argmin: 'ClickHouse aggregate — returns the arg value at which val is minimum',

  // Type conversion
  toint8: 'ClickHouse — casts to Int8',
  toint16: 'ClickHouse — casts to Int16',
  toint32: 'ClickHouse — casts to Int32',
  toint64: 'ClickHouse — casts to Int64',
  touint8: 'ClickHouse — casts to UInt8',
  touint16: 'ClickHouse — casts to UInt16',
  touint32: 'ClickHouse — casts to UInt32',
  touint64: 'ClickHouse — casts to UInt64',
  tofloat32: 'ClickHouse — casts to Float32',
  tofloat64: 'ClickHouse — casts to Float64',
  tostring: 'ClickHouse — casts to String',

  // Misc
  if: 'ClickHouse — inline conditional (ternary)',
  multiif: 'ClickHouse — chained conditional',
  coalesce: 'Returns first non-NULL argument',
  topk: 'ClickHouse aggregate — approximate top-K frequent values',
  has: 'ClickHouse — checks if an array contains an element',
  indexof: 'ClickHouse — returns index of element in array',
  length: 'ClickHouse — returns length of string or array',
  empty: 'ClickHouse — returns 1 if string/array is empty',
  notempty: 'ClickHouse — returns 1 if string/array is not empty',
  dictget: 'ClickHouse — retrieves value from an external dictionary',
  tuple: 'ClickHouse — creates a Tuple value',
  untuple: 'ClickHouse — extracts columns from a Tuple',
  materialize: 'ClickHouse — turns a constant into a full column',
};

function isCHFunction(name: string): boolean {
  return CH_FUNCTIONS.hasOwnProperty(name.toLowerCase());
}

function getCHFunctionDescription(name: string): string | undefined {
  return CH_FUNCTIONS[name.toLowerCase()];
}

// ---------------------------------------------------------------------------
// Offset tracking for pre-processing
// ---------------------------------------------------------------------------

interface Replacement {
  /** start index in the ORIGINAL string */
  originalStart: number;
  /** end index (exclusive) in the ORIGINAL string */
  originalEnd: number;
  /** the replacement text inserted */
  replacement: string;
}

/**
 * Offset mapping using a piece-table approach.
 * For each position in the modified string, computes the corresponding
 * position in the original string.
 */
function buildOffsetMapper(
  original: string,
  _modified: string,
  replacements: Replacement[],
): (modifiedOffset: number) => number {
  if (replacements.length === 0) {
    return (offset: number) => Math.min(offset, original.length);
  }

  // Sort replacements by original position
  const sorted = [...replacements].sort((a, b) => a.originalStart - b.originalStart);

  // Build a piece table: segments of modified string → original string offsets
  // Each segment is either a "kept" segment (same offset mapping) or a "replaced" segment
  const segments: Array<{
    modStart: number;
    modEnd: number;
    origStart: number;
    origEnd: number;
    isReplacement: boolean;
  }> = [];

  let modPos = 0;
  let origPos = 0;

  for (const r of sorted) {
    // Kept segment before replacement
    if (r.originalStart > origPos) {
      const keptLen = r.originalStart - origPos;
      segments.push({
        modStart: modPos,
        modEnd: modPos + keptLen,
        origStart: origPos,
        origEnd: r.originalStart,
        isReplacement: false,
      });
      modPos += keptLen;
    }
    // Replaced segment
    const replacementLen = r.replacement.length;
    segments.push({
      modStart: modPos,
      modEnd: modPos + replacementLen,
      origStart: r.originalStart,
      origEnd: r.originalEnd,
      isReplacement: true,
    });
    modPos += replacementLen;
    origPos = r.originalEnd;
  }

  // Trailing kept segment
  if (origPos < original.length) {
    const keptLen = original.length - origPos;
    segments.push({
      modStart: modPos,
      modEnd: modPos + keptLen,
      origStart: origPos,
      origEnd: original.length,
      isReplacement: false,
    });
  }

  return (offset: number): number => {
    for (const seg of segments) {
      if (offset >= seg.modStart && offset < seg.modEnd) {
        if (seg.isReplacement) {
          // Map to the start of the original region for replaced segments
          return seg.origStart;
        }
        // Linear mapping for kept segments
        return seg.origStart + (offset - seg.modStart);
      }
    }
    // Past the end — map to original end
    return original.length;
  };
}

// ---------------------------------------------------------------------------
// Pre-processing: strip CH-specific syntax for MySQL parser compatibility
// ---------------------------------------------------------------------------

interface PreprocessResult {
  modified: string;
  replacements: Replacement[];
}

function preprocessClickHouseQuery(query: string): PreprocessResult {
  const replacements: Replacement[] = [];
  let result = query;

  // Helper: apply a regex replacement and track it.
  // We work on `result` iteratively; each replacement shifts positions,
  // but we record positions relative to the ORIGINAL string.
  // To simplify, we rebuild from the original each time — but that gets
  // complex. Instead, we track a running offset delta.
  let delta = 0; // how much result has shrunk/grown vs original so far

  function applyReplace(
    pattern: RegExp,
    replacer: (match: string, ...groups: string[]) => string,
  ): void {
    // We need a fresh regex each time (global flag matters)
    const regex = new RegExp(pattern.source, pattern.flags);
    const newResult = result.replace(regex, (match: string, ...args: any[]) => {
      // The offset in `result` (the current modified string)
      const modOffset: number = typeof args[args.length - 2] === 'number'
        ? args[args.length - 2]
        : (result as string).indexOf(match);
      // Map to original offset
      const origStart = modOffset + delta;
      const origEnd = origStart + match.length;

      // Get replacement string — call the user's replacer with the captured groups
      // args = [...captured_groups, offset, fullstring, namedGroups]
      const capturedGroups = args.slice(0, -2);
      const replacement = replacer(match, ...capturedGroups);

      replacements.push({
        originalStart: origStart,
        originalEnd: origEnd,
        replacement,
      });

      delta += match.length - replacement.length;
      return replacement;
    });
    result = newResult;
  }

  // 1) Strip FINAL keyword after table names
  //    e.g. "FROM events FINAL" → "FROM events"
  //    "FROM events FINAL WHERE" → "FROM events WHERE"
  applyReplace(
    /\bFINAL\b(?=\s*(?:WHERE|PREWHERE|GROUP|HAVING|ORDER|LIMIT|UNION|FORMAT|SETTINGS|JOIN|LEFT|RIGHT|INNER|CROSS|FULL|SEMI|ANTI|ANY|ALL|ASOF|GLOBAL|ON|$|\)|;))/gi,
    () => '',
  );

  // 2) Strip SAMPLE n clause
  //    e.g. "FROM events SAMPLE 0.1" → "FROM events"
  applyReplace(
    /\bSAMPLE\s+[\d.]+(?:\s+OFFSET\s+[\d.]+)?/gi,
    () => '',
  );

  // 3) Convert PREWHERE to WHERE (or merge with existing WHERE)
  //    If there's already a WHERE, convert PREWHERE to "1=1 AND" comment or merge.
  //    Simple approach: replace PREWHERE with WHERE, then the parser sees two WHERE-like clauses.
  //    Actually, if both exist: "PREWHERE x > 1 WHERE y > 2" is the CH order.
  //    We convert: PREWHERE ... WHERE ... → WHERE (<prewhere_cond>) AND ...
  //    If only PREWHERE (no WHERE): PREWHERE ... → WHERE ...
  const prewhereMatch = result.match(/\bPREWHERE\b/i);
  if (prewhereMatch) {
    // Check if there's a WHERE after the PREWHERE
    const prewhereIdx = result.search(/\bPREWHERE\b/i);
    const afterPrewhere = result.substring(prewhereIdx + 8); // skip "PREWHERE"
    const whereInAfter = afterPrewhere.search(/\bWHERE\b/i);

    if (whereInAfter >= 0) {
      // Extract PREWHERE condition (between PREWHERE and WHERE)
      const prewhereCondition = afterPrewhere.substring(0, whereInAfter).trim();
      // Replace "PREWHERE <cond> WHERE" with "WHERE (<cond>) AND"
      const origStart = prewhereIdx + delta;
      const fullMatch = result.substring(prewhereIdx, prewhereIdx + 8 + whereInAfter + 5);
      const replacement = `WHERE (${prewhereCondition}) AND`;

      replacements.push({
        originalStart: origStart,
        originalEnd: origStart + fullMatch.length,
        replacement,
      });
      delta += fullMatch.length - replacement.length;
      result = result.substring(0, prewhereIdx) + replacement + result.substring(prewhereIdx + fullMatch.length);
    } else {
      // No WHERE after PREWHERE — just replace PREWHERE with WHERE
      applyReplace(/\bPREWHERE\b/gi, () => 'WHERE');
    }
  }

  // 4) Strip FORMAT xxx at end
  applyReplace(
    /\bFORMAT\s+\w+\s*$/gi,
    () => '',
  );

  // 5) Strip SETTINGS key=value, ... at end
  applyReplace(
    /\bSETTINGS\s+[\w.]+=[\w.'",]+(?:\s*,\s*[\w.]+=[\w.'",]+)*\s*$/gi,
    () => '',
  );

  // 6) Replace today() with CURRENT_DATE
  applyReplace(
    /\btoday\s*\(\s*\)/gi,
    () => 'CURRENT_DATE',
  );

  // 7) Handle quantile(0.95)(response_time) → __ch_quantile_095(response_time)
  //    This double-parentheses function call form is not valid MySQL.
  //    We transform it into a single function call with the quantile param embedded in the name.
  applyReplace(
    /\b(quantile(?:Exact|s|TDigest)?)\s*\(([^)]*)\)\s*\(([^)]*)\)/gi,
    (_match: string, fname: string, param: string, arg: string) => {
      // Encode the param into the function name to survive MySQL parsing
      const safeParam = param.replace(/[^a-zA-Z0-9_]/g, '_');
      return `${fname}_${safeParam}(${arg})`;
    },
  );

  // 8) Clean up any double spaces or spaces before semicolons introduced by stripping
  result = result.replace(/  +/g, ' ');
  result = result.replace(/\s+;/g, ';');
  result = result.replace(/\s+\)/g, ')');

  return { modified: result.trim(), replacements };
}

// ---------------------------------------------------------------------------
// Regex-based fallback parser
// ---------------------------------------------------------------------------

function regexFallbackParse(query: string): UnifiedAstNode {
  resetIds();
  const children: UnifiedAstNode[] = [];
  const trimmed = query.trim().replace(/;\s*$/, '');

  // Helper to find clause boundaries
  // We match top-level clauses, respecting parenthesized subexpressions
  function findClausePositions(sql: string): Array<{ keyword: string; start: number; end: number; body: string }> {
    const clauses: Array<{ keyword: string; start: number; end: number; body: string }> = [];
    // Keywords to split on (must be at top level, not inside parens)
    const clauseKeywords = [
      'WITH', 'SELECT', 'FROM', 'PREWHERE', 'WHERE', 'GROUP\\s+BY',
      'HAVING', 'ORDER\\s+BY', 'LIMIT', 'FORMAT', 'SETTINGS',
      'INNER\\s+JOIN', 'LEFT\\s+JOIN', 'RIGHT\\s+JOIN', 'CROSS\\s+JOIN',
      'FULL\\s+JOIN', 'JOIN',
    ];
    const kwPattern = new RegExp(
      `\\b(${clauseKeywords.join('|')})\\b`,
      'gi',
    );

    // Find all keyword positions, filtering out those inside parentheses
    const matches: Array<{ keyword: string; index: number }> = [];
    let m: RegExpExecArray | null;
    while ((m = kwPattern.exec(sql)) !== null) {
      // Check paren depth at this position
      let depth = 0;
      for (let i = 0; i < m.index; i++) {
        if (sql[i] === '(') depth++;
        else if (sql[i] === ')') depth--;
      }
      if (depth === 0 && m[1] != null) {
        matches.push({ keyword: m[1].replace(/\s+/g, ' ').toUpperCase(), index: m.index });
      }
    }

    // Build clause bodies from the gaps between keywords
    for (let i = 0; i < matches.length; i++) {
      const entry = matches[i]!;
      const start = entry.index;
      const kwLen = entry.keyword.length;
      const bodyStart = start + kwLen;
      const nextEntry = matches[i + 1];
      const bodyEnd = nextEntry != null ? nextEntry.index : sql.length;
      const body = sql.substring(bodyStart, bodyEnd).trim();
      clauses.push({
        keyword: entry.keyword,
        start,
        end: bodyEnd,
        body,
      });
    }

    return clauses;
  }

  // Handle CTEs: WITH name AS (...)
  const cteRegex = /\bWITH\b\s+([\s\S]*?)(?=\bSELECT\b(?![^(]*\)))/i;
  const cteMatch = trimmed.match(cteRegex);
  let mainQuery = trimmed;

  if (cteMatch && cteMatch[1] != null) {
    const cteBlock: string = cteMatch[1];
    mainQuery = trimmed.substring((cteMatch.index ?? 0) + cteMatch[0].length);

    // Parse individual CTEs: name AS (...)
    const cteItemRegex = /(\w+)\s+AS\s*\(/gi;
    let cteItem: RegExpExecArray | null;
    const cteNames: Array<{ name: string; index: number }> = [];
    while ((cteItem = cteItemRegex.exec(cteBlock)) !== null) {
      if (cteItem[1] != null) {
        cteNames.push({ name: cteItem[1], index: cteItem.index });
      }
    }

    for (const cte of cteNames) {
      // Find matching closing paren
      const parenStart = cteBlock.indexOf('(', cte.index + cte.name.length);
      if (parenStart === -1) continue;
      let depth = 0;
      let parenEnd = parenStart;
      for (let i = parenStart; i < cteBlock.length; i++) {
        if (cteBlock[i] === '(') depth++;
        else if (cteBlock[i] === ')') {
          depth--;
          if (depth === 0) { parenEnd = i; break; }
        }
      }
      const cteBody = cteBlock.substring(parenStart + 1, parenEnd).trim();
      const cteBodyNode = regexFallbackParse(cteBody);
      children.push(
        makeNode(AstNodeType.CTE, `WITH ${cte.name}`, {
          children: [cteBodyNode],
          metadata: { cteName: cte.name },
        }),
      );
    }
  }

  const clauses = findClausePositions(mainQuery);

  for (const clause of clauses) {
    const kw = clause.keyword;
    const body = clause.body;

    if (kw === 'SELECT') {
      const cols = splitTopLevel(body, ',');
      const colNodes = cols.map((c) => {
        const trimC = c.trim();
        const funcMatch = trimC.match(/^(\w+)\s*\(/i);
        const isFunc = funcMatch != null;
        const funcName = funcMatch ? funcMatch[1] : undefined;
        const type = isFunc ? AstNodeType.FUNCTION : AstNodeType.COLUMN;
        const meta: Record<string, unknown> = {};
        if (isFunc && funcName && isCHFunction(funcName)) {
          meta.clickhouseFunction = true;
          meta.functionName = funcName;
        }
        return makeNode(type, trimC, { metadata: Object.keys(meta).length > 0 ? meta : undefined });
      });
      children.push(
        makeNode(AstNodeType.SELECT, body.match(/^\s*DISTINCT\b/i) ? 'SELECT DISTINCT' : 'SELECT', {
          children: colNodes,
          sourceRange: { from: clause.start, to: clause.start + kw.length + body.length },
        }),
      );
    } else if (kw === 'FROM') {
      // Body might contain table name(s)
      const tableParts = body.replace(/\bFINAL\b/gi, '').trim();
      const tables = splitTopLevel(tableParts, ',').map((t) =>
        makeNode(AstNodeType.TABLE, t.trim()),
      );
      children.push(makeNode(AstNodeType.FROM, 'FROM', { children: tables }));
    } else if (kw.includes('JOIN')) {
      const joinNode = makeNode(AstNodeType.JOIN, `${kw} ${body}`, {
        metadata: { joinType: kw },
      });
      children.push(joinNode);
    } else if (kw === 'WHERE' || kw === 'PREWHERE') {
      const condNodes = splitTopLevelByAnd(body).map((c) =>
        makeNode(AstNodeType.CONDITION, c.trim()),
      );
      children.push(makeNode(AstNodeType.WHERE, kw === 'PREWHERE' ? 'PREWHERE' : 'WHERE', { children: condNodes }));
    } else if (kw === 'GROUP BY') {
      const cols = splitTopLevel(body, ',').map((c) =>
        makeNode(AstNodeType.COLUMN, c.trim()),
      );
      children.push(makeNode(AstNodeType.GROUP_BY, 'GROUP BY', { children: cols }));
    } else if (kw === 'HAVING') {
      const condNodes = splitTopLevelByAnd(body).map((c) =>
        makeNode(AstNodeType.CONDITION, c.trim()),
      );
      children.push(makeNode(AstNodeType.HAVING, 'HAVING', { children: condNodes }));
    } else if (kw === 'ORDER BY') {
      const cols = splitTopLevel(body, ',').map((c) =>
        makeNode(AstNodeType.EXPRESSION, c.trim()),
      );
      children.push(makeNode(AstNodeType.ORDER_BY, 'ORDER BY', { children: cols }));
    } else if (kw === 'LIMIT') {
      children.push(makeNode(AstNodeType.LIMIT, `LIMIT ${body}`));
    }
    // FORMAT and SETTINGS are deliberately not included in the AST
  }

  return makeNode(AstNodeType.ROOT, 'Query', { children });
}

/**
 * Split a string by a delimiter, but only at the top level (not inside parentheses).
 */
function splitTopLevel(str: string, delimiter: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;

    if (depth === 0 && str.substring(i, i + delimiter.length) === delimiter) {
      parts.push(current);
      current = '';
      i += delimiter.length - 1;
    } else {
      current += ch;
    }
  }
  if (current.trim()) parts.push(current);
  return parts;
}

/**
 * Split by AND/OR at top level (not inside parentheses).
 */
function splitTopLevelByAnd(str: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  const upper = str.toUpperCase();

  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (ch === '(') depth++;
    else if (ch === ')') depth--;

    if (depth === 0) {
      // Check for AND / OR at word boundary
      if (upper.substring(i, i + 5) === ' AND ' || upper.substring(i, i + 4) === ' OR ') {
        parts.push(current);
        const skip = upper[i + 1] === 'A' ? 5 : 4;
        current = '';
        i += skip - 1;
        continue;
      }
    }
    current += ch;
  }
  if (current.trim()) parts.push(current);
  return parts;
}

// ---------------------------------------------------------------------------
// Post-processing: annotate CH-specific nodes
// ---------------------------------------------------------------------------

function annotateClickHouseNodes(node: UnifiedAstNode): void {
  // Check if this node represents a CH-specific function
  if (node.type === AstNodeType.FUNCTION || node.type === AstNodeType.COLUMN) {
    const funcNameFromMeta = node.metadata?.functionName as string | undefined;
    const funcNameFromLabel = extractFunctionName(node.label);
    const funcName = funcNameFromMeta ?? funcNameFromLabel;

    if (funcName) {
      // Handle the quantile rewrite: quantile_0_95 → quantile(0.95)
      const quantileRewriteMatch = funcName.match(/^(quantile\w*)_(\d+_\d+)$/i);
      if (quantileRewriteMatch && quantileRewriteMatch[1] != null && quantileRewriteMatch[2] != null) {
        const origFunc: string = quantileRewriteMatch[1];
        const paramStr: string = quantileRewriteMatch[2].replace('_', '.');
        const desc = getCHFunctionDescription(origFunc);
        node.label = node.label.replace(
          new RegExp(`${funcName}\\(`, 'i'),
          `${origFunc}(${paramStr})(`,
        );
        // Fix the closing: the label now has an extra paren that needs restructuring
        // Actually, let's just do a clean replacement of the label
        const argsMatch = node.label.match(/\(([^)]*)\)\s*$/);
        if (argsMatch) {
          const args = argsMatch[1];
          const aliasMatch = node.label.match(/\bAS\b\s+\w+$/i);
          const alias = aliasMatch ? ` ${aliasMatch[0]}` : '';
          node.label = `${origFunc}(${paramStr})(${args})${alias}`;
        }
        node.metadata = {
          ...node.metadata,
          clickhouseFunction: true,
          functionName: origFunc,
          quantileParam: paramStr,
        };
        if (desc) node.description = desc;
        node.type = AstNodeType.FUNCTION;
      } else if (isCHFunction(funcName)) {
        node.metadata = {
          ...node.metadata,
          clickhouseFunction: true,
          functionName: funcName,
        };
        const desc = getCHFunctionDescription(funcName);
        if (desc) {
          node.description = desc;
        }
        node.type = AstNodeType.FUNCTION;
      }
    }
  }

  // Check labels for CURRENT_DATE that was rewritten from today()
  if (node.label.includes('CURRENT_DATE')) {
    // The MySQL parser renders CURRENT_DATE as CURRENT_DATE() — restore to today()
    // Must replace CURRENT_DATE() first (with parens) to avoid "today()()"
    node.label = node.label.replace(/CURRENT_DATE\(\)/g, 'today()');
    // Catch any remaining bare CURRENT_DATE (without parens)
    node.label = node.label.replace(/CURRENT_DATE/g, 'today()');
    if (!node.metadata) node.metadata = {};
    node.metadata.rewrittenFromToday = true;
  }

  // Recurse into children
  for (const child of node.children) {
    annotateClickHouseNodes(child);
  }
}

function extractFunctionName(label: string): string | null {
  // Match function call pattern: funcName( or funcName (
  const m = label.match(/^(\w+)\s*\(/);
  if (m?.[1] != null) return m[1];
  // Could also be in form "funcName(...) AS alias"
  const m2 = label.match(/(\w+)\s*\(/);
  if (m2?.[1] != null) return m2[1];
  return null;
}

// ---------------------------------------------------------------------------
// Source range adjustment
// ---------------------------------------------------------------------------

function adjustSourceRanges(
  node: UnifiedAstNode,
  mapper: (offset: number) => number,
  sourceMap: Map<string, SourceRange>,
): void {
  if (node.sourceRange) {
    const adjustedFrom = mapper(node.sourceRange.from);
    const adjustedTo = mapper(node.sourceRange.to);
    node.sourceRange = { from: adjustedFrom, to: adjustedTo };
    sourceMap.set(node.id, node.sourceRange);
  }
  for (const child of node.children) {
    adjustSourceRanges(child, mapper, sourceMap);
  }
}

// ---------------------------------------------------------------------------
// ClickHouseParser
// ---------------------------------------------------------------------------

export class ClickHouseParser implements Parser {
  readonly dialect = 'clickhouse' as const;
  private mysqlParser = new MySQLParser();

  parse(query: string): ParseResult {
    resetIds();
    const errors: ParseError[] = [];

    // Step 1: Pre-process the query to remove CH-specific syntax
    const { modified, replacements } = preprocessClickHouseQuery(query);

    // Build offset mapper
    const mapper = buildOffsetMapper(query, modified, replacements);

    // Step 2: Try parsing with MySQL parser
    let result: ParseResult;
    try {
      result = this.mysqlParser.parse(modified);
    } catch (_e) {
      // MySQL parser threw — go straight to fallback
      result = {
        ast: makeNode(AstNodeType.ROOT, 'Query (parse error)'),
        sourceMap: new Map(),
        errors: [{ message: 'MySQL parser failed on preprocessed ClickHouse query' }],
        dialect: 'mysql',
      };
    }

    // Step 3: If MySQL parser returned errors but still produced a tree, use it.
    // If the tree is just a bare error root, fall back to regex parser.
    const mysqlFailed =
      result.errors.length > 0 && result.ast.children.length === 0;

    let ast: UnifiedAstNode;
    let sourceMap: Map<string, SourceRange>;

    if (mysqlFailed) {
      // Fallback to regex-based parser on the ORIGINAL query
      errors.push(
        ...result.errors.map((e) => ({
          ...e,
          message: `[MySQL fallback] ${e.message}`,
        })),
      );
      ast = regexFallbackParse(query);
      sourceMap = new Map();
      collectSourceRanges(ast, sourceMap);
    } else {
      // Use the MySQL parser result, adjusting source ranges back to original
      ast = result.ast;
      sourceMap = new Map();

      // Adjust source ranges from modified-query offsets back to original-query offsets
      if (replacements.length > 0) {
        adjustSourceRanges(ast, mapper, sourceMap);
      } else {
        collectSourceRanges(ast, sourceMap);
      }

      // Carry forward any non-fatal parse errors
      errors.push(...result.errors);
    }

    // Step 4: Walk the tree and annotate ClickHouse-specific functions
    annotateClickHouseNodes(ast);

    // Step 5: Set dialect on result
    return {
      ast,
      sourceMap,
      errors,
      dialect: 'clickhouse',
      rawAst: result.rawAst,
    };
  }
}

export default ClickHouseParser;
