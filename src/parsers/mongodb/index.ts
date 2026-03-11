import * as jsonc from 'jsonc-parser';
import type {
  Parser,
  ParseResult,
  ParseError,
  UnifiedAstNode,
  SourceRange,
  Dialect,
} from '../types';
import { AstNodeType } from '../types';

const STAGE_TYPE_MAP: Record<string, AstNodeType> = {
  $match: AstNodeType.STAGE_MATCH,
  $group: AstNodeType.STAGE_GROUP,
  $lookup: AstNodeType.STAGE_LOOKUP,
  $unwind: AstNodeType.STAGE_UNWIND,
  $project: AstNodeType.STAGE_PROJECT,
  $sort: AstNodeType.STAGE_SORT,
  $limit: AstNodeType.STAGE_LIMIT,
  $addFields: AstNodeType.STAGE_ADD_FIELDS,
  $facet: AstNodeType.STAGE_FACET,
  $count: AstNodeType.STAGE_COUNT,
  $bucket: AstNodeType.STAGE_BUCKET,
  $bucketAuto: AstNodeType.STAGE_BUCKET,
  $replaceRoot: AstNodeType.STAGE_REPLACE_ROOT,
  $replaceWith: AstNodeType.STAGE_REPLACE_ROOT,
  $out: AstNodeType.STAGE_OUT,
  $merge: AstNodeType.STAGE_MERGE,
};

const ACCUMULATOR_OPS = new Set([
  '$sum', '$avg', '$min', '$max', '$first', '$last',
  '$push', '$addToSet', '$stdDevPop', '$stdDevSamp',
  '$mergeObjects', '$accumulator', '$count',
]);

let idCounter = 0;

function resetIdCounter(): void {
  idCounter = 0;
}

function nextId(prefix: string): string {
  return `${prefix}_${idCounter++}`;
}

function rangeFromNode(node: jsonc.Node): SourceRange {
  return { from: node.offset, to: node.offset + node.length };
}

/**
 * Find a property child node in a jsonc object node by key name.
 */
function findProperty(objectNode: jsonc.Node, key: string): jsonc.Node | undefined {
  if (objectNode.type !== 'object' || !objectNode.children) return undefined;
  for (const prop of objectNode.children) {
    if (prop.type === 'property' && prop.children && prop.children[0]?.value === key) {
      return prop;
    }
  }
  return undefined;
}

/**
 * Get the value node of a property node.
 */
function propertyValue(propNode: jsonc.Node): jsonc.Node | undefined {
  if (propNode.type === 'property' && propNode.children && propNode.children.length >= 2) {
    return propNode.children[1];
  }
  return undefined;
}

/**
 * Summarize a value for display purposes, truncating if needed.
 */
function summarizeValue(value: unknown, maxLen = 60): string {
  if (value === null || value === undefined) return String(value);
  if (typeof value === 'string') return `"${value}"`;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  const json = JSON.stringify(value);
  if (json.length <= maxLen) return json;
  return json.slice(0, maxLen - 3) + '...';
}

/**
 * Describe a $match condition for human-readable output.
 */
function describeMatchCondition(key: string, value: unknown): string {
  if (value === null || value === undefined) return `${key} = ${value}`;
  if (typeof value !== 'object') return `${key} = ${summarizeValue(value)}`;

  const obj = value as Record<string, unknown>;
  const ops = Object.keys(obj);
  if (ops.length === 0) return `${key} = {}`;

  const parts: string[] = [];
  for (const op of ops) {
    switch (op) {
      case '$eq': parts.push(`${key} = ${summarizeValue(obj[op])}`); break;
      case '$ne': parts.push(`${key} != ${summarizeValue(obj[op])}`); break;
      case '$gt': parts.push(`${key} > ${summarizeValue(obj[op])}`); break;
      case '$gte': parts.push(`${key} >= ${summarizeValue(obj[op])}`); break;
      case '$lt': parts.push(`${key} < ${summarizeValue(obj[op])}`); break;
      case '$lte': parts.push(`${key} <= ${summarizeValue(obj[op])}`); break;
      case '$in': parts.push(`${key} in ${summarizeValue(obj[op])}`); break;
      case '$nin': parts.push(`${key} not in ${summarizeValue(obj[op])}`); break;
      case '$regex': parts.push(`${key} matches /${obj[op]}/`); break;
      case '$exists': parts.push(`${key} ${obj[op] ? 'exists' : 'not exists'}`); break;
      case '$expr': parts.push(`expr: ${summarizeValue(obj[op])}`); break;
      case '$date': parts.push(`${summarizeValue(obj[op])}`); break;
      default: parts.push(`${key} ${op} ${summarizeValue(obj[op])}`); break;
    }
  }
  return parts.join(', ');
}

/**
 * Build the description for a $match stage.
 */
function buildMatchDescription(matchValue: unknown): string {
  if (!matchValue || typeof matchValue !== 'object') return '';
  const obj = matchValue as Record<string, unknown>;
  const conditions = Object.keys(obj).map(k => describeMatchCondition(k, obj[k]));
  if (conditions.length === 0) return 'Empty filter';
  return `Filter: ${conditions.join(', ')}`;
}

/**
 * Detect if a value is an accumulator expression like { $avg: "$score" }.
 * Returns the operator name if so, otherwise undefined.
 */
function detectAccumulator(value: unknown): string | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const keys = Object.keys(value as Record<string, unknown>);
  if (keys.length === 1 && keys[0] && ACCUMULATOR_OPS.has(keys[0])) return keys[0];
  return undefined;
}

/**
 * Summarize an accumulator expression for label purposes.
 */
function summarizeAccumulator(fieldName: string, accOp: string, accValue: unknown): string {
  const argStr = typeof accValue === 'string' ? accValue : summarizeValue(accValue, 40);
  return `${fieldName}: { ${accOp}: ${argStr} }`;
}

export class MongoDBParser implements Parser {
  readonly dialect: Dialect = 'mongodb';

  parse(query: string): ParseResult {
    resetIdCounter();
    const sourceMap = new Map<string, SourceRange>();
    const errors: ParseError[] = [];

    // Parse with jsonc-parser for error collection
    const jsoncErrors: jsonc.ParseError[] = [];
    const parsed = jsonc.parse(query, jsoncErrors, { allowTrailingComma: true });

    // Parse the tree for source ranges
    const tree = jsonc.parseTree(query, undefined, { allowTrailingComma: true });

    // Convert jsonc errors to our ParseError format
    for (const err of jsoncErrors) {
      errors.push({
        message: jsonc.printParseErrorCode(err.error),
        offset: err.offset,
      });
    }

    // If we can't parse anything useful, return a root with errors
    if (!tree || !Array.isArray(parsed)) {
      const rootId = nextId('root');
      const root: UnifiedAstNode = {
        id: rootId,
        type: AstNodeType.ROOT,
        label: 'Pipeline',
        children: [],
      };
      if (tree) {
        const range = rangeFromNode(tree);
        root.sourceRange = range;
        sourceMap.set(rootId, range);
      }
      if (errors.length === 0) {
        errors.push({ message: 'Expected a JSON array representing a MongoDB aggregation pipeline' });
      }
      return { ast: root, sourceMap, errors, dialect: 'mongodb', rawAst: parsed };
    }

    // Build the AST
    const rootId = nextId('root');
    const rootRange = rangeFromNode(tree);
    const root: UnifiedAstNode = {
      id: rootId,
      type: AstNodeType.ROOT,
      label: 'Pipeline',
      sourceRange: rootRange,
      children: [],
    };
    sourceMap.set(rootId, rootRange);

    // tree is an array node; iterate over its children (the stage objects)
    const stageNodes = tree.children || [];
    for (let i = 0; i < stageNodes.length; i++) {
      const stageTreeNode = stageNodes[i]!;
      const stageValue = parsed[i];
      const stageAst = this.processStage(stageTreeNode, stageValue, i, query, sourceMap, errors);
      root.children.push(stageAst);
    }

    return { ast: root, sourceMap, errors, dialect: 'mongodb', rawAst: parsed };
  }

  private processStage(
    stageTreeNode: jsonc.Node,
    stageValue: unknown,
    _stageIndex: number,
    query: string,
    sourceMap: Map<string, SourceRange>,
    errors: ParseError[],
  ): UnifiedAstNode {
    const stageRange = rangeFromNode(stageTreeNode);

    // A stage should be an object like { "$match": { ... } }
    if (!stageValue || typeof stageValue !== 'object' || Array.isArray(stageValue)) {
      const id = nextId('unknown');
      const node: UnifiedAstNode = {
        id,
        type: AstNodeType.UNKNOWN,
        label: 'Unknown Stage',
        sourceRange: stageRange,
        children: [],
      };
      sourceMap.set(id, stageRange);
      errors.push({ message: `Stage is not an object`, offset: stageTreeNode.offset });
      return node;
    }

    const stageObj = stageValue as Record<string, unknown>;
    const stageKeys = Object.keys(stageObj);

    if (stageKeys.length === 0) {
      const id = nextId('unknown');
      const node: UnifiedAstNode = {
        id,
        type: AstNodeType.UNKNOWN,
        label: 'Empty Stage',
        sourceRange: stageRange,
        children: [],
      };
      sourceMap.set(id, stageRange);
      return node;
    }

    // The first key is the stage operator
    const stageName = stageKeys[0]!;
    const stageType = STAGE_TYPE_MAP[stageName] || AstNodeType.UNKNOWN;
    const stageBody = stageObj[stageName];

    const idPrefix = stageType !== AstNodeType.UNKNOWN
      ? stageType.toLowerCase()
      : `unknown_${stageName.replace(/^\$/, '')}`;
    const id = nextId(idPrefix);

    const node: UnifiedAstNode = {
      id,
      type: stageType,
      label: stageName,
      sourceRange: stageRange,
      children: [],
      metadata: {},
    };
    sourceMap.set(id, stageRange);

    // Find the property node in the tree for accurate source ranges of the body
    const stagePropNode = findProperty(stageTreeNode, stageName);
    const bodyTreeNode = stagePropNode ? propertyValue(stagePropNode) : undefined;

    try {
      switch (stageName) {
        case '$match':
          node.description = buildMatchDescription(stageBody);
          this.processMatchChildren(node, bodyTreeNode, stageBody, sourceMap);
          break;
        case '$group':
          this.processGroupChildren(node, bodyTreeNode, stageBody, sourceMap);
          break;
        case '$lookup':
          this.processLookupChildren(node, bodyTreeNode, stageBody, query, sourceMap, errors);
          break;
        case '$unwind':
          this.processUnwindDescription(node, stageBody);
          break;
        case '$addFields':
        case '$set':
          this.processAddFieldsChildren(node, bodyTreeNode, stageBody, sourceMap);
          break;
        case '$facet':
          this.processFacetChildren(node, bodyTreeNode, stageBody, query, sourceMap, errors);
          break;
        case '$sort':
          this.processSortChildren(node, bodyTreeNode, stageBody, sourceMap);
          break;
        case '$project':
          this.processProjectChildren(node, bodyTreeNode, stageBody, sourceMap);
          break;
        case '$limit':
        case '$skip':
          node.description = `${stageName}: ${summarizeValue(stageBody)}`;
          break;
        case '$count':
          node.description = `Count as: ${summarizeValue(stageBody)}`;
          break;
        case '$bucket':
        case '$bucketAuto':
          this.processBucketDescription(node, stageBody);
          break;
        case '$replaceRoot':
        case '$replaceWith':
          node.description = `Replace root: ${summarizeValue(stageBody, 80)}`;
          break;
        case '$out':
          node.description = typeof stageBody === 'string'
            ? `Output to: ${stageBody}`
            : `Output to: ${summarizeValue(stageBody, 80)}`;
          break;
        case '$merge':
          this.processMergeDescription(node, stageBody);
          break;
        default:
          node.description = summarizeValue(stageBody, 80);
          break;
      }
    } catch (e) {
      errors.push({
        message: `Error processing ${stageName} stage: ${e instanceof Error ? e.message : String(e)}`,
        offset: stageTreeNode.offset,
      });
    }

    return node;
  }

  private processMatchChildren(
    parent: UnifiedAstNode,
    bodyTreeNode: jsonc.Node | undefined,
    body: unknown,
    sourceMap: Map<string, SourceRange>,
  ): void {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;

    for (const key of Object.keys(obj)) {
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, key) : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: key,
        description: describeMatchCondition(key, obj[key]),
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
    }
  }

  private processGroupChildren(
    parent: UnifiedAstNode,
    bodyTreeNode: jsonc.Node | undefined,
    body: unknown,
    sourceMap: Map<string, SourceRange>,
  ): void {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;

    // Description parts
    const descParts: string[] = [];

    // _id first
    if ('_id' in obj) {
      const idVal = obj['_id'];
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, '_id') : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const groupByLabel = idVal === null ? 'null (whole collection)'
        : typeof idVal === 'string' ? idVal
        : summarizeValue(idVal, 60);

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: '_id',
        description: `Group by: ${groupByLabel}`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
      descParts.push(`Group by ${groupByLabel}`);
    }

    // Other fields are accumulators
    for (const key of Object.keys(obj)) {
      if (key === '_id') continue;
      const val = obj[key];
      const accOp = detectAccumulator(val);
      const id = nextId('accumulator');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, key) : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      let label: string;
      if (accOp) {
        const accVal = (val as Record<string, unknown>)[accOp];
        label = summarizeAccumulator(key, accOp, accVal);
        descParts.push(`${key} (${accOp})`);
      } else {
        label = `${key}: ${summarizeValue(val, 50)}`;
        descParts.push(key);
      }

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.ACCUMULATOR,
        label,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
    }

    if (descParts.length > 0) {
      parent.description = descParts.join(', ');
    }
  }

  private processLookupChildren(
    parent: UnifiedAstNode,
    bodyTreeNode: jsonc.Node | undefined,
    body: unknown,
    query: string,
    sourceMap: Map<string, SourceRange>,
    errors: ParseError[],
  ): void {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;

    const descParts: string[] = [];

    // "from" collection
    if (obj['from']) {
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, 'from') : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: `from: ${obj['from']}`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
      descParts.push(`from ${obj['from']}`);
    }

    // Simple form: localField / foreignField
    if (obj['localField'] || obj['foreignField']) {
      const id = nextId('field');
      const localPropNode = bodyTreeNode ? findProperty(bodyTreeNode, 'localField') : undefined;
      const foreignPropNode = bodyTreeNode ? findProperty(bodyTreeNode, 'foreignField') : undefined;
      // Use the range spanning both properties if available, otherwise just localField
      const range = localPropNode && foreignPropNode
        ? { from: localPropNode.offset, to: foreignPropNode.offset + foreignPropNode.length }
        : localPropNode ? rangeFromNode(localPropNode) : foreignPropNode ? rangeFromNode(foreignPropNode) : undefined;

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: `on: ${obj['localField'] || '?'} = ${obj['foreignField'] || '?'}`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
      descParts.push(`on ${obj['localField']} = ${obj['foreignField']}`);
    }

    // Expressive form: let
    if (obj['let']) {
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, 'let') : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const letObj = obj['let'] as Record<string, unknown>;
      const letDesc = Object.entries(letObj).map(([k, v]) => `${k}: ${summarizeValue(v, 30)}`).join(', ');

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: `let: { ${letDesc} }`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
    }

    // Expressive form: pipeline (sub-pipeline)
    if (Array.isArray(obj['pipeline'])) {
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, 'pipeline') : undefined;
      const pipelineTreeNode = propNode ? propertyValue(propNode) : undefined;

      const subPipelineNode = this.buildSubPipeline(
        obj['pipeline'] as unknown[],
        pipelineTreeNode,
        query,
        sourceMap,
        errors,
      );
      parent.children.push(subPipelineNode);
    }

    // "as" field
    if (obj['as']) {
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, 'as') : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: `as: ${obj['as']}`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
      descParts.push(`as ${obj['as']}`);
    }

    if (descParts.length > 0) {
      parent.description = `Lookup: ${descParts.join(', ')}`;
    }
  }

  private processUnwindDescription(parent: UnifiedAstNode, body: unknown): void {
    if (typeof body === 'string') {
      parent.description = `Unwind: ${body}`;
    } else if (body && typeof body === 'object') {
      const obj = body as Record<string, unknown>;
      parent.description = `Unwind: ${obj['path'] || summarizeValue(body, 60)}`;
    }
  }

  private processAddFieldsChildren(
    parent: UnifiedAstNode,
    bodyTreeNode: jsonc.Node | undefined,
    body: unknown,
    sourceMap: Map<string, SourceRange>,
  ): void {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;

    const fieldNames: string[] = [];
    for (const key of Object.keys(obj)) {
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, key) : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: key,
        description: `${key}: ${summarizeValue(obj[key], 60)}`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
      fieldNames.push(key);
    }

    parent.description = `Add fields: ${fieldNames.join(', ')}`;
  }

  private processFacetChildren(
    parent: UnifiedAstNode,
    bodyTreeNode: jsonc.Node | undefined,
    body: unknown,
    query: string,
    sourceMap: Map<string, SourceRange>,
    errors: ParseError[],
  ): void {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;

    const facetNames: string[] = [];
    for (const facetName of Object.keys(obj)) {
      const facetPipeline = obj[facetName];
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, facetName) : undefined;
      const pipelineTreeNode = propNode ? propertyValue(propNode) : undefined;

      if (Array.isArray(facetPipeline)) {
        const subPipelineNode = this.buildSubPipeline(
          facetPipeline,
          pipelineTreeNode,
          query,
          sourceMap,
          errors,
          facetName,
        );
        parent.children.push(subPipelineNode);
      } else {
        // Non-array facet value, create a field node
        const id = nextId('field');
        const range = propNode ? rangeFromNode(propNode) : undefined;
        const child: UnifiedAstNode = {
          id,
          type: AstNodeType.FIELD,
          label: facetName,
          description: summarizeValue(facetPipeline, 60),
          sourceRange: range,
          children: [],
        };
        if (range) sourceMap.set(id, range);
        parent.children.push(child);
      }
      facetNames.push(facetName);
    }

    parent.description = `Facets: ${facetNames.join(', ')}`;
  }

  private processSortChildren(
    parent: UnifiedAstNode,
    bodyTreeNode: jsonc.Node | undefined,
    body: unknown,
    sourceMap: Map<string, SourceRange>,
  ): void {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;

    const sortParts: string[] = [];
    for (const key of Object.keys(obj)) {
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, key) : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const direction = obj[key] === 1 ? 'ASC' : obj[key] === -1 ? 'DESC' : String(obj[key]);
      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: `${key}: ${direction}`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
      sortParts.push(`${key} ${direction}`);
    }

    parent.description = `Sort: ${sortParts.join(', ')}`;
  }

  private processProjectChildren(
    parent: UnifiedAstNode,
    bodyTreeNode: jsonc.Node | undefined,
    body: unknown,
    sourceMap: Map<string, SourceRange>,
  ): void {
    if (!body || typeof body !== 'object' || Array.isArray(body)) return;
    const obj = body as Record<string, unknown>;

    const included: string[] = [];
    const excluded: string[] = [];

    for (const key of Object.keys(obj)) {
      const id = nextId('field');
      const propNode = bodyTreeNode ? findProperty(bodyTreeNode, key) : undefined;
      const range = propNode ? rangeFromNode(propNode) : undefined;

      const val = obj[key];
      let desc: string;
      if (val === 1 || val === true) {
        desc = 'include';
        included.push(key);
      } else if (val === 0 || val === false) {
        desc = 'exclude';
        excluded.push(key);
      } else {
        desc = summarizeValue(val, 50);
        included.push(key);
      }

      const child: UnifiedAstNode = {
        id,
        type: AstNodeType.FIELD,
        label: key,
        description: `${key}: ${desc}`,
        sourceRange: range,
        children: [],
      };
      if (range) sourceMap.set(id, range);
      parent.children.push(child);
    }

    const parts: string[] = [];
    if (included.length > 0) parts.push(`include: ${included.join(', ')}`);
    if (excluded.length > 0) parts.push(`exclude: ${excluded.join(', ')}`);
    parent.description = `Project: ${parts.join('; ')}`;
  }

  private processBucketDescription(parent: UnifiedAstNode, body: unknown): void {
    if (!body || typeof body !== 'object') return;
    const obj = body as Record<string, unknown>;
    const parts: string[] = [];
    if (obj['groupBy']) parts.push(`by ${obj['groupBy']}`);
    if (obj['boundaries']) parts.push(`boundaries: ${summarizeValue(obj['boundaries'], 40)}`);
    if (obj['granularity']) parts.push(`granularity: ${obj['granularity']}`);
    parent.description = parts.length > 0 ? `Bucket: ${parts.join(', ')}` : 'Bucket';
  }

  private processMergeDescription(parent: UnifiedAstNode, body: unknown): void {
    if (typeof body === 'string') {
      parent.description = `Merge into: ${body}`;
      return;
    }
    if (!body || typeof body !== 'object') return;
    const obj = body as Record<string, unknown>;
    const into = obj['into'];
    const targetDesc = typeof into === 'string' ? into : summarizeValue(into, 40);
    parent.description = `Merge into: ${targetDesc}`;
  }

  /**
   * Build a sub-pipeline node (used by $lookup and $facet).
   */
  private buildSubPipeline(
    pipelineArr: unknown[],
    pipelineTreeNode: jsonc.Node | undefined,
    query: string,
    sourceMap: Map<string, SourceRange>,
    errors: ParseError[],
    label?: string,
  ): UnifiedAstNode {
    const id = nextId('pipeline');
    const range = pipelineTreeNode ? rangeFromNode(pipelineTreeNode) : undefined;

    const pipelineNode: UnifiedAstNode = {
      id,
      type: AstNodeType.PIPELINE,
      label: label ? `${label} (pipeline)` : 'pipeline',
      sourceRange: range,
      children: [],
    };
    if (range) sourceMap.set(id, range);

    const stageNodes = pipelineTreeNode?.children || [];
    for (let i = 0; i < pipelineArr.length; i++) {
      const stageTreeNode = stageNodes[i];
      const stageValue = pipelineArr[i];

      if (stageTreeNode) {
        const stageAst = this.processStage(stageTreeNode, stageValue, i, query, sourceMap, errors);
        pipelineNode.children.push(stageAst);
      } else {
        // No tree node available, create a minimal representation
        const stageAst = this.processStageWithoutTree(stageValue, sourceMap);
        pipelineNode.children.push(stageAst);
      }
    }

    return pipelineNode;
  }

  /**
   * Process a stage when no jsonc tree node is available (fallback).
   */
  private processStageWithoutTree(
    stageValue: unknown,
    sourceMap: Map<string, SourceRange>,
  ): UnifiedAstNode {
    if (!stageValue || typeof stageValue !== 'object' || Array.isArray(stageValue)) {
      const id = nextId('unknown');
      return {
        id,
        type: AstNodeType.UNKNOWN,
        label: 'Unknown Stage',
        children: [],
      };
    }

    const stageObj = stageValue as Record<string, unknown>;
    const stageKeys = Object.keys(stageObj);
    if (stageKeys.length === 0) {
      const id = nextId('unknown');
      return { id, type: AstNodeType.UNKNOWN, label: 'Empty Stage', children: [] };
    }

    const stageName = stageKeys[0]!;
    const stageType = STAGE_TYPE_MAP[stageName] || AstNodeType.UNKNOWN;
    const idPrefix = stageType !== AstNodeType.UNKNOWN
      ? stageType.toLowerCase()
      : `unknown_${stageName.replace(/^\$/, '')}`;
    const id = nextId(idPrefix);

    const node: UnifiedAstNode = {
      id,
      type: stageType,
      label: stageName,
      description: summarizeValue(stageObj[stageName], 80),
      children: [],
    };
    sourceMap.set(id, { from: 0, to: 0 });
    return node;
  }
}

export const mongodbParser: Parser = new MongoDBParser();

export default mongodbParser;
