<script setup>
import { computed } from 'vue';
import SensorConditions from '@/Components/Dashboard/SensorConditions.vue';
import { localDateISO } from '@/Utils/dashboardStatus.js';
import { formatDashboardTimestamp } from '@/Utils/dashboardTimeseries.js';
import { parseUTC } from '@/Utils/helpers';

// The dashboard's bottom row, rendered only for operators and admins: alarms
// awaiting follow-up, the logger and its delivery, the condition of each
// sensor. Anything else goes below in the default slot.
const props = defineProps({
  logger: { type: Object, default: null }, // /logger/status row for this site
  activeAlerts: { type: Array, default: () => [] },
  // Total active alarms from /alerts/count; the list may be capped.
  activeCount: { type: Number, default: null },
  receivedToday: { type: Number, default: null },
  sensorCondition: { type: Object, default: null }, // /sites/{uid}/sensor-condition
  sensorConditionFailed: { type: Boolean, default: false },
  siteUid: { type: String, default: '' },
  timezone: { type: String, default: 'Asia/Jakarta' },
  // "Now" (ms): a heartbeat from an earlier day keeps its date.
  now: { type: Number, default: () => Date.now() },
});

// Only 'alive' is alive, as on the Loggers page; an unknown state is not healthy.
const LOGGER_STATE = {
  alive: { text: 'hidup', cls: 'text-ok' },
  down: { text: 'mati', cls: 'text-breach' },
};
const loggerState = computed(() => LOGGER_STATE[props.logger?.state] ?? { text: 'tidak diketahui', cls: 'text-muted' });
const alarmCount = computed(() => (typeof props.activeCount === 'number' ? props.activeCount : props.activeAlerts.length));
const heartbeat = computed(() => {
  // parseUTC: the API may send a naive UTC timestamp, which new Date() would read as local time.
  const at = parseUTC(props.logger?.last_heartbeat_at);
  if (Number.isNaN(at.getTime())) return '—';
  const sameDay = localDateISO(props.timezone, at) === localDateISO(props.timezone, new Date(props.now));
  return formatDashboardTimestamp(at, props.timezone, sameDay);
});
const klhk = computed(() => {
  const value = props.logger?.last_send_ok_klhk;
  if (value === true) return { text: 'berhasil', cls: 'text-ok' };
  if (value === false) return { text: 'gagal', cls: 'text-breach' };
  return { text: '—', cls: 'text-muted' };
});
const count = (value) => (typeof value === 'number' ? value : '—');
</script>

<template>
  <section aria-label="Perangkat dan data" class="relative">
    <h3 class="sr-only">Perangkat &amp; data</h3>
    <!-- The sensors join the row only where their sentences fit; below that they get their own. -->
    <div class="grid gap-4 md:grid-cols-2 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)_minmax(0,2.6fr)]">
      <div class="min-w-0 rounded-xl border border-[#DCE6E6] bg-white px-4 py-3.5">
        <h4 class="text-[12.5px] font-normal text-muted">Alarm</h4>
        <!-- Recording a follow-up moves an alarm from "active" to "acknowledged",
             so every active alarm is one nobody has followed up yet. -->
        <p class="mt-1 flex flex-wrap items-baseline gap-x-2 text-[13px] font-semibold text-ink">
          <!-- Read as "Belum ditindaklanjuti 2"; the figure only looks first. -->
          <span class="order-2">Belum ditindaklanjuti</span>
          <span class="order-1 text-[24px] font-bold leading-tight tabular-nums" :class="alarmCount ? 'text-danger' : 'text-ok'">{{ alarmCount }}</span>
        </p>
        <router-link to="/alarms" class="mt-2 inline-block whitespace-nowrap text-[13px] font-semibold text-primary hover:underline">Buka halaman alarm →</router-link>
      </div>

      <div class="min-w-0 rounded-xl border border-[#DCE6E6] bg-white px-4 py-3.5">
        <h4 class="mb-1 text-[12.5px] font-normal text-muted">Logger &amp; kiriman</h4>
        <dl class="text-[13px] text-ink">
          <template v-if="logger">
            <div class="flex justify-between gap-3 py-[3px]">
              <dt>Logger</dt>
              <dd class="text-right font-semibold" :class="loggerState.cls">{{ loggerState.text }} · {{ heartbeat }}</dd>
            </div>
            <div class="flex justify-between gap-3 py-[3px]">
              <dt>Antrean belum terkirim</dt>
              <dd class="font-semibold tabular-nums">{{ count(logger.buffer_depth) }}</dd>
            </div>
            <div class="flex justify-between gap-3 py-[3px]">
              <dt>Kirim ke KLHK</dt>
              <dd class="font-semibold" :class="klhk.cls">{{ klhk.text }}</dd>
            </div>
          </template>
          <div class="flex justify-between gap-3 py-[3px]">
            <dt>Bacaan masuk hari ini</dt>
            <dd class="font-semibold tabular-nums">{{ count(receivedToday) }}</dd>
          </div>
        </dl>
        <p v-if="!logger" class="mt-1 text-[13px] text-muted">Logger belum mengirim status.</p>
      </div>

      <SensorConditions
        class="md:col-span-2 xl:col-span-1"
        :condition="sensorCondition"
        :failed="sensorConditionFailed"
        :site-uid="siteUid"
        :timezone="timezone"
        :now="now"
      />
    </div>
    <div v-if="$slots.default" class="mt-4 space-y-4"><slot /></div>
  </section>
</template>
