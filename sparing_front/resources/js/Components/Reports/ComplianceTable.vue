<script setup>
import { computed } from 'vue';
import { countText, hasLimit, asRule } from '@/Utils/analytics.js';
import { columnUnit, limitText, valueText } from '@/Utils/history.js';
import { metPercent, metText } from '@/Utils/report.js';

// One row per parameter: on how many days its average kept the limit, a box per day,
// and the figures behind it.
const props = defineProps({
  quality: { type: Array, required: true }, // buildReport().quality
});

const VERDICTS = [
  ['met', 'memenuhi', 'bg-[#8CC4B8]'],
  ['outside', 'di luar baku mutu', 'bg-breach'],
  ['data', 'ada data, tanpa baku mutu', 'bg-[#B9D3DB]'],
  ['partial', 'kurang dari 20 jam, tidak dinilai', 'bg-white shadow-[inset_0_0_0_1px_#A9BDC0]'],
  ['none', 'tidak ada data', 'bg-[#E3E8E9]'],
  ['running', 'belum selesai', 'bg-[repeating-linear-gradient(135deg,#C7DADB_0_2px,#fff_2px_4px)]'],
];
const LOOK = Object.fromEntries(VERDICTS.map(([key, , look]) => [key, look]));
const WORDS = Object.fromEntries(VERDICTS.map(([key, words]) => [key, words]));

const rows = computed(() => props.quality.map((item) => ({
  field: item.field,
  label: item.label,
  unit: columnUnit(item.field),
  limit: limitText(asRule(item.figure)) || 'tanpa baku mutu',
  met: metText(item),
  percent: metPercent(item),
  outside: item.outside > 0,
  boxes: item.days.map((day) => ({
    key: day.key,
    look: LOOK[day.verdict] ?? '',
    title: day.verdict ? `${day.day}: ${WORDS[day.verdict]}${day.avg === null ? '' : `, rata-rata ${valueText(day.avg)}`}` : '',
  })),
  average: valueText(item.figure.avg),
  low: valueText(item.figure.min?.value),
  high: valueText(item.figure.max?.value),
  breach: hasLimit(item.figure) ? countText(item.figure.breach) : '—',
  hasBreach: hasLimit(item.figure) && item.figure.breach > 0,
})));
const seen = computed(() => new Set(props.quality.flatMap((item) => item.days.map((day) => day.verdict))));
const range = computed(() => {
  const days = props.quality[0]?.days ?? [];
  return days.length > 1 ? `, ${days[0].day} sampai ${days.at(-1).day}` : '';
});
const crowded = computed(() => (props.quality[0]?.days.length ?? 0) > 31);
const HEAD = 'px-2 py-2 text-right align-bottom text-xs font-semibold text-muted first:pl-4 last:pr-4 sm:px-3 sm:first:pl-5 sm:last:pr-5';
const CELL = 'px-2 py-3 text-right align-top tabular-nums first:pl-4 last:pr-4 sm:px-3 sm:first:pl-5 sm:last:pr-5';
</script>

<template>
  <div>
    <table class="w-full border-collapse text-[13px] text-ink">
      <thead class="bg-[#F4F8F8]">
        <tr>
          <th scope="col" :class="HEAD" class="!text-left">Parameter</th>
          <th scope="col" :class="HEAD" class="w-[48%] !text-left lg:w-[38%]">Hari yang memenuhi baku mutu</th>
          <th scope="col" :class="HEAD">Rata-rata</th>
          <th scope="col" :class="HEAD" class="hidden lg:table-cell">Terendah</th>
          <th scope="col" :class="HEAD" class="hidden lg:table-cell">Tertinggi</th>
          <th scope="col" :class="HEAD" class="hidden sm:table-cell">Bacaan di luar baku mutu</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.field" class="border-t border-line">
          <th scope="row" :class="CELL" class="!text-left font-normal">
            <span class="block text-[15px] font-bold">{{ row.label }}</span>
            <span class="block text-xs text-muted">{{ row.limit }}{{ row.unit ? ` ${row.unit}` : '' }}</span>
          </th>
          <td :class="CELL" class="!text-left">
            <span class="flex flex-wrap items-baseline gap-x-2">
              <span class="font-bold" :class="row.outside ? 'text-breach' : 'text-ink'">{{ row.met }}</span>
              <span v-if="row.percent" class="text-xs text-muted">{{ row.percent }}</span>
            </span>
            <!-- The table of days below says the same in numbers. -->
            <span class="mt-1.5 flex h-4 w-full" :class="crowded ? '' : 'gap-px sm:gap-[2px]'" aria-hidden="true">
              <span v-for="box in row.boxes" :key="box.key" class="h-full min-w-0 flex-1" :class="[box.look, crowded ? '' : 'rounded-[2px]']" :title="box.title"></span>
            </span>
          </td>
          <td :class="CELL">
            <span class="font-semibold">{{ row.average }}</span>
            <span class="block text-xs text-muted lg:hidden">{{ row.low }} – {{ row.high }}</span>
          </td>
          <td :class="CELL" class="hidden lg:table-cell">{{ row.low }}</td>
          <td :class="CELL" class="hidden lg:table-cell">{{ row.high }}</td>
          <td :class="[CELL, row.hasBreach ? 'font-semibold text-breach' : '']" class="hidden sm:table-cell">{{ row.breach }}</td>
        </tr>
      </tbody>
    </table>
    <p class="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-line px-4 py-2.5 text-[11.5px] text-muted sm:px-5">
      <span>Tiap kotak satu hari{{ range }}:</span>
      <span v-for="[key, words, look] in VERDICTS.filter(([verdict]) => seen.has(verdict))" :key="key" class="inline-flex items-center gap-1">
        <span class="h-2.5 w-2.5 rounded-[2px]" :class="look" aria-hidden="true"></span>{{ words }}
      </span>
    </p>
  </div>
</template>
