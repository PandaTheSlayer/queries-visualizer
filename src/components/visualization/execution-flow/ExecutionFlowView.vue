<script setup lang="ts">
import { computed } from 'vue'
import { VueFlow, useVueFlow } from '@vue-flow/core'
import { MiniMap } from '@vue-flow/minimap'
import '@vue-flow/core/dist/style.css'
import '@vue-flow/core/dist/theme-default.css'
import '@vue-flow/minimap/dist/style.css'
import { useQueryStore } from '../../../stores/queryStore'
import { useVisualizationStore } from '../../../stores/visualizationStore'
import { astToFlow } from '../../../transformers/astToFlow'
import { useDagreLayout } from '../../../composables/useDagreLayout'
import FlowTableNode from './FlowTableNode.vue'
import FlowStageNode from './FlowStageNode.vue'
import FlowOutputNode from './FlowOutputNode.vue'

const queryStore = useQueryStore()
const vizStore = useVisualizationStore()

const flowGraph = computed(() => {
  if (!queryStore.parseResult?.ast) return null
  return astToFlow(queryStore.parseResult.ast)
})

const { positionedNodes, positionedEdges } = useDagreLayout(flowGraph)

useVueFlow({ id: 'execution-flow' })
</script>

<template>
  <div class="h-full w-full bg-gray-50 dark:bg-gray-900/50">
    <VueFlow
      v-if="positionedNodes.length > 0"
      :id="'execution-flow'"
      :nodes="positionedNodes"
      :edges="positionedEdges"
      :fit-view-on-init="true"
      :nodes-draggable="true"
      :zoom-on-scroll="true"
      :pan-on-scroll="false"
      :min-zoom="0.2"
      :max-zoom="3"
      class="h-full"
      @pane-click="vizStore.selectNode(null)"
    >
      <template #node-tableNode="nodeProps">
        <FlowTableNode v-bind="nodeProps" />
      </template>
      <template #node-stageNode="nodeProps">
        <FlowStageNode v-bind="nodeProps" />
      </template>
      <template #node-outputNode="nodeProps">
        <FlowOutputNode v-bind="nodeProps" />
      </template>
      <template #node-cteNode="nodeProps">
        <FlowStageNode v-bind="nodeProps" />
      </template>
      <MiniMap position="bottom-right" />
    </VueFlow>

    <!-- Empty state -->
    <div v-else class="h-full flex items-center justify-center text-gray-400 dark:text-gray-500">
      <p>Enter a query to see the execution flow</p>
    </div>
  </div>
</template>
