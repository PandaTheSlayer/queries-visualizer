import { computed, type Ref } from 'vue'
import dagre from '@dagrejs/dagre'
import type { FlowGraph, FlowNode } from '../transformers/astToFlow'

export interface PositionedNode {
  id: string
  type: string  // Vue Flow node type: 'tableNode' | 'stageNode' | 'outputNode' | 'cteNode'
  position: { x: number; y: number }
  data: FlowNode
}

export interface PositionedEdge {
  id: string
  source: string
  target: string
  label?: string
  animated?: boolean
  type?: string
}

export function useDagreLayout(flowGraph: Ref<FlowGraph | null>) {
  const positionedNodes = computed<PositionedNode[]>(() => {
    if (!flowGraph.value) return []

    const g = new dagre.graphlib.Graph()
    g.setDefaultEdgeLabel(() => ({}))
    g.setGraph({ rankdir: 'LR', nodesep: 40, ranksep: 80, marginx: 40, marginy: 40 })

    const nodeTypeMap: Record<string, string> = {
      table: 'tableNode',
      stage: 'stageNode',
      output: 'outputNode',
      cte: 'cteNode',
    }

    for (const node of flowGraph.value.nodes) {
      const width = node.type === 'table' ? 140 : 180
      const height = node.type === 'output' ? 60 : 50
      g.setNode(node.id, { width, height })
    }

    for (const edge of flowGraph.value.edges) {
      g.setEdge(edge.source, edge.target)
    }

    dagre.layout(g)

    return flowGraph.value.nodes.map(node => {
      const pos = g.node(node.id)
      return {
        id: node.id,
        type: nodeTypeMap[node.type] || 'stageNode',
        position: { x: pos.x - (pos.width / 2), y: pos.y - (pos.height / 2) },
        data: node,
      }
    })
  })

  const positionedEdges = computed<PositionedEdge[]>(() => {
    if (!flowGraph.value) return []
    return flowGraph.value.edges.map(e => ({
      id: e.id,
      source: e.source,
      target: e.target,
      label: e.label,
      animated: e.animated ?? false,
      type: 'smoothstep',
    }))
  })

  return { positionedNodes, positionedEdges }
}
