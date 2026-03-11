<script setup lang="ts">
import { ref, shallowRef } from 'vue'
import { useThemeStore } from './stores/themeStore'
import { useVisualizationStore } from './stores/visualizationStore'
import { useExport } from './composables/useExport'
import { useHighlightSync } from './composables/useHighlightSync'
import AppHeader from './components/layout/AppHeader.vue'
import SplitPane from './components/layout/SplitPane.vue'
import QueryEditor from './components/editor/QueryEditor.vue'
import ErrorPanel from './components/editor/ErrorPanel.vue'
import AstTreeView from './components/visualization/ast-tree/AstTreeView.vue'
import ExecutionFlowView from './components/visualization/execution-flow/ExecutionFlowView.vue'
import DataFlowView from './components/visualization/data-flow/DataFlowView.vue'
import type { EditorView } from '@codemirror/view'

// Initialize theme
useThemeStore()

const vizStore = useVisualizationStore()
const { exportElement } = useExport()

const editorRef = ref<InstanceType<typeof QueryEditor>>()
const vizPanelRef = ref<HTMLDivElement>()

// Set up bidirectional highlight sync
const editorView = shallowRef<EditorView>()

// Watch editor ref to get EditorView
import { watch } from 'vue'
watch(editorRef, (ref) => {
  if (ref?.editorView) {
    editorView.value = ref.editorView
  }
}, { immediate: true, deep: true })

useHighlightSync(editorView)

async function handleExport(format: 'png' | 'svg') {
  if (vizPanelRef.value) {
    const name = `query-${vizStore.mode}-${Date.now()}`
    await exportElement(vizPanelRef.value, name, format)
  }
}
</script>

<template>
  <div class="h-screen w-screen flex flex-col bg-white dark:bg-gray-900 text-gray-900 dark:text-gray-100">
    <AppHeader @export="handleExport" />

    <SplitPane class="flex-1">
      <template #left>
        <div class="h-full flex flex-col">
          <QueryEditor ref="editorRef" class="flex-1" />
          <ErrorPanel />
        </div>
      </template>

      <template #right>
        <div ref="vizPanelRef" class="h-full">
          <AstTreeView v-if="vizStore.mode === 'ast-tree'" />
          <ExecutionFlowView v-else-if="vizStore.mode === 'execution-flow'" />
          <DataFlowView v-else-if="vizStore.mode === 'data-flow'" />
        </div>
      </template>
    </SplitPane>
  </div>
</template>
