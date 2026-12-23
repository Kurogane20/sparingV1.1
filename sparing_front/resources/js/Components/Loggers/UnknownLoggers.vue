<script setup>
import { formatDashboardTimestamp } from '@/Utils/dashboardTimeseries.js';
import { parseUTC } from '@/Utils/helpers';

// Admin only: refused requests from uids that belong to no site, e.g. a new Pi
// still on the default uid (admin-LOG).
defineProps({
  rejections: { type: Array, default: () => [] }, // /logger/rejections rows with site_uid === null
});
const REASONS = {
  unknown_uid: 'uid belum terdaftar',
  bad_signature: 'kunci tidak cocok',
  expired: 'token kedaluwarsa',
  malformed: 'format tidak dikenali',
  no_uid: 'tanpa uid',
  missing_token: 'tanpa token',
  bad_data: 'data tidak valid',
};
const when = (ts) => formatDashboardTimestamp(parseUTC(ts), 'Asia/Jakarta');
</script>

<template>
  <section class="mt-4 overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-labelledby="unknown-loggers-title">
    <h2 id="unknown-loggers-title" class="border-b border-line px-5 py-3 text-[15px] font-bold text-ink">Logger tak dikenal</h2>
    <p v-if="!rejections.length" class="px-5 py-4 text-[13px] text-muted">
      Tidak ada kiriman dari logger tak dikenal dalam 7 hari terakhir.
    </p>
    <ul v-else class="divide-y divide-line">
      <li v-for="r in rejections" :key="`${r.uid}|${r.source}|${r.reason}`" class="px-5 py-3 text-[13px]">
        <span class="break-all font-mono font-semibold text-ink">{{ r.uid || '(token tak terbaca)' }}</span>
        <span class="text-muted"> · {{ r.source }} · {{ REASONS[r.reason] ?? r.reason }} · {{ r.count }}× · terakhir {{ when(r.last_at) }}</span>
        <span v-if="r.last_detail" class="block break-all font-mono text-xs text-muted">{{ r.last_detail }}</span>
      </li>
    </ul>
  </section>
</template>
