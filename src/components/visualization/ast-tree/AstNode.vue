<script setup lang="ts">
import { computed } from 'vue'
import { useVisualizationStore } from '../../../stores/visualizationStore'
import { getNodeColor } from '../../../utils/colorMap'
import type { LayoutNode } from '../../../composables/useD3Tree'

const props = defineProps<{
  node: LayoutNode
  hasChildren: boolean
}>()

const vizStore = useVisualizationStore()

const isSelected = computed(() => vizStore.selectedNodeId === props.node.id)
const isHovered = computed(() => vizStore.hoveredNodeId === props.node.id)
const color = computed(() => getNodeColor(props.node.type))
const truncatedName = computed(() => {
  const name = props.node.name
  return name.length > 30 ? name.slice(0, 27) + '...' : name
})
</script>

<template>
  <g
    :transform="`translate(${node.x - 85}, ${node.y - 22})`"
    class="cursor-pointer"
    @click.stop="vizStore.selectNode(node.id)"
    @mouseenter="vizStore.hoverNode(node.id)"
    @mouseleave="vizStore.hoverNode(null)"
  >
    <foreignObject width="170" height="44" overflow="visible">
      <div
        xmlns="http://www.w3.org/1999/xhtml"
        class="flex items-center h-[44px] rounded-lg border-l-4 px-2.5 py-1.5 text-xs transition-all duration-150 select-none"
        :class="[
          isSelected || isHovered
            ? 'bg-blue-50 dark:bg-blue-950/40 shadow-md ring-2 ring-blue-400/50'
            : 'bg-white dark:bg-gray-800 shadow-sm hover:shadow-md',
        ]"
        :style="{ borderLeftColor: color }"
      >
        <div class="flex-1 min-w-0">
          <div
            class="font-semibold text-gray-800 dark:text-gray-200 truncate"
            :title="node.name"
          >
            {{ truncatedName }}
          </div>
          <div class="text-[10px] font-medium mt-0.5 opacity-60" :style="{ color }">
            {{ node.type }}
          </div>
        </div>
        <button
          v-if="hasChildren"
          class="ml-1 w-5 h-5 flex items-center justify-center rounded text-gray-400 hover:text-gray-700 dark:hover:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 text-sm"
          @click.stop="vizStore.toggleCollapse(node.id)"
        >
          {{ node._collapsed ? '+' : '\u2212' }}
        </button>
      </div>
    </foreignObject>
  </g>
</template>
