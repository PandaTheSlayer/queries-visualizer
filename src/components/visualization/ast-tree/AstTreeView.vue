<script setup lang="ts">
import { ref, computed, watch, onMounted } from 'vue'
import { zoom as d3Zoom, zoomIdentity, type ZoomBehavior } from 'd3-zoom'
import { select } from 'd3-selection'
import { linkHorizontal } from 'd3-shape'
import 'd3-transition'
import { useQueryStore } from '../../../stores/queryStore'
import { useVisualizationStore } from '../../../stores/visualizationStore'
import { useD3Tree } from '../../../composables/useD3Tree'
import { astToTree } from '../../../transformers/astToTree'
import type { TreeNode } from '../../../transformers/astToTree'
import AstNode from './AstNode.vue'
import AstTreeLegend from './AstTreeLegend.vue'
import type { LayoutLink } from '../../../composables/useD3Tree'

const queryStore = useQueryStore()
const vizStore = useVisualizationStore()

const svgRef = ref<SVGSVGElement>()
const gRef = ref<SVGGElement>()
// @ts-ignore used as template ref
const containerRef = ref<HTMLDivElement>()

const treeData = computed(() => {
  if (!queryStore.parseResult?.ast) return null
  return astToTree(queryStore.parseResult.ast)
})

const { layoutNodes, layoutLinks, treeWidth } = useD3Tree(
  treeData,
  computed(() => vizStore.collapsedNodes),
)

// Generate path for links
function linkPath(link: LayoutLink): string {
  const generator = linkHorizontal<unknown, { x: number; y: number }>()
    .x((d) => d.x)
    .y((d) => d.y)
  return generator({ source: link.source, target: link.target } as any) || ''
}

// Check if a node has children (in the original tree data, not collapsed)
function nodeHasChildren(nodeId: string): boolean {
  if (!treeData.value) return false
  function search(node: TreeNode): boolean {
    if (node.id === nodeId) return node.children.length > 0
    return node.children.some(search)
  }
  return search(treeData.value)
}

// D3 zoom
let zoomBehavior: ZoomBehavior<SVGSVGElement, unknown> | null = null

onMounted(() => {
  if (!svgRef.value || !gRef.value) return

  zoomBehavior = d3Zoom<SVGSVGElement, unknown>()
    .scaleExtent([0.1, 3])
    .on('zoom', (event) => {
      if (gRef.value) {
        gRef.value.setAttribute('transform', event.transform.toString())
      }
    })

  select(svgRef.value).call(zoomBehavior)
  centerTree()
})

function centerTree() {
  if (!svgRef.value || !zoomBehavior) return
  const svg = svgRef.value
  const bounds = svg.getBoundingClientRect()
  const centerX = bounds.width / 2
  const centerY = bounds.height / 2

  select(svg)
    .transition()
    .duration(500)
    .call(
      zoomBehavior!.transform as any,
      zoomIdentity.translate(centerX - treeWidth.value / 4, centerY).scale(0.8),
    )
}

function zoomIn() {
  if (!svgRef.value || !zoomBehavior) return
  select(svgRef.value)
    .transition()
    .duration(300)
    .call(zoomBehavior!.scaleBy as any, 1.3)
}

function zoomOut() {
  if (!svgRef.value || !zoomBehavior) return
  select(svgRef.value)
    .transition()
    .duration(300)
    .call(zoomBehavior!.scaleBy as any, 0.7)
}

watch(treeData, () => {
  setTimeout(centerTree, 100)
})
</script>

<template>
  <div
    ref="containerRef"
    class="relative h-full w-full overflow-hidden bg-gray-50 dark:bg-gray-900/50"
  >
    <svg ref="svgRef" class="w-full h-full" @click="vizStore.selectNode(null)">
      <g ref="gRef">
        <!-- Links -->
        <path
          v-for="(link, i) in layoutLinks"
          :key="'link-' + i"
          :d="linkPath(link)"
          fill="none"
          stroke="currentColor"
          class="text-gray-300 dark:text-gray-600"
          stroke-width="1.5"
          stroke-opacity="0.6"
        />
        <!-- Nodes -->
        <AstNode
          v-for="node in layoutNodes"
          :key="node.id"
          :node="node"
          :has-children="nodeHasChildren(node.id)"
        />
      </g>
    </svg>

    <!-- Zoom controls -->
    <div class="absolute top-3 right-3 flex flex-col gap-1">
      <button
        @click="zoomIn"
        class="w-8 h-8 flex items-center justify-center rounded-lg bg-white dark:bg-gray-800 shadow-md text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-bold"
      >
        +
      </button>
      <button
        @click="zoomOut"
        class="w-8 h-8 flex items-center justify-center rounded-lg bg-white dark:bg-gray-800 shadow-md text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-sm font-bold"
      >
        &minus;
      </button>
      <button
        @click="centerTree"
        class="w-8 h-8 flex items-center justify-center rounded-lg bg-white dark:bg-gray-800 shadow-md text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700 text-xs"
      >
        &#x27F2;
      </button>
    </div>

    <!-- Legend -->
    <div
      class="absolute bottom-0 left-0 right-0 bg-white/80 dark:bg-gray-900/80 backdrop-blur-sm border-t border-gray-200 dark:border-gray-700"
    >
      <AstTreeLegend />
    </div>

    <!-- Empty state -->
    <div
      v-if="!treeData"
      class="absolute inset-0 flex items-center justify-center text-gray-400 dark:text-gray-500"
    >
      <p>Enter a query to see the AST tree</p>
    </div>
  </div>
</template>
