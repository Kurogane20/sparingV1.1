<script setup>
import { computed, ref, watch } from 'vue';
import { dayCount, isRange } from '@/Utils/history.js';

// Two dates in a filter row. They are being typed in, so they apply only once
// they make a range that is not too long.
const props = defineProps({
  dates: { type: Object, required: true },    // {from, to}: the days shown now
  today: { type: String, required: true },    // on the site's clock
  maxDays: { type: Number, default: Infinity },
});
const emit = defineEmits(['change']);

const from = ref(props.dates.from);
const to = ref(props.dates.to);
watch(() => props.dates, (dates) => { from.value = dates.from; to.value = dates.to; });
const problem = computed(() => {
  if (!from.value || !to.value) return '';
  if (from.value > to.value) return 'Tanggal mulai harus sebelum tanggal selesai.';
  return dayCount({ from: from.value, to: to.value }) > props.maxDays ? `Periode paling lama ${props.maxDays} hari.` : '';
});
function apply() {
  if (isRange(from.value, to.value) && !problem.value) emit('change', { from: from.value, to: to.value });
}

const FIELD = 'min-h-[36px] w-full min-w-0 rounded-lg border border-[#DCE6E6] bg-white px-2.5 text-base text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px] lg:w-auto';
</script>

<template>
  <div class="col-span-2 flex items-center gap-1.5">
    <input v-model="from" type="date" :class="FIELD" aria-label="Dari tanggal" min="2020-01-01" :max="today" @change="apply">
    <span class="text-[13px] text-muted" aria-hidden="true">–</span>
    <input v-model="to" type="date" :class="FIELD" aria-label="Sampai tanggal" min="2020-01-01" :max="today" @change="apply">
  </div>
  <p v-if="problem" class="order-last col-span-2 text-[13px] font-semibold text-breach lg:w-full" role="alert">{{ problem }}</p>
</template>
