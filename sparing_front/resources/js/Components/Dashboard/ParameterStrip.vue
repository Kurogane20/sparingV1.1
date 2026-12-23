<script setup>
import { computed } from 'vue';
import Sparkline from '@/Components/Sparkline.vue';
import { isNearLimit, limitPosition } from '@/Utils/dashboardStatus.js';

// One card per parameter: the latest value, where it sits against the limit and
// how it moved. pH, TSS and Debit pick the chart below; other readings (COD,
// NH₃-N, …) have no trend API yet. Like the status band, it never judges a
// quality-flagged value or an inactive limit.
const props = defineProps({
  items: { type: Array, default: () => [] }, // { field, label, value, unit, rule (undefined = not loaded), spark, flagged, flagNote }
  modelValue: { type: String, default: 'tss' },
  selectable: { type: Array, default: () => ['ph', 'tss', 'debit'] },
  // id of the chart the selectable cells switch (aria-controls).
  chartId: { type: String, default: null },
  // The latest reading is old (the band says "Data terhenti"): shown greyed, never judged.
  stale: { type: Boolean, default: false },
});
const emit = defineEmits(['update:modelValue']);

// [min, max] fraction digits. pH keeps two so its digits don't jump between readings.
const DIGITS = { ph: [2, 2], nh3n: [0, 2] };
const formatters = new Map();
function numberText(value, field) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—';
  const [min, max] = DIGITS[field] ?? [0, 1];
  const key = `${min}:${max}`;
  if (!formatters.has(key)) {
    formatters.set(key, new Intl.NumberFormat('id-ID', { minimumFractionDigits: min, maximumFractionDigits: max }));
  }
  // Tiny negative noise (debit -0.04) would print as "-0".
  return formatters.get(key).format(Number(value.toFixed(max)) === 0 ? 0 : value);
}

const limitFormat = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
function limitText(rule) {
  const min = typeof rule?.danger_min === 'number' ? rule.danger_min : null;
  const max = typeof rule?.danger_max === 'number' ? rule.danger_max : null;
  if (min !== null && max !== null) return `batas ${limitFormat.format(min)}–${limitFormat.format(max)}`;
  if (max !== null) return `batas ${limitFormat.format(max)}`;
  if (min !== null) return `min. ${limitFormat.format(min)}`;
  return 'tanpa baku mutu';
}

// An inactive rule is no limit at all: not shown, not judged.
const activeRule = (item) => (item.rule && item.rule.is_active !== false ? item.rule : null);

const cells = computed(() => props.items.map((item) => {
  const rule = activeRule(item);
  const pos = item.flagged || props.stale ? { kind: 'none' } : limitPosition(item.value, rule);
  const selectable = props.selectable.includes(item.field);
  const hasValue = typeof item.value === 'number' && Number.isFinite(item.value);
  const below = pos.breach && typeof rule?.danger_min === 'number' && item.value < rule.danger_min;
  const near = pos.kind !== 'none' && isNearLimit(item.value, rule);
  const sparkPoints = Array.isArray(item.spark) ? item.spark.filter((point) => point != null) : [];
  const typical = sparkPoints.reduce((sum, point) => sum + Math.abs(point), 0) / (sparkPoints.length || 1);
  return {
    ...item,
    rule,
    pos,
    selectable,
    selected: selectable && item.field === props.modelValue,
    number: numberText(item.value, item.field),
    showUnit: Boolean(item.unit) && hasValue,
    // undefined: the limits are not known (still loading or failed), which is not "tanpa baku mutu".
    limit: item.rule === undefined ? 'batas belum dimuat' : limitText(rule),
    // Said in words too, so the breach does not depend on colour.
    breachText: pos.breach ? (below ? 'di bawah baku mutu' : 'melewati baku mutu') : '',
    near,
    marker: pos.kind === 'range' && !pos.breach ? pos.end : (item.value < rule?.danger_min ? pos.start : pos.end),
    showSpark: sparkPoints.length > 1,
    // Moves smaller than a tenth of the usual value should not look like swings.
    sparkSpan: typical * 0.1,
  };
}));

function select(field) {
  if (field !== props.modelValue) emit('update:modelValue', field);
}

function cellAttrs(cell) {
  if (!cell.selectable) return {};
  return {
    type: 'button',
    'aria-pressed': cell.selected ? 'true' : 'false',
    ...(props.chartId ? { 'aria-controls': props.chartId } : {}),
    onClick: () => select(cell.field),
  };
}
</script>

<template>
  <!-- Two columns up to lg: with the sidebar open, md leaves about 500 px. -->
  <div class="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(auto-fit,minmax(10.5rem,1fr))] lg:gap-4" role="group" aria-label="Parameter saat ini">
    <component
      :is="cell.selectable ? 'button' : 'div'"
      v-for="cell in cells"
      :key="cell.field"
      v-bind="cellAttrs(cell)"
      class="flex min-w-0 flex-col rounded-xl border bg-white px-4 py-3.5 text-left"
      :class="cell.selectable
        ? ['cursor-pointer transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary', cell.selected ? 'border-primary shadow-[inset_0_0_0_1px_#0E7C86]' : 'border-[#DCE6E6] hover:border-[#A9C4C5]']
        : 'border-[#DCE6E6]'"
    >
      <span class="block text-[12.5px] text-muted">{{ cell.label }}</span>
      <span class="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[24px] font-bold leading-tight tracking-tight tabular-nums" :class="cell.pos.breach ? 'text-breach' : (stale ? 'text-muted' : 'text-ink')">
        <span>{{ cell.number }}</span>
        <small v-if="cell.showUnit" class="text-[13px] font-medium tracking-normal text-muted">{{ cell.unit }}</small>
        <span v-if="cell.breachText" class="sr-only">, {{ cell.breachText }}</span>
        <span v-else-if="cell.near" class="sr-only">, mendekati batas</span>
        <span v-if="stale" class="sr-only">, bacaan lama</span>
      </span>
      <span class="block text-xs" :class="cell.pos.breach ? 'font-semibold text-breach' : 'text-muted'">{{ cell.limit }}</span>
      <span v-if="cell.flagged" class="block text-xs text-muted">{{ cell.flagNote || 'data diragukan' }}</span>
      <!-- The bare track stays when there is nothing to judge, so the cards line up. -->
      <span class="relative mt-2.5 block h-1.5 rounded-full bg-[#E3E9EA]" aria-hidden="true">
        <template v-if="cell.pos.kind !== 'none'">
          <span
            class="absolute inset-y-0 rounded-full"
            :class="cell.pos.breach ? 'bg-breach' : (cell.near ? 'bg-gradient-to-r from-primary to-near' : 'bg-primary')"
            :style="{ left: `${cell.pos.start}%`, width: `${Math.max(cell.pos.end - cell.pos.start, 2)}%` }"
          ></span>
          <template v-if="cell.pos.kind === 'range'">
            <span v-for="at in [cell.pos.minAt, cell.pos.maxAt]" :key="at" class="absolute -inset-y-[3px] w-px bg-muted" :style="{ left: `${at}%` }"></span>
          </template>
          <span
            class="absolute top-1/2 h-2.5 w-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white"
            :class="cell.pos.breach ? 'bg-breach' : (cell.near ? 'bg-near' : 'bg-primary')"
            :style="{ left: `${Math.min(Math.max(cell.marker, 3), 97)}%` }"
          ></span>
        </template>
      </span>
      <span class="mt-2 block h-10 w-full" aria-hidden="true">
        <Sparkline v-if="cell.showSpark" :points="cell.spark" :min-span="cell.sparkSpan" :color="stale ? '#8FA0A3' : '#0E7C86'" />
      </span>
    </component>
  </div>
</template>
