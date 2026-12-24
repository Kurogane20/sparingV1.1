<script setup>
import { computed } from 'vue';
import DateRange from '@/Components/DateRange.vue';
import { MAX_DAYS, monthChoices, shiftMonth, wholeMonth } from '@/Utils/report.js';

// The period of a report: a month, with the one before and after one click away,
// or "Pilih tanggal" for a range of days. Lies inside a filter row.
const props = defineProps({
  view: { type: Object, required: true },     // parseView() of the page
  dates: { type: Object, required: true },    // {from, to}: the days shown now
  today: { type: String, required: true },    // on the site's clock
});
const emit = defineEmits(['change']);

const OWN_DATES = 'custom';
const custom = computed(() => Boolean(props.view.from));
const month = computed(() => (custom.value ? '' : wholeMonth(props.dates)));
const months = computed(() => monthChoices(props.today, month.value));
const newest = computed(() => month.value >= props.today.slice(0, 7));

const pick = (value) => emit('change', value === OWN_DATES
  // Starts from the days on screen, without the ones still to come.
  ? { month: '', from: props.dates.from, to: props.dates.to < props.today ? props.dates.to : props.today }
  : { month: value === props.today.slice(0, 7) ? '' : value, from: '', to: '' });

const STEP = 'flex min-h-[36px] w-9 shrink-0 items-center justify-center rounded-lg border border-[#DCE6E6] bg-white text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-40 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
</script>

<template>
  <div class="col-span-2 flex items-center gap-1.5">
    <button v-if="!custom" type="button" :class="STEP" aria-label="Bulan sebelumnya" @click="pick(shiftMonth(month, -1))">
      <i class="fas fa-chevron-left text-xs" aria-hidden="true"></i>
    </button>
    <select
      class="min-h-[36px] w-full min-w-0 rounded-lg border border-[#DCE6E6] bg-white px-2.5 text-base text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px] lg:w-auto"
      aria-label="Periode"
      :value="custom ? OWN_DATES : month"
      @change="pick($event.target.value)"
    >
      <option v-for="item in months" :key="item.key" :value="item.key">{{ item.label }}</option>
      <option :value="OWN_DATES">Pilih tanggal</option>
    </select>
    <button v-if="!custom" type="button" :class="STEP" aria-label="Bulan berikutnya" :disabled="newest" @click="pick(shiftMonth(month, 1))">
      <i class="fas fa-chevron-right text-xs" aria-hidden="true"></i>
    </button>
  </div>
  <DateRange v-if="custom" :dates="dates" :today="today" :max-days="MAX_DAYS" @change="(range) => emit('change', { month: '', ...range })" />
</template>
