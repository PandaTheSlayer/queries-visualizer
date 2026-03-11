import type { UnifiedAstNode } from '../parsers/types'

export interface TreeNode {
  id: string
  name: string
  type: string
  description?: string
  sourceRange?: { from: number; to: number }
  children: TreeNode[]
  _collapsed?: boolean
  metadata?: Record<string, unknown>
}

/**
 * Convert UnifiedAstNode to a D3-compatible tree structure.
 * This is mostly a direct mapping but flattens the label for display.
 */
export function astToTree(ast: UnifiedAstNode): TreeNode {
  return mapNode(ast)
}

function mapNode(node: UnifiedAstNode): TreeNode {
  return {
    id: node.id,
    name: node.label,
    type: node.type,
    description: node.description,
    sourceRange: node.sourceRange,
    children: node.children.map(mapNode),
    metadata: node.metadata,
  }
}
