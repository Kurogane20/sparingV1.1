<script setup>
import { computed } from 'vue';
import { amountText, countText, hasLimit, percentText } from '@/Utils/analytics.js';
import { valueText } from '@/Utils/history.js';

// The chart in numbers: one row per day (per hour when the period is one day),
// newest first. A day opens its own readings in Riwayat Data.
const props = defineProps({
  cells: { type: Array, required: true }, // periodCells()
  figure: { type: Object, required: true },
  site: { type: String, required: true },
  step: { type: String, default: 'day' },
  label: { type: String, required: true },
});
const judged = computed(() => hasLimit(props.figure));
const volume = computed(() => props.figure.volume_m3 != null);
const rows = computed(() => props.cells.filter((cell) => !cell.future).reverse().map((cell) => ({
  ...cell,
  complete: cell.expected > 0 ? percentText(cell.received, cell.expected) : '—',
  // Half an hour of readings can still be on its way; a day missing a tenth is worth a look.
  patchy: !cell.running && cell.expected > 0 && cell.received < cell.expected * 0.9,
  link: {
    path: '/history',
    query: { site: props.site, period: 'custom', from: cell.date, to: cell.date, ...(cell.breach ? { only: 'breach' } : {}) },
  },
})));
const HEAD = 'px-2 py-2 text-right align-bottom text-xs font-semibold text-muted first:pl-4 last:pr-4 sm:px-3 sm:first:pl-5 sm:last:pr-5';
const CELL = 'px-2 py-2 text-right tabular-nums first:pl-4 last:pr-4 sm:px-3 sm:first:pl-5 sm:last:pr-5';
</script>

<template>
  <!-- Where columns do not fit, the lowest and highest share a cell with the average,
       and a phone says "data masuk" only of a day that misses some.
       relative: the sr-only text is absolutely positioned and must stay in the scroll area. -->
  <div class="relative max-h-[26rem] overflow-auto" tabindex="0" role="region" :aria-label="label">
    <table class="w-full border-collapse text-[13px] text-ink">
      <thead class="sticky top-0 z-10 bg-[#F4F8F8]">
        <tr>
          <th scope="col" :class="HEAD" class="!text-left">{{ step === 'day' ? 'Hari' : 'Jam' }}</th>
          <th scope="col" :class="HEAD">Rata-rata</th>
          <th scope="col" :class="HEAD" class="hidden lg:table-cell">Terendah</th>
          <th scope="col" :class="HEAD" class="hidden lg:table-cell">Tertinggi</th>
          <th v-if="judged" scope="col" :class="HEAD">Di luar baku mutu</th>
          <th v-if="volume" scope="col" :class="HEAD">Volume (m³)</th>
          <th scope="col" :class="HEAD" class="hidden sm:table-cell">Data masuk</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="row in rows" :key="row.key" class="border-t border-line">
          <th scope="row" :class="CELL" class="!text-left font-normal">
            <router-link v-if="step === 'day' && row.received" :to="row.link" class="whitespace-nowrap font-semibold text-primary hover:underline">{{ row.short }}</router-link>
            <span v-else class="whitespace-nowrap">{{ step === 'day' ? row.short : row.hours }}</span>
            <span v-if="row.running" class="block text-xs text-muted">belum selesai</span>
            <span v-else-if="row.patchy && row.received" class="block text-xs text-breach sm:hidden">data masuk {{ row.complete }}</span>
          </th>
          <template v-if="row.count">
            <td :class="CELL">
              {{ valueText(row.avg) }}
              <span class="block text-xs text-muted lg:hidden">{{ valueText(row.min) }} – {{ valueText(row.max) }}</span>
            </td>
            <td :class="CELL" class="hidden lg:table-cell">{{ valueText(row.min) }}</td>
            <td :class="CELL" class="hidden lg:table-cell">{{ valueText(row.max) }}</td>
            <td v-if="judged" :class="CELL">
              <span v-if="row.breach" class="inline-block rounded bg-breach-soft px-1.5 py-0.5 font-semibold text-breach">{{ countText(row.breach) }}<span class="sr-only"> bacaan</span> ({{ percentText(row.breach, row.count) }})</span>
              <template v-else>0</template>
            </td>
          </template>
          <template v-else>
            <td :class="CELL" class="text-muted">{{ row.received ? '—' : 'Tidak ada data' }}</td>
            <td :class="CELL" class="hidden lg:table-cell"></td>
            <td :class="CELL" class="hidden lg:table-cell"></td>
            <td v-if="judged" :class="CELL"></td>
          </template>
          <td v-if="volume" :class="CELL">{{ row.volume == null ? '—' : amountText(row.volume) }}</td>
          <td :class="[CELL, row.patchy ? 'font-semibold text-breach' : '']" class="hidden sm:table-cell">{{ row.complete }}</td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
