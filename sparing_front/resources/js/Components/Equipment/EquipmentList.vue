<script setup>
import { computed } from 'vue';
import { dueTone, dueWhen, modelText, thingLabel } from '@/Utils/equipment.js';
import { formatDate } from '@/Utils/helpers.js';

// What is installed at a site: its sensors, the logger, other equipment, and what was taken out.
const props = defineProps({
  site: { type: Object, required: true },    // from buildSites
  canEdit: { type: Boolean, default: false },
});
defineEmits(['record', 'edit', 'add', 'restore']);

const day = (ts) => formatDate(ts, false, props.site.timezone);
const about = (device) => [
  modelText(device), device.serial_no && !device.sends_data ? `nomor seri ${device.serial_no}` : '',
  device.field && device.modbus_addr ? `Modbus ${device.modbus_addr}` : '', device.sends_data ? `ID logger ${device.serial_no || device.name}` : '',
].filter(Boolean).join(', ');
const TONE = { late: 'font-semibold text-breach', soon: 'font-semibold text-ink', later: 'text-ink' };

const rows = computed(() => [
  ...props.site.sensors.map(({ field, device }) => ({ key: field, field, device, label: thingLabel({ field }), empty: 'Merk dan nomor seri belum dicatat' })),
  ...props.site.others.map((device) => ({ key: String(device.id), field: null, device, label: thingLabel(device), empty: 'Merk dan nomor seri belum dicatat' })),
].map((row) => {
  const last = Object.entries(row.device?.last_done ?? {});
  return {
    ...row,
    about: (row.device && about(row.device)) || row.empty,
    due: props.site.due.filter((due) => due.device.id === row.device?.id),
    calibrated: row.device?.last_done?.calibration,
    // The newest work of any kind, for those that are not calibrated.
    done: last.map(([, at]) => at).sort().at(-1),
  };
}));
const BUTTON = 'min-h-[34px] rounded-lg border border-[#DCE6E6] bg-white px-3 text-xs font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
</script>

<template>
  <div>
    <p v-if="!site.sensors.length" class="mb-4 text-[13px] text-muted">Logger lokasi ini belum pernah melaporkan sensornya.{{ canEdit ? ' Tambahkan sensor yang terpasang dengan tombol di bawah.' : '' }}</p>
    <ul>
      <li v-for="row in rows" :key="row.key" class="flex flex-wrap items-start justify-between gap-x-4 gap-y-2 border-t border-line py-3.5 first:border-t-0 first:pt-0">
        <div class="min-w-0 flex-1 basis-56">
          <h4 class="text-[14.5px] font-bold text-ink">{{ row.label }}</h4>
          <p class="break-words text-[13px]" :class="row.about === row.empty ? 'text-muted' : 'text-ink'">{{ row.about }}</p>
          <p class="mt-1 text-[13px] text-muted">
            <template v-if="row.field">{{ row.calibrated ? `Kalibrasi terakhir ${day(row.calibrated)}` : 'Belum ada catatan kalibrasi' }}</template>
            <template v-else>{{ row.done ? `Perawatan terakhir ${day(row.done)}` : 'Belum ada catatan perawatan' }}</template>
          </p>
          <p v-for="due in row.due" :key="due.type" class="text-[13px]" :class="TONE[dueTone(due)]">{{ due.text }} {{ dueWhen(due) }}{{ due.days <= 30 ? ` (${due.date})` : '' }}</p>
        </div>
        <div v-if="canEdit" class="flex shrink-0 flex-wrap gap-2">
          <button type="button" :class="BUTTON" :aria-label="`Catat perawatan ${row.label}`" @click="$emit('record', row.key)">Catat perawatan</button>
          <button type="button" :class="BUTTON" :aria-label="`${row.about === row.empty ? 'Isi' : 'Ubah'} data ${row.label}`" @click="$emit('edit', row)">{{ row.about === row.empty ? 'Isi data' : 'Ubah data' }}</button>
        </div>
      </li>
    </ul>
    <div v-if="canEdit" class="border-t border-line pt-3.5">
      <p v-if="site.sensors.some((sensor) => sensor.fitted)" class="mb-1 text-xs text-muted">Sensor yang diaktifkan di Pengaturan logger muncul sendiri di sini.</p>
      <button type="button" class="min-h-[34px] text-[13px] font-semibold text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" @click="$emit('add')"><i class="fas fa-plus mr-1.5 text-xs" aria-hidden="true"></i>Tambah alat lain</button>
    </div>
    <details v-if="site.retired.length" class="mt-3 border-t border-line pt-3.5 text-[13px]">
      <summary class="cursor-pointer font-semibold text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary">Sudah tidak dipakai ({{ site.retired.length }})</summary>
      <ul class="mt-2 space-y-2">
        <li v-for="device in site.retired" :key="device.id" class="flex items-baseline justify-between gap-3">
          <span class="min-w-0 break-words text-muted"><span class="font-semibold">{{ thingLabel(device) }}</span>{{ about(device) ? `, ${about(device)}` : '' }}</span>
          <button v-if="canEdit" type="button" class="shrink-0 font-semibold text-primary hover:underline" :aria-label="`Pakai lagi ${thingLabel(device)}`" @click="$emit('restore', device)">Pakai lagi</button>
        </li>
      </ul>
    </details>
  </div>
</template>
