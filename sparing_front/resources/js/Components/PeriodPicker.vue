<script setup>
import DateRange from '@/Components/DateRange.vue';
import { PERIODS } from '@/Utils/history.js';

// The period of a page: a button per choice and, for "Pilih tanggal", two dates.
// Lies inside a filter row (two columns on a phone, one line on a wide screen).
const props = defineProps({
  period: { type: String, required: true },   // key of PERIODS
  dates: { type: Object, required: true },    // {from, to}: the days shown now
  today: { type: String, required: true },    // on the site's clock
  maxDays: { type: Number, default: Infinity },
});
const emit = defineEmits(['change']);

function pick(period) {
  // "Pilih tanggal" starts from the days on screen, so nothing jumps.
  emit('change', period === 'custom' ? { period, ...props.dates } : { period, from: '', to: '' });
}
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
  <DateRange v-if="period === 'custom'" :dates="dates" :today="today" :max-days="maxDays" @change="(range) => emit('change', { period: 'custom', ...range })" />
</template>
