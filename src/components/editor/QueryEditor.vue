<script setup lang="ts">
import { computed, watch, shallowRef } from 'vue'
import { Codemirror } from 'vue-codemirror'
import { sql, MySQL } from '@codemirror/lang-sql'
import { json } from '@codemirror/lang-json'
import { oneDark } from '@codemirror/theme-one-dark'
import { EditorView } from '@codemirror/view'
import { highlightExtension, setHighlight } from '../../codemirror/highlightExtension'
import { parseErrorsToDiagnostics, setDiagnostics } from '../../codemirror/errorExtension'
import { useQueryStore } from '../../stores/queryStore'
import { useVisualizationStore } from '../../stores/visualizationStore'
import { useThemeStore } from '../../stores/themeStore'

const queryStore = useQueryStore()
const vizStore = useVisualizationStore()
const themeStore = useThemeStore()

const editorView = shallowRef<EditorView>()

const extensions = computed(() => {
  const exts: any[] = [
    highlightExtension,
    EditorView.lineWrapping,
    EditorView.theme({
      '&': { fontFamily: "'JetBrains Mono', monospace", fontSize: '14px' },
      '.cm-content': { padding: '12px 0' },
      '.cm-gutters': { backgroundColor: 'var(--editor-gutter)', border: 'none' },
    }),
  ]

  if (queryStore.dialect === 'mongodb') {
    exts.push(json())
  } else {
    exts.push(sql({ dialect: MySQL }))
  }

  if (themeStore.isDark) {
    exts.push(oneDark)
  }

  return exts
})

function handleReady(payload: { view: EditorView }) {
  editorView.value = payload.view
}

function onChange(value: string) {
  queryStore.setQuery(value)
}

// Sync errors to editor diagnostics
watch(() => queryStore.errors, (errors) => {
  if (editorView.value) {
    const doc = editorView.value.state.doc
    const diagnostics = parseErrorsToDiagnostics(errors, doc.length)
    editorView.value.dispatch(setDiagnostics(editorView.value.state, diagnostics))
  }
})

// Sync highlight from visualization selection
watch([() => vizStore.selectedNodeId, () => vizStore.hoveredNodeId], () => {
  if (!editorView.value) return
  const activeId = vizStore.hoveredNodeId || vizStore.selectedNodeId
  if (activeId && queryStore.parseResult?.sourceMap) {
    const range = queryStore.parseResult.sourceMap.get(activeId)
    if (range) {
      editorView.value.dispatch({
        effects: setHighlight.of({ from: range.from, to: range.to })
      })
      return
    }
  }
  editorView.value.dispatch({
    effects: setHighlight.of(null)
  })
})

defineExpose({ editorView })
</script>

<template>
  <div class="h-full w-full overflow-hidden bg-[var(--editor-bg)]">
    <Codemirror
      :model-value="queryStore.query"
      :extensions="extensions"
      :style="{ height: '100%' }"
      @update:model-value="onChange"
      @ready="handleReady"
    />
  </div>
</template>
