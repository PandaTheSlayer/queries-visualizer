<script setup lang="ts">
import { computed } from 'vue'
import { Handle, Position } from '@vue-flow/core'
import { useVisualizationStore } from '../../../stores/visualizationStore'
import { getNodeColor } from '../../../utils/colorMap'

const props = defineProps<{
  id: string
  data: {
    label: string
    astNodeType: string
    description?: string
    sourceRange?: { from: number; to: number }
  }
}>()

const vizStore = useVisualizationStore()
const color = computed(() => getNodeColor(props.data.astNodeType))
const isActive = computed(() => vizStore.selectedNodeId === props.id || vizStore.hoveredNodeId === props.id)
</script>

<template>
  <div
    class="px-3 py-2 rounded-lg border-2 text-xs font-semibold transition-all duration-150 cursor-pointer min-w-[120px] text-center"
    :class="[
      isActive
        ? 'shadow-lg ring-2 ring-blue-400/50 scale-105'
        : 'shadow-sm hover:shadow-md'
    ]"
    :style="{
      borderColor: color,
      backgroundColor: isActive ? 'var(--editor-highlight)' : undefined,
    }"
    @click="vizStore.selectNode(id)"
    @mouseenter="vizStore.hoverNode(id)"
    @mouseleave="vizStore.hoverNode(null)"
  >
    <div class="text-gray-800 dark:text-gray-200">{{ data.label }}</div>
    <div class="text-[10px] mt-0.5 opacity-50" :style="{ color }">TABLE</div>
    <Handle type="source" :position="Position.Right" class="!w-2 !h-2 !bg-gray-400 !border-0" />
    <Handle type="target" :position="Position.Left" class="!w-2 !h-2 !bg-gray-400 !border-0" />
  </div>
</template>
