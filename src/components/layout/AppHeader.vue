<script setup lang="ts">
import { useVisualizationStore, type VisualizationMode } from '../../stores/visualizationStore'
import DialectSelector from '../editor/DialectSelector.vue'
import ThemeToggle from '../common/ThemeToggle.vue'
import ExportMenu from '../common/ExportMenu.vue'

const vizStore = useVisualizationStore()

const vizModes: { value: VisualizationMode; label: string; icon: string }[] = [
  { value: 'ast-tree', label: 'AST Tree', icon: '🌳' },
  { value: 'execution-flow', label: 'Execution Flow', icon: '🔀' },
  { value: 'data-flow', label: 'Data Flow', icon: '📊' },
]

const emit = defineEmits<{
  (e: 'export', format: 'png' | 'svg'): void
}>()
</script>

<template>
  <header class="h-12 flex items-center justify-between px-4 border-b border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 shrink-0">
    <!-- Left: Logo + Dialect -->
    <div class="flex items-center gap-4">
      <h1 class="text-sm font-bold text-gray-800 dark:text-gray-200 tracking-tight">
        Query Visualizer
      </h1>
      <DialectSelector />
    </div>

    <!-- Center: Viz mode tabs -->
    <div class="flex gap-1 p-1 bg-gray-100 dark:bg-gray-800 rounded-lg">
      <button
        v-for="mode in vizModes"
        :key="mode.value"
        @click="vizStore.setMode(mode.value)"
        class="px-3 py-1.5 text-xs font-medium rounded-md transition-all duration-200"
        :class="[
          vizStore.mode === mode.value
            ? 'bg-white dark:bg-gray-700 text-blue-600 dark:text-blue-400 shadow-sm'
            : 'text-gray-600 dark:text-gray-400 hover:text-gray-900 dark:hover:text-gray-200'
        ]"
      >
        {{ mode.label }}
      </button>
    </div>

    <!-- Right: Export + Theme -->
    <div class="flex items-center gap-2">
      <ExportMenu @export="(fmt) => emit('export', fmt)" />
      <ThemeToggle />
    </div>
  </header>
</template>
