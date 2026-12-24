<script setup>
import { computed } from 'vue';
import {
  amountText, asRule, cellLevel, hasLimit, percentText, periodCells,
} from '@/Utils/analytics.js';
import { columnLabel, columnUnit, limitText, valueText } from '@/Utils/history.js';

// One card per parameter: its average over the period, how often it was outside
// the limit, and a strip with one box per day (per hour when the period is one
// day). A card picks the parameter shown below.
const props = defineProps({
  analysis: { type: Object, required: true },
  fields: { type: Array, required: true },
  modelValue: { type: String, default: '' },
  dates: { type: Object, required: true },
  timeZone: { type: String, required: true },
  step: { type: String, default: 'day' },
});
defineEmits(['update:modelValue']);

const LEVEL_CLASS = {
  future: 'bg-transparent',
  none: 'bg-[#E3E8E9]',
  data: 'bg-[#B9D3DB]',
  fine: 'bg-[#A9D0C8]',
  some: 'bg-breach-muted',
  many: 'bg-[#D9835F]',
  most: 'bg-breach',
};
const cards = computed(() => props.fields.map((field) => {
  const figure = props.analysis.fields[field];
  const judged = hasLimit(figure) && figure.count > 0;
  const cells = periodCells(props.analysis, field, props);
  return {
    field,
    label: columnLabel(field),
    unit: figure.count ? columnUnit(field) : '',
    average: valueText(figure.avg),
    limit: limitText(asRule(figure)) || 'tanpa baku mutu',
    breach: judged && figure.breach > 0,
    verdict: judged
      ? (figure.breach ? `${percentText(figure.breach, figure.count)} di luar baku mutu` : 'Selalu di dalam baku mutu') : '',
    volume: figure.volume_m3 > 0 ? `Total ${amountText(figure.volume_m3)} m³` : '',
    levels: cells.map((cell) => ({ key: cell.key, level: cellLevel(cell, hasLimit(figure)) })),
  };
}));
const levels = computed(() => new Set(cards.value.flatMap((card) => card.levels.map((cell) => cell.level))));
const LEGEND = [
  ['fine', 'di dalam baku mutu'], ['some', 'di luar < 10%'], ['many', '10–50%'], ['most', '> 50%'],
  ['data', 'ada data, tanpa baku mutu'], ['none', 'tidak ada data'],
];
</script>

<template>
  <div>
    <div class="grid grid-cols-2 gap-3 lg:grid-cols-[repeat(auto-fit,minmax(11.5rem,1fr))]" role="group" aria-label="Parameter">
      <button
        v-for="card in cards"
        :key="card.field"
        type="button"
        class="flex min-w-0 flex-col rounded-xl border bg-white px-3.5 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:px-4"
        :class="card.field === modelValue ? 'border-primary shadow-[inset_0_0_0_1px_#0E7C86]' : 'border-[#DCE6E6] hover:border-[#A9C4C5]'"
        :aria-pressed="card.field === modelValue ? 'true' : 'false'"
        @click="$emit('update:modelValue', card.field)"
      >
        <span class="block text-[12.5px] text-muted">{{ card.label }}, rata-rata</span>
        <span class="mt-0.5 flex flex-wrap items-baseline gap-x-1.5 text-[22px] font-bold leading-tight tracking-tight text-ink tabular-nums">
          <span>{{ card.average }}</span>
          <small v-if="card.unit" class="text-[13px] font-medium tracking-normal text-muted">{{ card.unit }}</small>
        </span>
        <span class="block text-xs text-muted">{{ card.limit }}</span>
        <span class="mb-2.5 mt-1.5 block text-xs" :class="card.breach ? 'font-semibold text-breach' : 'text-muted'">{{ card.verdict || card.volume }}</span>
        <!-- Said in words in the sentence and the table below. -->
        <span class="mt-auto flex h-3 w-full" :class="card.levels.length > 31 ? '' : 'gap-[2px]'" aria-hidden="true">
          <span v-for="cell in card.levels" :key="cell.key" class="h-full min-w-0 flex-1" :class="[LEVEL_CLASS[cell.level], card.levels.length > 31 ? '' : 'rounded-[2px]']"></span>
        </span>
      </button>
    </div>
    <p class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
      <span>Tiap kotak {{ step === 'day' ? 'satu hari' : 'satu jam' }}:</span>
      <span v-for="[level, words] in LEGEND.filter(([key]) => levels.has(key))" :key="level" class="inline-flex items-center gap-1">
        <span class="h-2.5 w-2.5 rounded-[2px]" :class="LEVEL_CLASS[level]" aria-hidden="true"></span>{{ words }}
      </span>
    </p>
  </div>
</template>
