<script setup>
import { computed } from 'vue';
import { FIELD_LABELS, localDateISO, readingText } from '@/Utils/dashboardStatus.js';
import { formatDashboardTimestamp } from '@/Utils/dashboardTimeseries.js';
import { getSensorUnit, parseUTC } from '@/Utils/helpers';

// Each sensor of the site: is it working, what to do if not, and its last
// value. The API words the condition; those that need a look come first.
const props = defineProps({
  condition: { type: Object, default: null }, // /sites/{uid}/sensor-condition; null = not loaded yet
  failed: { type: Boolean, default: false },
  siteUid: { type: String, default: '' },
  timezone: { type: String, default: 'Asia/Jakarta' },
  now: { type: Number, default: () => Date.now() },
});

const TONE = { problem: 'text-breach', ok: 'text-ok', idle: 'text-ink', unknown: 'text-muted' };
const when = (ts) => {
  const at = parseUTC(ts);
  const sameDay = localDateISO(props.timezone, at) === localDateISO(props.timezone, new Date(props.now));
  return formatDashboardTimestamp(at, props.timezone, sameDay);
};
const sensors = computed(() => props.condition?.sensors ?? []);
const fitted = computed(() => sensors.value.filter((sensor) => sensor.state !== 'not_installed').map((sensor) => ({
  ...sensor,
  label: FIELD_LABELS[sensor.field] ?? sensor.field,
  tone: TONE[sensor.state] ?? TONE.unknown,
  // getSensorUnit('ph') is 'pH'; the row already says it.
  reading: sensor.value == null ? '—' : `${readingText(sensor.value, sensor.field)} ${sensor.field === 'ph' ? '' : getSensorUnit(sensor.field)}`.trim(),
  at: sensor.ts ? when(sensor.ts) : '',
})));
const absent = computed(() => sensors.value.filter((sensor) => sensor.state === 'not_installed')
  .map((sensor, index, all) => (FIELD_LABELS[sensor.field] ?? sensor.field) + (index < all.length - 1 ? ', ' : '')));
</script>

<template>
  <div class="min-w-0 rounded-xl border border-[#DCE6E6] bg-white px-4 py-3.5">
    <div class="mb-1 flex flex-wrap items-baseline justify-between gap-x-4">
      <h4 class="text-[12.5px] font-normal text-muted">Kondisi sensor</h4>
      <router-link :to="{ path: '/devices', query: siteUid ? { site: siteUid } : {} }" class="whitespace-nowrap text-[13px] font-semibold text-primary hover:underline">Buka halaman perangkat →</router-link>
    </div>
    <p v-if="!condition" class="py-1 text-[13px] text-muted" role="status">{{ failed ? 'Kondisi sensor belum bisa dimuat. Muat ulang untuk mencoba lagi.' : 'Memuat kondisi sensor…' }}</p>
    <p v-else-if="!sensors.length" class="py-1 text-[13px] text-muted">Belum ada bacaan dari lokasi ini.</p>
    <template v-else>
      <p v-if="condition.note" class="mb-1 rounded-lg bg-[#F2F5F5] px-3 py-2 text-[13px] text-ink">{{ condition.note }}</p>
      <table class="w-full text-left text-[13px] text-ink">
        <thead>
          <tr class="text-xs text-muted">
            <th scope="col" class="py-1.5 pr-3 font-normal">Sensor</th>
            <th scope="col" class="py-1.5 pr-3 font-normal">Kondisi</th>
            <th scope="col" class="py-1.5 text-right font-normal">Nilai terakhir</th>
          </tr>
        </thead>
        <tbody>
          <tr v-for="sensor in fitted" :key="sensor.field" class="border-t border-line align-top">
            <th scope="row" class="whitespace-nowrap py-2 pr-3 font-semibold">{{ sensor.label }}</th>
            <td class="py-2 pr-3">
              <span class="flex items-baseline gap-2 font-semibold" :class="sensor.tone">
                <span class="h-2 w-2 shrink-0 rounded-full bg-current" aria-hidden="true"></span>{{ sensor.text }}
              </span>
              <span v-if="sensor.hint" class="block pl-4 text-muted">{{ sensor.hint }}</span>
            </td>
            <td class="py-2 text-right">
              <span class="block whitespace-nowrap font-semibold tabular-nums">{{ sensor.reading }}</span>
              <span class="block text-xs text-muted sm:whitespace-nowrap">{{ sensor.at }}</span>
            </td>
          </tr>
          <tr v-if="absent.length" class="border-t border-line align-top text-muted">
            <th scope="row" class="py-2 pr-3 font-normal"><span v-for="name in absent" :key="name" class="inline-block whitespace-pre">{{ name }}</span></th>
            <td colspan="2" class="py-2 pl-4">Tidak terpasang</td>
          </tr>
        </tbody>
      </table>
    </template>
  </div>
</template>
