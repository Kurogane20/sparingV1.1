<script setup>
import { computed, ref, watch } from 'vue';
import ColumnPicker from '@/Components/History/ColumnPicker.vue';
import { INTERVALS, PERIODS, isRange, kindTabs } from '@/Utils/history.js';

// The top of the Riwayat Data card: how many rows of each kind the period holds
// (each a button that lists them), then site, period and what to show. A choice
// applies at once.
const props = defineProps({
  view: { type: Object, required: true },       // parseView()
  site: { type: String, default: '' },          // the site shown (the first one when the URL names none)
  sites: { type: Array, default: () => [] },
  dates: { type: Object, required: true },      // periodDates(): the days shown now
  today: { type: String, required: true },      // on the site's clock
  counts: { type: Object, default: null },      // {all, breach, flagged, status}
  choices: { type: Array, default: () => [] },
  columns: { type: Array, default: () => [] },
});
const emit = defineEmits(['change']);

const number = new Intl.NumberFormat('id-ID');
const tabs = computed(() => kindTabs(props.view.interval).map((tab) => {
  const count = props.counts?.[tab.key || 'all'];
  return { ...tab, count: typeof count === 'number' ? number.format(count) : '–' };
}));

// Two date fields are being typed in: they apply only once they make a range.
const from = ref(props.dates.from);
const to = ref(props.dates.to);
watch(() => props.dates, (dates) => { from.value = dates.from; to.value = dates.to; });
const wrongOrder = computed(() => Boolean(from.value && to.value && from.value > to.value));
function applyDates() {
  if (isRange(from.value, to.value)) emit('change', { period: 'custom', from: from.value, to: to.value });
}
function pickPeriod(period) {
  // "Pilih tanggal" starts from the days on screen, so nothing jumps.
  emit('change', period === 'custom' ? { period, ...props.dates } : { period, from: '', to: '' });
}

const FIELD = 'min-h-[36px] w-full min-w-0 rounded-lg border border-[#DCE6E6] bg-white px-2.5 text-base text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px]';
</script>

<template>
  <div>
    <div class="grid grid-cols-2 border-b border-line px-2 lg:flex" role="group" aria-label="Jenis baris">
      <button
        v-for="tab in tabs"
        :key="tab.key"
        type="button"
        class="flex flex-col justify-start border-b-2 px-3 pb-2 pt-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary lg:min-w-[10rem]"
        :class="view.only === tab.key ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'"
        :aria-pressed="view.only === tab.key ? 'true' : 'false'"
        @click="emit('change', { only: tab.key })"
      >
        <span class="block text-[19px] font-bold leading-tight tabular-nums" :class="view.only === tab.key ? '' : 'text-ink'">{{ tab.count }}</span>
        <span class="block text-xs font-semibold">{{ tab.label }}</span>
      </button>
    </div>
    <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-2 px-4 py-3 sm:px-5 lg:flex lg:flex-wrap lg:items-center">
      <select
        :class="FIELD"
        class="col-span-2 lg:w-auto lg:max-w-[16rem]"
        aria-label="Lokasi"
        :value="site"
        @change="emit('change', { site: $event.target.value, cols: [] })"
      >
        <option v-for="item in sites" :key="item.uid" :value="item.uid">{{ item.name }}</option>
      </select>
      <div class="col-span-2 flex gap-1" role="group" aria-label="Periode">
        <button
          v-for="period in PERIODS"
          :key="period.key"
          type="button"
          class="min-h-[36px] flex-auto whitespace-nowrap rounded-lg border px-2 text-[12.5px] font-semibold transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary sm:flex-none sm:px-3"
          :class="view.period === period.key ? 'border-[#14706F] bg-[#14706F] text-white' : 'border-[#DCE6E6] bg-white text-muted hover:border-primary hover:bg-[#F2F8F8]'"
          :aria-pressed="view.period === period.key ? 'true' : 'false'"
          @click="pickPeriod(period.key)"
        >{{ period.label }}</button>
      </div>
      <div v-if="view.period === 'custom'" class="col-span-2 flex items-center gap-1.5">
        <input v-model="from" type="date" :class="FIELD" class="lg:w-auto" aria-label="Dari tanggal" min="2020-01-01" :max="today" @change="applyDates">
        <span class="text-[13px] text-muted" aria-hidden="true">–</span>
        <input v-model="to" type="date" :class="FIELD" class="lg:w-auto" aria-label="Sampai tanggal" min="2020-01-01" :max="today" @change="applyDates">
      </div>
      <select
        :class="FIELD"
        class="lg:w-auto"
        aria-label="Isi tabel"
        :value="view.interval"
        @change="emit('change', { interval: $event.target.value })"
      >
        <option v-for="item in INTERVALS" :key="item.key" :value="item.key">{{ item.label }}</option>
      </select>
      <ColumnPicker :choices="choices" :model-value="columns" @update:model-value="(cols) => emit('change', { cols })" />
      <p v-if="wrongOrder" class="col-span-2 text-[13px] font-semibold text-breach" role="alert">Tanggal mulai harus sebelum tanggal selesai.</p>
    </div>
  </div>
</template>
