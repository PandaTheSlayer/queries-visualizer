import { watch, type ShallowRef } from 'vue'
import type { EditorView } from '@codemirror/view'
import { useQueryStore } from '../stores/queryStore'
import { useVisualizationStore } from '../stores/visualizationStore'
import type { UnifiedAstNode } from '../parsers/types'

export function useHighlightSync(editorView: ShallowRef<EditorView | undefined>) {
  const queryStore = useQueryStore()
  const vizStore = useVisualizationStore()

  // Find the deepest node containing the given offset
  function findNodeAtOffset(node: UnifiedAstNode, offset: number): string | null {
    // Check children first (depth-first) to find the deepest match
    for (const child of node.children) {
      const found = findNodeAtOffset(child, offset)
      if (found) return found
    }
    // Then check this node
    if (node.sourceRange && offset >= node.sourceRange.from && offset <= node.sourceRange.to) {
      return node.id
    }
    return null
  }

  // Set up cursor tracking via EditorView updateListener
  let removeListener: (() => void) | null = null

  watch(editorView, (view) => {
    if (removeListener) {
      removeListener()
      removeListener = null
    }

    if (!view) return

    // We can't easily add an extension dynamically, so we'll use a polling approach
    // via watching selection changes through the store
    // Instead, use EditorView.updateListener extension - but that needs to be added at creation time
    // So we'll use a simpler approach: watch for selection changes on an interval

    // Actually, let's use the proper approach - add a DOM event listener
    const handler = () => {
      if (!queryStore.parseResult?.ast || !view) return
      const cursor = view.state.selection.main.head
      const nodeId = findNodeAtOffset(queryStore.parseResult.ast, cursor)
      if (nodeId !== vizStore.selectedNodeId) {
        vizStore.selectNode(nodeId)
      }
    }

    // Listen for cursor changes via mouseup and keyup on the editor
    const dom = view.dom
    dom.addEventListener('mouseup', handler)
    dom.addEventListener('keyup', handler)

    removeListener = () => {
      dom.removeEventListener('mouseup', handler)
      dom.removeEventListener('keyup', handler)
    }
  }, { immediate: true })

  return { findNodeAtOffset }
}
