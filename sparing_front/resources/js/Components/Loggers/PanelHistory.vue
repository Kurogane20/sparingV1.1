<script setup>
import { computed, ref } from 'vue';
import DayStrip from '@/Components/Loggers/DayStrip.vue';
import StripLegend from '@/Components/Loggers/StripLegend.vue';
import {
  KIND_LABELS, compactRange, dayStrip, durationText, historySummary, historyText, recoveryText,
} from '@/Utils/loggerDiagnosis.js';

// Riwayat tab (spec Bagian 4): 30 days of disruptions, newest first.
const props = defineProps({
  incidents: { type: Array, default: () => [] }, // this site's /logger/incidents rows, newest first
  timeZone: { type: String, default: 'Asia/Jakarta' },
  createdAt: { type: String, default: null },
  siteName: { type: String, default: '' },
  failed: { type: Boolean, default: false },     // /logger/incidents could not be loaded
  now: { type: Number, default: () => Date.now() },
});
defineEmits(['retry']);

const SHOWN = 4;
const showAll = ref(false);
const opts = computed(() => ({ timeZone: props.timeZone, now: props.now }));
const cells = computed(() => dayStrip(props.incidents, { ...opts.value, createdAt: props.createdAt }));
const axis = computed(() => [cells.value[0]?.label ?? '', cells.value[15]?.label ?? '', 'hari ini']);
const summary = computed(() => historyText(historySummary(props.incidents, { now: props.now })));
const items = computed(() => props.incidents.map((incident) => ({
  id: incident.id,
  label: KIND_LABELS[incident.kind] ?? incident.kind,
  range: [
    compactRange(incident.started_at, incident.ended_at, opts.value),
    incident.duration_min == null ? '' : durationText(incident.duration_min),
  ].filter(Boolean).join(' · '),
  // Joined here: a space before a v-if'd node is dropped by the template compiler.
  text: [
    incident.cause_detail || (incident.ended_at ? 'Penyebab sedang disimpulkan.' : 'Masih berlangsung.'),
    recoveryText(incident),
  ].filter(Boolean).join(' '),
})));
const visible = computed(() => (showAll.value ? items.value : items.value.slice(0, SHOWN)));
</script>

<template>
  <div class="space-y-4 text-[13px]">
    <p v-if="failed" class="rounded-lg border border-line bg-[#F3F7F7] px-3 py-2.5 text-muted">
      Riwayat tidak dapat dimuat.
      <button type="button" class="ml-1 font-semibold text-primary hover:underline" @click="$emit('retry')">Coba lagi</button>
    </p>
    <template v-else>
      <p class="font-semibold text-ink">{{ summary }}</p>
      <div>
        <DayStrip :cells="cells" large :label="`Gangguan 30 hari terakhir — ${siteName}`" />
        <p class="mt-1 flex justify-between text-[11px] text-muted" aria-hidden="true">
          <span v-for="(mark, i) in axis" :key="i">{{ mark }}</span>
        </p>
        <StripLegend class="mt-2" :before="cells[0]?.level === 'before'" />
      </div>
      <ul v-if="items.length" class="divide-y divide-line">
        <li v-for="item in visible" :key="item.id" class="py-2">
          <div class="flex flex-wrap items-baseline justify-between gap-x-3">
            <span class="font-semibold text-ink">{{ item.label }}</span>
            <span class="text-xs tabular-nums text-muted">{{ item.range }}</span>
          </div>
          <p class="text-ink">{{ item.text }}</p>
        </li>
      </ul>
      <button
        v-if="!showAll && items.length > SHOWN"
        type="button"
        class="font-semibold text-primary hover:underline"
        @click="showAll = true"
      >Tampilkan semua ({{ items.length }})</button>
    </template>
  </div>
</template>
