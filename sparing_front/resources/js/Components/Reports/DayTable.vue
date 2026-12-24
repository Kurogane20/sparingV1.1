<script setup>
import { computed } from 'vue';
import { amountText } from '@/Utils/analytics.js';
import { columnLabel, valueText } from '@/Utils/history.js';
import { MIN_HOURS, dayRows } from '@/Utils/report.js';

// The report per calendar day, first day on top as on paper: averages, discharge,
// loads, and how many hours hold data. A day opens its readings in Riwayat Data.
const props = defineProps({
  report: { type: Object, required: true }, // buildReport()
  site: { type: String, required: true },
});
const fields = computed(() => props.report.quality.map((item) => item.field));
const rows = computed(() => dayRows(props.report.days).map((day) => ({
  ...day,
  link: { path: '/history', query: { site: props.site, period: 'custom', from: day.date, to: day.date } },
  unjudged: !day.running && !day.judged && day.received > 0,
})));
const amount = (value) => (value == null ? '—' : amountText(value));
const HEAD = 'px-2 py-2 text-right align-bottom text-xs font-semibold text-muted first:pl-4 last:pr-4 sm:px-3 sm:first:pl-5 sm:last:pr-5';
const CELL = 'px-2 py-2 text-right tabular-nums first:pl-4 last:pr-4 sm:px-3 sm:first:pl-5 sm:last:pr-5';
</script>

<template>
  <!-- relative: the sr-only text is absolutely positioned and must stay in the scroll area. -->
  <div class="relative max-h-[30rem] overflow-auto" tabindex="0" role="region" aria-label="Rata-rata per hari">
    <table class="w-full border-collapse text-[13px] text-ink">
      <thead class="sticky top-0 z-10 bg-[#F4F8F8]">
        <tr>
          <th scope="col" :class="HEAD" class="!text-left">Hari</th>
          <th v-for="field in fields" :key="field" scope="col" :class="HEAD">{{ columnLabel(field) }}</th>
          <th v-if="report.flow" scope="col" :class="HEAD" class="hidden sm:table-cell">Debit (m³)</th>
          <th v-for="field in report.loadFields" :key="`load-${field}`" scope="col" :class="HEAD" class="hidden lg:table-cell">Beban {{ columnLabel(field) }} (kg)</th>
          <th scope="col" :class="HEAD" class="hidden sm:table-cell">Jam terisi</th>
        </tr>
      </thead>
      <tbody>
        <tr v-for="day in rows" :key="day.date" class="border-t border-line">
          <th scope="row" :class="CELL" class="!text-left font-normal">
            <router-link v-if="day.received" :to="day.link" class="whitespace-nowrap font-semibold text-primary hover:underline">{{ day.short }}</router-link>
            <span v-else class="whitespace-nowrap">{{ day.short }}</span>
            <span v-if="day.running" class="block text-xs text-muted">belum selesai</span>
            <span v-else-if="day.unjudged" class="block text-xs text-muted"><span class="sm:hidden">{{ day.filled }} jam, </span>tidak dinilai</span>
          </th>
          <template v-if="day.received">
            <td v-for="field in fields" :key="field" :class="[CELL, day.judged ? '' : 'text-muted']">
              <span v-if="day.values[field].verdict === 'outside'" class="inline-block rounded bg-breach-soft px-1.5 py-0.5 font-semibold text-breach">{{ valueText(day.values[field].avg) }}<span class="sr-only"> di luar baku mutu</span></span>
              <template v-else>{{ valueText(day.values[field].avg) }}</template>
            </td>
            <td v-if="report.flow" :class="CELL" class="hidden sm:table-cell">{{ amount(day.volume) }}</td>
            <td v-for="field in report.loadFields" :key="`load-${field}`" :class="CELL" class="hidden lg:table-cell">{{ amount(day.loads[field]) }}</td>
          </template>
          <template v-else>
            <td :colspan="fields.length" :class="CELL" class="text-muted">Tidak ada data{{ day.count > 1 ? ` selama ${day.count} hari` : '' }}</td>
            <td v-if="report.flow" :class="CELL" class="hidden sm:table-cell"></td>
            <td v-if="report.loadFields.length" :colspan="report.loadFields.length" :class="CELL" class="hidden lg:table-cell"></td>
          </template>
          <td :class="[CELL, !day.running && day.filled < MIN_HOURS ? 'font-semibold text-breach' : '']" class="hidden sm:table-cell">{{ day.filled }}<span class="font-normal text-muted">/24</span></td>
        </tr>
      </tbody>
    </table>
  </div>
</template>
