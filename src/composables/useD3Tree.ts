import { ref, watch, type Ref } from 'vue'
import { hierarchy, tree } from 'd3-hierarchy'
import type { TreeNode } from '../transformers/astToTree'

export interface LayoutNode {
  id: string
  name: string
  type: string
  description?: string
  sourceRange?: { from: number; to: number }
  x: number
  y: number
  children: TreeNode[]
  _collapsed?: boolean
  depth: number
  metadata?: Record<string, unknown>
}

export interface LayoutLink {
  source: { x: number; y: number; id: string }
  target: { x: number; y: number; id: string }
}

export function useD3Tree(treeData: Ref<TreeNode | null>, collapsedNodes: Ref<Set<string>>) {
  const layoutNodes = ref<LayoutNode[]>([])
  const layoutLinks = ref<LayoutLink[]>([])
  const treeWidth = ref(0)
  const treeHeight = ref(0)

  function computeLayout() {
    if (!treeData.value) {
      layoutNodes.value = []
      layoutLinks.value = []
      treeWidth.value = 0
      treeHeight.value = 0
      return
    }

    // Filter out collapsed children
    function filterCollapsed(node: TreeNode): TreeNode {
      if (collapsedNodes.value.has(node.id)) {
        return { ...node, children: [] }
      }
      return {
        ...node,
        children: node.children.map(filterCollapsed),
      }
    }

    const filtered = filterCollapsed(treeData.value)
    const root = hierarchy(filtered)

    const nodeWidth = 180
    const nodeHeight = 60
    const treeLayout = tree<TreeNode>()
      .nodeSize([nodeHeight + 20, nodeWidth + 40])
      .separation((a, b) => (a.parent === b.parent ? 1 : 1.2))

    treeLayout(root)

    const nodes: LayoutNode[] = []
    const links: LayoutLink[] = []

    root.each((d) => {
      nodes.push({
        id: d.data.id,
        name: d.data.name,
        type: d.data.type,
        description: d.data.description,
        sourceRange: d.data.sourceRange,
        x: d.y ?? 0, // swap x/y for horizontal layout
        y: d.x ?? 0,
        children: d.data.children,
        _collapsed: collapsedNodes.value.has(d.data.id),
        depth: d.depth,
        metadata: d.data.metadata,
      })
    })

    root.links().forEach((l) => {
      links.push({
        source: { x: l.source.y ?? 0, y: l.source.x ?? 0, id: l.source.data.id },
        target: { x: l.target.y ?? 0, y: l.target.x ?? 0, id: l.target.data.id },
      })
    })

    // Compute bounds
    if (nodes.length > 0) {
      const xs = nodes.map((n) => n.x)
      const ys = nodes.map((n) => n.y)
      treeWidth.value = Math.max(...xs) - Math.min(...xs) + nodeWidth * 2
      treeHeight.value = Math.max(...ys) - Math.min(...ys) + nodeHeight * 2
    }

    layoutNodes.value = nodes
    layoutLinks.value = links
  }

  watch([treeData, collapsedNodes], computeLayout, { immediate: true, deep: true })

  return {
    layoutNodes,
    layoutLinks,
    treeWidth,
    treeHeight,
    computeLayout,
  }
}
