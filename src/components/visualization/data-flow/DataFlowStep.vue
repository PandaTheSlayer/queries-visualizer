<script setup lang="ts">
import { computed, ref, watch, onMounted, onUnmounted, nextTick, toRef } from 'vue'
import { useVisualizationStore } from '../../../stores/visualizationStore'
import { getNodeColor } from '../../../utils/colorMap'
import { useConnectionLines } from '../../../composables/useConnectionLines'
import DataRowCard from './DataRowCard.vue'
import ConnectionLayer from './ConnectionLayer.vue'
import type { DataFlowStep } from '../../../transformers/dataFlowTypes'

const props = defineProps<{
  step: DataFlowStep
  dialect: string
}>()

const vizStore = useVisualizationStore()
const color = computed(() => getNodeColor(props.step.astNodeType))

const isActive = computed(
  () => vizStore.selectedNodeId === props.step.nodeId || vizStore.hoveredNodeId === props.step.nodeId,
)

const groupColors = computed(() => props.step.animation.groupColors ?? {})

function groupColorIndex(row: { groupKey?: string }): number | undefined {
  if (row.groupKey == null) return undefined
  return groupColors.value[row.groupKey]
}

// Connection lines
const stepRef = toRef(props, 'step')
const { lines } = useConnectionLines(stepRef)

// Has input data (not a read/cte step)
const hasInput = computed(() => props.step.inputData.length > 0)
const hasGrid = computed(() => hasInput.value && props.step.operation !== 'read' && props.step.operation !== 'cte')
const isJoin = computed(() => props.step.operation === 'join' && !!props.step.secondaryInput)

// DOM measurement for connection line Y positions
const inputRefs = ref<HTMLElement[]>([])
const outputRefs = ref<HTMLElement[]>([])
const secondaryRefs = ref<HTMLElement[]>([])
const containerRef = ref<HTMLElement>()

const svgWidth = 120
const svgHeight = ref(200)
const inputPositions = ref<number[]>([])
const outputPositions = ref<number[]>([])
const secondaryPositions = ref<number[]>([])

let measureRaf = 0

function measurePositions() {
  if (!containerRef.value) return

  const containerRect = containerRef.value.getBoundingClientRect()
  const baseY = containerRect.top

  const newInput = inputRefs.value.map((el) => {
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    return Math.round(rect.top + rect.height / 2 - baseY)
  })

  const newOutput = outputRefs.value.map((el) => {
    if (!el) return 0
    const rect = el.getBoundingClientRect()
    return Math.round(rect.top + rect.height / 2 - baseY)
  })

  let newSecondary: number[] = []
  if (isJoin.value) {
    newSecondary = secondaryRefs.value.map((el) => {
      if (!el) return 0
      const rect = el.getBoundingClientRect()
      return Math.round(rect.top + rect.height / 2 - baseY)
    })
  }

  // Only update reactive state if values actually changed (prevents infinite loop)
  if (!arraysEqual(newInput, inputPositions.value)) inputPositions.value = newInput
  if (!arraysEqual(newOutput, outputPositions.value)) outputPositions.value = newOutput
  if (!arraysEqual(newSecondary, secondaryPositions.value)) secondaryPositions.value = newSecondary

  const allPositions = [...newInput, ...newOutput, ...newSecondary]
  const newHeight = allPositions.length > 0 ? Math.max(...allPositions) + 20 : 200
  if (newHeight !== svgHeight.value) svgHeight.value = newHeight
}

function arraysEqual(a: number[], b: number[]): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) {
    if (a[i] !== b[i]) return false
  }
  return true
}

function scheduleMeasure() {
  cancelAnimationFrame(measureRaf)
  measureRaf = requestAnimationFrame(measurePositions)
}

function setInputRef(el: unknown, index: number) {
  if (el instanceof HTMLElement) {
    inputRefs.value[index] = el
  }
}

function setOutputRef(el: unknown, index: number) {
  if (el instanceof HTMLElement) {
    outputRefs.value[index] = el
  }
}

function setSecondaryRef(el: unknown, index: number) {
  if (el instanceof HTMLElement) {
    secondaryRefs.value[index] = el
  }
}

// Measure once after mount, and re-measure when step changes
let resizeObserver: ResizeObserver | null = null

onMounted(() => {
  nextTick(measurePositions)

  // ResizeObserver catches layout shifts (e.g. window resize)
  resizeObserver = new ResizeObserver(scheduleMeasure)
  if (containerRef.value) {
    resizeObserver.observe(containerRef.value)
  }
})

// Re-measure when step data changes
watch(() => props.step.stepNumber, () => {
  nextTick(measurePositions)
})

onUnmounted(() => {
  cancelAnimationFrame(measureRaf)
  resizeObserver?.disconnect()
})
</script>

<template>
  <div
    class="df-step cursor-pointer"
    @click="vizStore.selectNode(step.nodeId)"
    @mouseenter="vizStore.hoverNode(step.nodeId)"
    @mouseleave="vizStore.hoverNode(null)"
  >
    <!-- Step Header -->
    <div
      class="flex items-center gap-2 mb-3 px-1"
      :class="{ 'df-step-active': isActive }"
    >
      <div
        class="w-7 h-7 rounded-full flex items-center justify-center text-white text-xs font-bold shrink-0 transition-transform duration-150"
        :class="{ 'scale-110': isActive }"
        :style="{ backgroundColor: color }"
      >
        {{ step.stepNumber }}
      </div>
      <div class="flex-1 min-w-0">
        <div class="flex items-center gap-2">
          <h3 class="font-semibold text-sm text-gray-800 dark:text-gray-200 truncate">{{ step.title }}</h3>
          <span
            class="text-[10px] px-1.5 py-0.5 rounded-full font-medium shrink-0"
            :style="{ backgroundColor: color + '20', color }"
          >
            {{ step.operation }}
          </span>
        </div>
        <p class="text-xs text-gray-500 dark:text-gray-400 mt-0.5 truncate">{{ step.description }}</p>
      </div>
    </div>

    <!-- Side-by-side grid layout (desktop) -->
    <div v-if="hasGrid" ref="containerRef" class="df-step-grid">
      <!-- Left column: Input -->
      <div class="df-step-col">
        <div class="text-[10px] font-medium text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-1 px-0.5">
          Input ({{ step.inputData.length }} rows)
        </div>
        <div class="space-y-1">
          <div
            v-for="(row, idx) in step.inputData"
            :key="row.id"
            :ref="(el: unknown) => setInputRef(el, idx)"
          >
            <DataRowCard
              :row="row"
              :group-color-index="groupColorIndex(row)"
            />
          </div>
        </div>

        <!-- Secondary input for JOIN (stacked below primary) -->
        <template v-if="isJoin && step.secondaryInput">
          <div class="text-[10px] font-medium text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-1 mt-3 px-0.5">
            {{ step.secondaryInput.label }}
          </div>
          <div class="space-y-1">
            <div
              v-for="(row, idx) in step.secondaryInput.rows"
              :key="row.id"
              :ref="(el: unknown) => setSecondaryRef(el, idx)"
            >
              <DataRowCard :row="row" />
            </div>
          </div>
        </template>
      </div>

      <!-- Center column: Connection Lines -->
      <div class="df-step-center">
        <ConnectionLayer
          :lines="lines"
          :input-positions="inputPositions"
          :output-positions="outputPositions"
          :secondary-positions="isJoin ? secondaryPositions : undefined"
          :svg-width="svgWidth"
          :svg-height="svgHeight"
        />
      </div>

      <!-- Right column: Output -->
      <div class="df-step-col">
        <div class="text-[10px] font-medium text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-1 px-0.5">
          Output ({{ step.outputData.length }} rows)
        </div>
        <div class="space-y-1">
          <div
            v-for="(row, idx) in step.outputData"
            :key="row.id"
            :ref="(el: unknown) => setOutputRef(el, idx)"
          >
            <DataRowCard
              :row="row"
              :group-color-index="groupColorIndex(row)"
            />
          </div>
        </div>
      </div>
    </div>

    <!-- No-input layout (read/cte): just output -->
    <div v-else class="space-y-1">
      <div class="text-[10px] font-medium text-gray-400 dark:text-gray-500 uppercase tracking-wider mb-1 px-0.5">
        Output ({{ step.outputData.length }} rows)
      </div>
      <TransitionGroup name="df-row" tag="div" class="space-y-1">
        <DataRowCard
          v-for="row in step.outputData"
          :key="row.id"
          :row="row"
          :group-color-index="groupColorIndex(row)"
        />
      </TransitionGroup>
    </div>

    <!-- Query Fragment -->
    <div v-if="step.queryFragment" class="mt-2 rounded-md bg-gray-100 dark:bg-gray-800/80 border border-gray-200 dark:border-gray-700 overflow-hidden">
      <pre class="px-3 py-2 text-xs font-mono text-gray-700 dark:text-gray-300 overflow-x-auto whitespace-pre-wrap break-all"><code>{{ step.queryFragment }}</code></pre>
    </div>
  </div>
</template>
