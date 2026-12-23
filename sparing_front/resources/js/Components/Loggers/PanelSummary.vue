<script setup>
import { computed } from 'vue';
import { FINDING_LABELS, durationText, historySummary, localTimeText, uniqueSteps } from '@/Utils/loggerDiagnosis.js';

// Ringkasan tab (spec Bagian 4): what is wrong, what to do, the key facts.
// Steps exist only when the server sent `action` (operator, admin).
const props = defineProps({
  row: { type: Object, required: true },
  incidents: { type: Array, default: () => [] },
  now: { type: Number, default: () => Date.now() },
});
const BOX = {
  down: 'border-[#EFC9B9] bg-[#FBEEE8]',
  problem: 'border-[#EFC9B9] bg-[#FBEEE8]',
  attention: 'border-amber-200 bg-amber-50',
  unknown: 'border-amber-200 bg-amber-50',
  normal: 'border-[#BFE0CC] bg-[#E7F4EC]',
};
const opts = computed(() => ({ timeZone: props.row.timezone || 'Asia/Jakarta', now: props.now }));
const findings = computed(() => props.row.findings ?? []);
const primary = computed(() => findings.value[0] ?? null);
const others = computed(() => findings.value.slice(1));
const steps = computed(() => uniqueSteps(findings.value));
const disruptions = computed(() => {
  const { count, downMinutes } = historySummary(props.incidents, { now: props.now });
  if (!count) return 'tidak ada';
  return downMinutes ? `${count}× · total ${durationText(downMinutes)}` : `${count}×`;
});
</script>

<template>
  <div class="space-y-4 text-[13px]">
    <div class="rounded-lg border px-3.5 py-2.5 text-ink" :class="BOX[row.state] ?? BOX.unknown">
      <template v-if="primary">
        <p class="font-bold">{{ FINDING_LABELS[primary.code] ?? 'Temuan' }}</p>
        <p>{{ primary.title }}</p>
      </template>
      <p v-else>{{ row.headline }}</p>
    </div>
    <p v-for="finding in others" :key="finding.code + finding.title" class="rounded-lg border border-amber-200 bg-amber-50 px-3.5 py-2 text-ink">
      {{ finding.title }}
    </p>
    <section v-if="steps.length">
      <h4 class="mb-1.5 text-[12.5px] font-semibold text-muted">Langkah</h4>
      <ol class="list-decimal space-y-1 pl-5 text-ink">
        <li v-for="step in steps" :key="step">{{ step }}</li>
      </ol>
    </section>
    <section>
      <h4 class="mb-1.5 text-[12.5px] font-semibold text-muted">Sekilas</h4>
      <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        <dt class="text-muted">Heartbeat terakhir</dt>
        <dd class="text-right font-semibold text-ink">{{ row.last_heartbeat_at ? localTimeText(row.last_heartbeat_at, opts) : 'belum pernah' }}</dd>
        <dt class="text-muted">Data terakhir masuk</dt>
        <dd class="text-right font-semibold text-ink">{{ localTimeText(row.last_data_at, opts) }}</dd>
        <dt class="text-muted">Gangguan 30 hari</dt>
        <dd class="text-right font-semibold text-ink">{{ disruptions }}</dd>
      </dl>
    </section>
  </div>
</template>
