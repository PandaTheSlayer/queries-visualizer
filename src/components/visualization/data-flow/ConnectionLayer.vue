<script setup lang="ts">
import { computed } from 'vue'
import type { ConnectionLine } from '../../../transformers/dataFlowTypes'

const props = defineProps<{
  lines: ConnectionLine[]
  inputPositions: number[]
  outputPositions: number[]
  secondaryPositions?: number[]
  svgWidth: number
  svgHeight: number
}>()

interface RenderedPath {
  id: string
  d: string
  color: string
  type: ConnectionLine['type']
  delay: number
  crossX?: number
  crossY?: number
}

const paths = computed<RenderedPath[]>(() => {
  const result: RenderedPath[] = []
  const w = props.svgWidth
  const padX = 8

  for (const line of props.lines) {
    const positions = line.fromSide === 'secondary'
      ? (props.secondaryPositions ?? props.inputPositions)
      : props.inputPositions

    const fromY = positions[line.fromIndex] ?? 0
    const toY = line.toIndex != null ? (props.outputPositions[line.toIndex] ?? 0) : fromY

    const x1 = padX
    const x2 = w - padX

    if (line.type === 'filtered-out') {
      // Path goes to midpoint then fades
      const midX = w / 2
      const cx = midX * 0.5
      const d = `M ${x1},${fromY} C ${cx},${fromY} ${cx},${fromY} ${midX},${fromY}`
      result.push({
        id: line.id,
        d,
        color: line.color ?? '#ef4444',
        type: line.type,
        delay: line.animationDelay,
        crossX: midX,
        crossY: fromY,
      })
    } else {
      // Bezier curve from left to right
      const cx1 = x1 + (x2 - x1) * 0.4
      const cx2 = x1 + (x2 - x1) * 0.6
      const d = `M ${x1},${fromY} C ${cx1},${fromY} ${cx2},${toY} ${x2},${toY}`
      result.push({
        id: line.id,
        d,
        color: line.color ?? '#64748b',
        type: line.type,
        delay: line.animationDelay,
      })
    }
  }

  return result
})
</script>

<template>
  <svg
    class="df-connection-svg"
    :width="svgWidth"
    :height="svgHeight"
    :viewBox="`0 0 ${svgWidth} ${svgHeight}`"
  >
    <defs>
      <marker
        id="df-cross-marker"
        viewBox="0 0 10 10"
        refX="5" refY="5"
        markerWidth="8" markerHeight="8"
      >
        <line x1="2" y1="2" x2="8" y2="8" stroke="currentColor" stroke-width="1.5" />
        <line x1="8" y1="2" x2="2" y2="8" stroke="currentColor" stroke-width="1.5" />
      </marker>
    </defs>

    <g v-for="path in paths" :key="path.id">
      <!-- Main connection path -->
      <path
        :d="path.d"
        fill="none"
        :stroke="path.color"
        stroke-width="1.5"
        :stroke-opacity="path.type === 'filtered-out' ? 0.5 : 0.7"
        class="df-conn-path"
        :class="`df-conn-${path.type}`"
        :style="{
          animationDelay: `${path.delay}ms`,
        }"
      />

      <!-- Cross mark for filtered-out lines -->
      <g
        v-if="path.type === 'filtered-out' && path.crossX != null && path.crossY != null"
        class="df-cross-mark"
        :style="{ animationDelay: `${path.delay + 500}ms` }"
      >
        <line
          :x1="path.crossX - 4"
          :y1="path.crossY - 4"
          :x2="path.crossX + 4"
          :y2="path.crossY + 4"
          :stroke="path.color"
          stroke-width="1.5"
          stroke-linecap="round"
        />
        <line
          :x1="path.crossX + 4"
          :y1="path.crossY - 4"
          :x2="path.crossX - 4"
          :y2="path.crossY + 4"
          :stroke="path.color"
          stroke-width="1.5"
          stroke-linecap="round"
        />
      </g>
    </g>
  </svg>
</template>
