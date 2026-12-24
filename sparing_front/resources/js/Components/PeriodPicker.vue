<script setup>
import { computed, ref, watch } from 'vue';
import { PERIODS, dayCount, isRange } from '@/Utils/history.js';

// The period of a page: a button per choice and, for "Pilih tanggal", two dates.
// Lies inside a filter row (two columns on a phone, one line on a wide screen).
const props = defineProps({
  period: { type: String, required: true },   // key of PERIODS
  dates: { type: Object, required: true },    // {from, to}: the days shown now
  today: { type: String, required: true },    // on the site's clock
  maxDays: { type: Number, default: Infinity },
});
const emit = defineEmits(['change']);

// Two date fields are being typed in: they apply only once they make a range.
const from = ref(props.dates.from);
const to = ref(props.dates.to);
watch(() => props.dates, (dates) => { from.value = dates.from; to.value = dates.to; });
const problem = computed(() => {
  if (!from.value || !to.value) return '';
  if (from.value > to.value) return 'Tanggal mulai harus sebelum tanggal selesai.';
  return dayCount({ from: from.value, to: to.value }) > props.maxDays ? `Periode paling lama ${props.maxDays} hari.` : '';
});
function applyDates() {
  if (isRange(from.value, to.value) && !problem.value) emit('change', { period: 'custom', from: from.value, to: to.value });
}
function pick(period) {
  // "Pilih tanggal" starts from the days on screen, so nothing jumps.
  emit('change', period === 'custom' ? { period, ...props.dates } : { period, from: '', to: '' });
}

const FIELD = 'min-h-[36px] w-full min-w-0 rounded-lg border border-[#DCE6E6] bg-white px-2.5 text-base text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px] lg:w-auto';
</script>

<template>
  <div class="col-span-2 flex gap-1" role="group" aria-label="Periode">
    <button
      v-for="item in PERIODS"
      :key="item.key"
      type="button"
      class="min-h-[36px] flex-auto whitespace-nowrap rounded-lg border px-2 text-[12.5px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:flex-none sm:px-3"
      :class="period === item.key ? 'border-[#14706F] bg-[#14706F] text-white' : 'border-[#DCE6E6] bg-white text-muted hover:border-primary hover:bg-[#F2F8F8]'"
      :aria-pressed="period === item.key ? 'true' : 'false'"
      @click="pick(item.key)"
    >{{ item.label }}</button>
  </div>
  <div v-if="period === 'custom'" class="col-span-2 flex items-center gap-1.5">
    <input v-model="from" type="date" :class="FIELD" aria-label="Dari tanggal" min="2020-01-01" :max="today" @change="applyDates">
    <span class="text-[13px] text-muted" aria-hidden="true">–</span>
    <input v-model="to" type="date" :class="FIELD" aria-label="Sampai tanggal" min="2020-01-01" :max="today" @change="applyDates">
  </div>
  <p v-if="problem" class="order-last col-span-2 text-[13px] font-semibold text-breach lg:w-full" role="alert">{{ problem }}</p>
</template>
