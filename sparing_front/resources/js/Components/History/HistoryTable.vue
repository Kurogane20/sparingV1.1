<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { cellTone, columnLabel, columnUnit, limitText, tableLines, valueText } from '@/Utils/history.js';

// The readings, newest first. A limit is written under its parameter's name; a
// value outside it is coloured and named in Keterangan, so colour is never the
// only sign. The heading stays in view while the page scrolls, unless the table is
// wider than the screen: then the table itself scrolls sideways, times pinned.
const props = defineProps({
  rows: { type: Array, default: () => [] },
  columns: { type: Array, default: () => [] },
  rules: { type: Object, default: () => ({}) },   // activeRules()
  interval: { type: String, default: 'raw' },
  timeZone: { type: String, default: 'Asia/Jakarta' },
  zone: { type: String, default: 'WIB' },
  gaps: { type: Boolean, default: true },
  label: { type: String, default: 'Riwayat data' },
  now: { type: Number, default: () => Date.now() },
});

const lines = computed(() => tableLines(props.rows, {
  interval: props.interval, timeZone: props.timeZone, rules: props.rules, gaps: props.gaps, now: props.now,
}));
const averaged = computed(() => props.interval !== 'raw');
const width = computed(() => props.columns.length + (averaged.value ? 3 : 2));
const count = new Intl.NumberFormat('id-ID');

const TONES = {
  breach: 'rounded bg-breach-soft px-1.5 py-0.5 -mx-1.5 font-bold text-breach',
  doubt: 'text-muted line-through decoration-[#8FA0A3]',
  off: 'text-muted',
  empty: 'text-muted',
};
const SPOKEN = { breach: ', di luar baku mutu', doubt: ', diragukan' };
const NOTE_TONES = { breach: 'font-semibold text-breach', doubt: 'text-[#8A5A00]', off: 'text-muted' };
const cells = (row) => props.columns.map((field) => {
  const tone = cellTone(row, field, props.rules);
  return { field, text: valueText(row[field]), look: TONES[tone] ?? '', spoken: SPOKEN[tone] ?? '' };
});
// On a narrow screen the marked value itself says "di luar baku mutu"; repeating it under
// every row of a long breach doubled the page. Said only when its column is hidden.
const notesBelow = (line) => line.notes.filter((note) => note.tone !== 'breach'
  || !props.columns.some((field) => cellTone(line.row, field, props.rules) === 'breach'));

const box = ref(null);
const table = ref(null);
const fits = ref(true);
let observer = null;
const measure = () => { if (box.value) fits.value = box.value.scrollWidth <= box.value.clientWidth + 1; };
onMounted(() => {
  measure();
  observer = new ResizeObserver(measure);
  observer.observe(box.value);
  observer.observe(table.value);
});
onUnmounted(() => observer?.disconnect());

const HEAD = 'bg-white px-1.5 py-2 align-top font-semibold text-ink sm:px-2 lg:px-3';
const PINNED = 'pl-4 sm:pl-5';
// Keterangan is hidden on a narrow screen: the column before it is the last one there.
const EDGE = '[&>*:nth-last-child(2)]:pr-4 lg:[&>*:nth-last-child(2)]:pr-3';
// The row's own line, unless words follow under it on a narrow screen.
const under = (line) => (notesBelow(line).length ? 'lg:border-b' : 'border-b');
</script>

<template>
  <div ref="box" :class="fits ? '' : 'overflow-x-auto'" :tabindex="fits ? undefined : 0" :role="fits ? undefined : 'region'" :aria-label="fits ? undefined : label">
    <table ref="table" class="w-full border-separate border-spacing-0 text-[13px]">
      <caption class="sr-only">{{ label }}</caption>
      <thead :class="fits ? 'sticky top-12 z-10 md:-top-6' : ''">
        <!-- top: under the utility strip on a phone; from md up <main> scrolls and its padding counts. -->
        <tr class="bg-white [&>th]:border-b [&>th]:border-line" :class="EDGE">
          <th scope="col" class="text-left" :class="[HEAD, PINNED, fits ? '' : 'sticky left-0 z-10']">
            {{ interval === 'daily' ? 'Tanggal' : 'Jam' }}
            <span class="block text-[11px] font-normal text-muted">{{ zone }}</span>
          </th>
          <th v-for="field in columns" :key="field" scope="col" class="whitespace-nowrap text-right" :class="HEAD">
            {{ columnLabel(field) }}
            <!-- Beside the name; under it on a phone, where width is scarce. -->
            <span class="block text-[11px] font-normal text-muted" :class="columnUnit(field) ? 'sm:inline' : 'sm:hidden'">{{ columnUnit(field) || '\u00a0' }}</span>
            <span class="block text-[11px] font-normal text-muted">{{ limitText(rules[field]) || '\u00a0' }}</span>
          </th>
          <th v-if="averaged" scope="col" class="whitespace-nowrap text-right" :class="HEAD">Bacaan</th>
          <th scope="col" class="hidden w-[32%] min-w-[11rem] text-left lg:table-cell lg:pl-8" :class="HEAD">Keterangan</th>
        </tr>
      </thead>
      <tbody>
        <template v-for="line in lines" :key="line.key">
          <tr v-if="line.type === 'day'">
            <th :colspan="width" scope="rowgroup" class="border-b border-line bg-[#F7FAFA] py-1.5 text-left text-[12.5px] font-semibold text-muted" :class="PINNED">
              <span class="sticky left-4 sm:left-5">{{ line.text }}</span>
            </th>
          </tr>
          <tr v-else-if="line.type === 'gap'">
            <td :colspan="width" class="border-b border-line bg-[#FCF8EF] py-1.5 text-xs font-semibold text-[#8A5A00]" :class="PINNED">
              <span class="sticky left-4 sm:left-5">{{ line.text }}</span>
            </td>
          </tr>
          <template v-else>
            <tr class="group" :class="EDGE">
              <td class="whitespace-nowrap border-line bg-white py-2 pr-2 tabular-nums text-ink group-hover:bg-[#F7FAFA]" :class="[PINNED, fits ? '' : 'sticky left-0 z-[1]', under(line)]">{{ line.time }}</td>
              <td v-for="cell in cells(line.row)" :key="cell.field" class="whitespace-nowrap border-line px-1.5 py-2 text-right tabular-nums text-ink group-hover:bg-[#F7FAFA] sm:px-2 lg:px-3" :class="under(line)">
                <span :class="cell.look">{{ cell.text }}</span><span v-if="cell.spoken" class="sr-only">{{ cell.spoken }}</span>
              </td>
              <td v-if="averaged" class="border-line px-1.5 py-2 text-right tabular-nums text-muted group-hover:bg-[#F7FAFA] sm:px-2 lg:px-3" :class="under(line)">{{ count.format(line.row.count ?? 0) }}</td>
              <td class="hidden border-b border-line px-3 py-2 pl-8 group-hover:bg-[#F7FAFA] lg:table-cell">
                <span v-for="note in line.notes" :key="note.text" class="mr-3" :class="NOTE_TONES[note.tone]">{{ note.text }}</span>
              </td>
            </tr>
            <!-- On a narrow screen the words go under the values instead of in a column. -->
            <tr v-if="notesBelow(line).length" class="lg:hidden">
              <td :colspan="width" class="border-b border-line pb-2 text-xs" :class="PINNED">
                <span class="sticky left-4 sm:left-5"><span v-for="note in notesBelow(line)" :key="note.text" class="mr-3" :class="NOTE_TONES[note.tone]">{{ note.text }}</span></span>
              </td>
            </tr>
          </template>
        </template>
      </tbody>
    </table>
  </div>
</template>
