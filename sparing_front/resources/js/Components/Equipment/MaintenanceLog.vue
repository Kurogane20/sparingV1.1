<script setup>
import { onMounted, ref, watch } from 'vue';
import { useApi } from '@/Composables/useApi';
import { useConfirm } from '@/Composables/useConfirm';
import { useToast } from '@/Composables/useToast';
import { readingWords, workText } from '@/Utils/equipment.js';
import { formatDate } from '@/Utils/helpers.js';
import logger from '@/Utils/logger';

// Everything done at a site, the newest first.
const props = defineProps({
  site: { type: Object, required: true },    // from buildSites
  canEdit: { type: Boolean, default: false },
});
const emit = defineEmits(['record', 'changed']);
const { getSiteMaintenance, deleteMaintenanceLog } = useApi();
const { confirm } = useConfirm();
const toast = useToast();

const logs = ref(null);
const failed = ref(false);
const day = (ts) => formatDate(ts, false, props.site.timezone);
const isLogger = (log) => props.site.others.some((device) => device.id === log.device_id && device.sends_data);
const title = (log) => workText(log.type, { field: log.field, name: log.device_name, serial_no: log.device_name, sends_data: isLogger(log) });

async function load() {
  const uid = props.site.uid;
  try {
    const list = await getSiteMaintenance(uid);
    if (uid !== props.site.uid) return;   // another site was opened meanwhile
    logs.value = Array.isArray(list) ? list : [];
    failed.value = false;
  } catch (e) {
    logger.error('Failed to load the maintenance records:', e);
    failed.value = true;
  }
}
async function remove(log) {
  if (!await confirm(`Hapus catatan ${title(log)} tanggal ${day(log.performed_at)}?${log.next_due_at ? ' Jadwal berikutnya ikut terhapus.' : ''}`)) return;
  try {
    await deleteMaintenanceLog(log.device_id, log.id);
    toast.success('Catatan dihapus.');
    emit('changed');
    await load();
  } catch (e) {
    logger.error('Failed to delete a maintenance record:', e);
    toast.error('Catatan gagal dihapus. Coba lagi.');
  }
}
watch(() => props.site.uid, () => { logs.value = null; load(); });
onMounted(load);
</script>

<template>
  <div>
    <button
      v-if="canEdit"
      type="button"
      class="mb-4 min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      @click="emit('record')"
    ><i class="fas fa-plus mr-1.5 text-xs" aria-hidden="true"></i>Catat perawatan</button>
    <p v-if="failed" class="text-[13px] text-muted" role="status">Catatan belum bisa dimuat. <button type="button" class="font-semibold text-primary hover:underline" @click="load">Coba lagi</button></p>
    <div v-else-if="!logs" class="h-24 animate-pulse rounded-lg bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat catatan"></div>
    <p v-else-if="!logs.length" class="text-[13px] text-muted">Belum ada catatan perawatan untuk lokasi ini.</p>
    <ol v-else>
      <li v-for="log in logs" :key="log.id" class="border-t border-line py-3 text-[13px] first:border-t-0 first:pt-0">
        <div class="flex items-baseline justify-between gap-3">
          <h4 class="min-w-0 text-[14.5px] font-bold text-ink">{{ title(log) }}</h4>
          <time class="shrink-0 text-muted" :datetime="log.performed_at">{{ day(log.performed_at) }}</time>
        </div>
        <p v-if="readingWords(log)" class="text-ink">{{ readingWords(log) }}</p>
        <p v-if="log.notes" class="whitespace-pre-line break-words text-ink">{{ log.notes }}</p>
        <p class="mt-0.5 flex flex-wrap items-baseline justify-between gap-x-3 text-muted">
          <span>{{ [log.next_due_at ? `Jadwal berikutnya ${day(log.next_due_at)}` : '', log.performed_by_name ? `Dicatat oleh ${log.performed_by_name}` : ''].filter(Boolean).join('. ') }}</span>
          <button v-if="canEdit" type="button" class="font-semibold text-muted hover:text-breach hover:underline" :aria-label="`Hapus catatan ${title(log)} ${day(log.performed_at)}`" @click="remove(log)">Hapus</button>
        </p>
      </li>
    </ol>
  </div>
</template>
