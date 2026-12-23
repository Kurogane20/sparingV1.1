<script setup>
// The last 30 days of one logger, one cell per local day (oldest left).
defineProps({
  cells: { type: Array, default: () => [] }, // from dayStrip()
  label: { type: String, default: 'Gangguan 30 hari terakhir' },
  large: { type: Boolean, default: false },  // the panel's Riwayat tab
});
const LEVEL_CLASS = {
  before: 'border border-dashed border-[#A9C4C5] bg-transparent',
  unknown: 'bg-[#E3E8E9]', // the history could not be loaded
  none: 'bg-[#CFE3DF]',
  short: 'bg-breach-muted',
  long: 'bg-[#D9835F]',
  full: 'bg-breach',
};
</script>

<template>
  <ol class="flex w-full gap-[2px]" :class="large ? 'h-5' : 'h-3 max-w-[22rem]'" :aria-label="label">
    <!-- relative: the sr-only text is absolutely positioned and must stay in the scroll area. -->
    <li v-for="cell in cells" :key="cell.date" class="relative h-full min-w-0 flex-1 rounded-[2px]" :class="LEVEL_CLASS[cell.level]">
      <!-- The tooltip is for the mouse; screen readers get the sr-only text once. -->
      <span class="block h-full w-full" :title="cell.text" aria-hidden="true"></span>
      <span class="sr-only">{{ cell.text }}</span>
    </li>
  </ol>
</template>
