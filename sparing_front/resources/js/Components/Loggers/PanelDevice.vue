<script setup>
import { computed } from 'vue';
import { durationText, localTimeText } from '@/Utils/loggerDiagnosis.js';

// Perangkat tab (spec Bagian 4): the logger's own report at its last heartbeat.
// `device` is present for operators and admins, `tech` for admins only.
const props = defineProps({
  device: { type: Object, required: true },
  tech: { type: Object, default: null },
  findings: { type: Array, default: () => [] },
  timeZone: { type: String, default: 'Asia/Jakarta' },
  now: { type: Number, default: () => Date.now() },
});
const OP_STATUS = { 0: 'Normal', '-1': 'Berhenti', '-2': 'Kalibrasi', '-3': 'Rusak' };
const SENSORS = [['ph', 'pH'], ['tss', 'TSS'], ['debit', 'Debit'], ['cod', 'COD'], ['nh3n', 'NH₃-N']];
const opts = computed(() => ({ timeZone: props.timeZone, now: props.now }));
const word = (value, yes, no) => (value === true ? [yes, 'text-ok'] : value === false ? [no, 'text-breach'] : ['—', 'text-muted']);
const rows = computed(() => {
  const d = props.device;
  return [
    ['Internet', ...word(d.internet_ok, 'tersambung', 'putus')],
    ['Kirim ke MM', ...word(d.last_send_ok_mm, 'berhasil', 'gagal')],
    ['Kirim ke KLHK', ...word(d.last_send_ok_klhk, 'berhasil', 'gagal')],
    ['Antrean belum terkirim', d.buffer_depth ?? '—', 'text-ink'],
    ['Terkirim hari ini', d.daily_sent ?? '—', 'text-ink'],
    ['Status operasional', d.op_status == null ? '—' : (OP_STATUS[String(d.op_status)] ?? String(d.op_status)), 'text-ink'],
  ];
});
const sensors = computed(() => SENSORS.map(([key, name]) => {
  const ok = props.device.sensors?.[key];
  if (ok === true) return { key, text: `${name} ✓`, cls: 'border-[#BFE0CC] bg-[#E7F4EC] text-ok' };
  if (ok === false) return { key, text: `${name} gagal`, cls: 'border-[#EFC9B9] bg-[#FBEEE8] text-breach' };
  return { key, text: `${name} tidak terpasang`, cls: 'border-line bg-[#F2F4F4] text-muted' };
}));
const pct = (value) => (typeof value === 'number' ? `${Math.round(value)}%` : '—');
const techRows = computed(() => {
  const t = props.tech;
  if (!t) return [];
  return [
    ['uid', t.uid || '—'],
    ['Versi', t.logger_version || '—'],
    ['Aplikasi berjalan', typeof t.uptime_s === 'number' ? durationText(t.uptime_s / 60) : '—'],
    ['CPU · RAM · disk', `${pct(t.cpu_pct)} · ${pct(t.mem_pct)} · ${pct(t.disk_pct)}`],
    ['Suhu', typeof t.cpu_temp === 'number' ? `${Math.round(t.cpu_temp)} °C` : '—'],
  ];
});
const techNotes = computed(() => [
  ...(props.tech?.rejections ?? []).map((r) => `${r.source} · ${r.reason} · ${r.count}× · terakhir ${localTimeText(r.last_at, opts.value)}${r.last_detail ? ` · ${r.last_detail}` : ''}`),
  ...props.findings.filter((f) => f.tech).map((f) => f.tech),
]);
</script>

<template>
  <div class="space-y-4 text-[13px]">
    <p class="text-xs text-muted">Keadaan saat heartbeat terakhir ({{ localTimeText(device.last_heartbeat_at, opts) }})</p>
    <section>
      <h4 class="mb-1.5 text-[12.5px] font-semibold text-muted">Koneksi &amp; kiriman</h4>
      <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1">
        <template v-for="[label, value, cls] in rows" :key="label">
          <dt class="text-muted">{{ label }}</dt>
          <dd class="text-right font-semibold" :class="cls">{{ value }}</dd>
        </template>
      </dl>
    </section>
    <section>
      <h4 class="mb-1.5 text-[12.5px] font-semibold text-muted">Sensor</h4>
      <ul class="flex flex-wrap gap-1.5">
        <li v-for="s in sensors" :key="s.key" class="rounded-full border px-2.5 py-0.5 text-xs" :class="s.cls">{{ s.text }}</li>
      </ul>
    </section>
    <section v-if="tech">
      <h4 class="mb-1.5 text-[12.5px] font-semibold text-muted">Teknis</h4>
      <dl class="grid grid-cols-[1fr_auto] gap-x-4 gap-y-1 text-xs">
        <template v-for="[label, value] in techRows" :key="label">
          <dt class="text-muted">{{ label }}</dt>
          <dd class="min-w-0 break-all text-right text-ink">{{ value }}</dd>
        </template>
      </dl>
      <ul v-if="techNotes.length" class="mt-2 space-y-1 break-words text-xs text-muted">
        <li v-for="note in techNotes" :key="note">{{ note }}</li>
      </ul>
    </section>
  </div>
</template>
