import { defineStore } from 'pinia'
import { ref } from 'vue'

export type VisualizationMode = 'ast-tree' | 'execution-flow' | 'data-flow'

export const useVisualizationStore = defineStore('visualization', () => {
  const mode = ref<VisualizationMode>('ast-tree')
  const selectedNodeId = ref<string | null>(null)
  const hoveredNodeId = ref<string | null>(null)
  const collapsedNodes = ref<Set<string>>(new Set())

  function setMode(m: VisualizationMode) {
    mode.value = m
    selectedNodeId.value = null
    hoveredNodeId.value = null
  }

  function selectNode(id: string | null) {
    selectedNodeId.value = id
  }

  function hoverNode(id: string | null) {
    hoveredNodeId.value = id
  }

  function toggleCollapse(id: string) {
    const s = new Set(collapsedNodes.value)
    if (s.has(id)) {
      s.delete(id)
    } else {
      s.add(id)
    }
    collapsedNodes.value = s
  }

  function expandAll() {
    collapsedNodes.value = new Set()
  }

  return {
    mode,
    selectedNodeId,
    hoveredNodeId,
    collapsedNodes,
    setMode,
    selectNode,
    hoverNode,
    toggleCollapse,
    expandAll,
  }
})
