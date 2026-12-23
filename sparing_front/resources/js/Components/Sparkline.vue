<template>
  <svg viewBox="0 0 120 34" preserveAspectRatio="none" class="w-full h-[34px] mt-1.5">
    <line v-if="threshLine !== null" :x1="0" :y1="threshLine" :x2="120" :y2="threshLine"
          stroke="#B03030" stroke-width="1" stroke-dasharray="3 3" opacity="0.6" />
    <path v-if="d" :d="d" fill="none" :stroke="color" stroke-width="1.6" stroke-linejoin="round" vector-effect="non-scaling-stroke" />
  </svg>
</template>
<script setup>
import { computed } from 'vue';
const props = defineProps({
  points: { type: Array, default: () => [] },
  threshold: { type: Number, default: null },
  color: { type: String, default: '#0E7C86' },
  // Smallest value range the height stands for, so a steady reading looks steady.
  minSpan: { type: Number, default: 0 },
});
const bounds = computed(() => {
  const vals = props.points.filter((v) => v != null);
  const extra = props.threshold != null ? [props.threshold] : [];
  const all = [...vals, ...extra];
  if (!all.length) return null;
  let min = Math.min(...all), max = Math.max(...all);
  const missing = props.minSpan - (max - min);
  if (missing > 0) { min -= missing / 2; max += missing / 2; }
  return { min, max, span: (max - min) || 1 };
});
const y = (v, b) => 30 - ((v - b.min) / b.span) * 26 + 2;
const d = computed(() => {
  const b = bounds.value; if (!b || props.points.length < 2) return '';
  const n = props.points.length;
  // A missing reading breaks the line; it is not a drop to the bottom.
  return props.points.map((v, i) => (v == null ? '' : `${i === 0 || props.points[i - 1] == null ? 'M' : 'L'}${(i / (n - 1)) * 120},${y(v, b)}`)).filter(Boolean).join(' ');
});
const threshLine = computed(() => (props.threshold != null && bounds.value ? y(props.threshold, bounds.value) : null));
</script>
