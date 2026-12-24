<script setup>
import { computed } from 'vue';
import { formatMeasurement } from '@/Utils/dashboardTimeseries.js';

const props = defineProps({
  state: { type: String, default: 'idle' },
  message: { type: String, default: '' },
  partialReasons: { type: Array, default: () => [] },
  availability: { type: Number, default: undefined },
  // Off for the second chart of a page so the notice appears once.
  showPartialNotice: { type: Boolean, default: true },
});

const emit = defineEmits(['retry']);

// What makes the data itself incomplete …
const DATA_REASONS = {
  missing_intervals: 'Ada bacaan yang hilang, garisnya terputus di bagian itu.',
  stale_tail: 'Logger belum mengirim data terbaru.',
  field_missing: 'Salah satu parameter tidak punya data.',
};
// … and what only shortens the list of events beside the chart.
const EVENT_REASONS = {
  events_truncated: 'Kejadiannya terlalu banyak, jadi hanya sebagian yang tampil.',
  event_derivation_failed: 'Sebagian catatan kejadian tidak bisa dihitung.',
};
const codes = computed(() => props.partialReasons.map((reason) => (typeof reason === 'string' ? reason : reason?.code)));
const reasonTexts = (copy) => codes.value.map((code) => copy[code]).filter(Boolean);
// A reason this version does not know still means the data is incomplete.
const onlyEvents = computed(() => codes.value.length > 0 && codes.value.every((code) => code in EVENT_REASONS));
const partialText = computed(() => [...new Set([...reasonTexts(DATA_REASONS), ...reasonTexts(EVENT_REASONS)])].join(' '));
const partialHeading = computed(() => {
  if (onlyEvents.value) return '';
  return Number.isFinite(props.availability) && props.availability < 100
    ? `Data periode ini ${formatMeasurement(props.availability)}% lengkap.`
    : 'Data periode ini tidak lengkap.';
});
const isContentState = computed(() => ['ready', 'partial', 'stale'].includes(props.state));
const retryMessage = computed(() => props.message || 'Silakan coba memuat data kembali.');
function retry() { emit('retry'); }
</script>

<template>
  <section class="chart-container min-h-[200px] min-w-0 max-w-full" :aria-busy="state === 'loading' ? 'true' : undefined">
    <div v-if="state === 'loading'" class="flex min-h-[200px] flex-col justify-center gap-3 p-5" aria-live="polite">
      <div class="skeleton h-4 w-2/5 motion-reduce:animate-none"></div>
      <div class="skeleton h-28 w-full motion-reduce:animate-none"></div>
      <p class="text-sm text-slate-500">Memuat data pemantauan…</p>
    </div>

    <div v-else-if="state === 'empty'" class="flex min-h-[200px] flex-col items-center justify-center p-5 text-center">
      <span aria-hidden="true" class="text-lg text-teal-700">○</span>
      <p class="mt-2 text-sm font-semibold text-slate-700">Tidak ada data pada periode ini</p>
      <p class="mt-1 text-sm text-slate-500">Pilih periode lain atau periksa koneksi perangkat.</p>
    </div>

    <div v-else-if="state === 'error'" class="flex min-h-[200px] flex-col items-center justify-center p-5 text-center" role="alert">
      <span aria-hidden="true" class="text-lg text-red-700">▲</span>
      <p class="mt-2 text-sm font-semibold text-slate-800">Data gagal dimuat</p>
      <p class="mt-1 max-w-md text-sm text-slate-600">{{ retryMessage }}</p>
      <button type="button" class="btn-secondary mt-4 px-4 py-2 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700" @click="retry">Coba Lagi</button>
    </div>

    <template v-else>
      <p v-if="state === 'partial' && showPartialNotice" class="mb-4 flex items-baseline gap-2 rounded-lg bg-amber-50 px-3 py-2 text-[13px] text-amber-900" aria-live="polite">
        <i class="fas text-xs" :class="onlyEvents ? 'fa-circle-info' : 'fa-triangle-exclamation'" aria-hidden="true"></i>
        <span><strong v-if="partialHeading" class="font-semibold">{{ partialHeading }}</strong> {{ partialText }}</span>
      </p>

      <div v-if="state === 'stale'" class="mb-3 flex flex-wrap items-center gap-2 rounded-md border border-slate-300 bg-slate-50 px-3 py-2 text-sm text-slate-700" aria-live="polite">
        <span aria-hidden="true">◇</span>
        <span class="font-semibold">Pembaruan gagal — menampilkan data terakhir</span>
        <span v-if="message" class="text-slate-600">{{ message }}</span>
        <button type="button" class="btn-secondary ml-auto px-3 py-1.5 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-teal-700" @click="retry">Coba Lagi</button>
      </div>

      <slot v-if="isContentState || state === 'idle'"></slot>
    </template>
  </section>
</template>
