<script setup>
import { computed, onMounted, ref } from 'vue';
import { useApi } from '@/Composables/useApi';
import { useConfirm } from '@/Composables/useConfirm';
import { useToast } from '@/Composables/useToast';
import logger from '@/Utils/logger';

// The secret a logger signs its data with. Admins only, on the server too.
const props = defineProps({ site: { type: Object, required: true } });
const { getSiteDeviceKey, rotateSiteSecret } = useApi();
const { confirm } = useConfirm();
const toast = useToast();

const secret = ref('');
const failed = ref(false);
const open = ref(false);
const working = ref(false);
const text = computed(() => (open.value ? secret.value : `${'•'.repeat(12)}${secret.value.slice(-4)}`));

async function load() {
  failed.value = false;
  try {
    secret.value = (await getSiteDeviceKey(props.site.uid)).device_secret;
  } catch (e) {
    logger.error('Failed to load the logger key:', e);
    failed.value = true;
  }
}
async function copy() {
  try {
    await navigator.clipboard.writeText(secret.value);
    toast.success('Kunci disalin.');
  } catch {
    open.value = true;
    toast.error('Tidak bisa menyalin. Pilih teksnya lalu salin sendiri.');
  }
}
async function renew() {
  if (!await confirm(`Buat kunci baru untuk ${props.site.name}? Kunci lama langsung tidak berlaku.`)) return;
  working.value = true;
  try {
    secret.value = (await rotateSiteSecret(props.site.uid)).device_secret;
    toast.success('Kunci baru sudah berlaku.');
  } catch (e) {
    logger.error('Failed to renew the logger key:', e);
    toast.error('Kunci baru gagal dibuat. Kunci lama masih berlaku.');
  } finally {
    working.value = false;
  }
}
onMounted(load);

const BUTTON = 'min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
</script>

<template>
  <div v-if="failed" class="text-[13px] text-muted">
    Kunci belum bisa dimuat.
    <button type="button" class="font-semibold text-primary hover:underline" @click="load">Coba lagi</button>
  </div>
  <div v-else-if="!secret" class="h-32 animate-pulse rounded-lg bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat kunci logger"></div>
  <div v-else class="space-y-5 text-[13px]">
    <section>
      <h3 class="font-bold text-ink">Kunci logger ini</h3>
      <p class="mt-0.5 text-muted">Logger mengambilnya sendiri memakai UID lokasi, jadi biasanya tidak perlu disalin. Jangan bagikan: siapa pun yang memegangnya bisa mengirim data atas nama lokasi ini.</p>
      <p class="mt-3 break-all rounded-lg border border-[#DCE6E6] bg-[#F7FAFA] px-3 py-2.5 font-mono text-ink">{{ text }}</p>
      <div class="mt-2 flex flex-wrap gap-2">
        <button type="button" :class="BUTTON" @click="open = !open">{{ open ? 'Sembunyikan' : 'Tampilkan' }}</button>
        <button type="button" :class="BUTTON" @click="copy">Salin</button>
      </div>
    </section>
    <section class="border-t border-line pt-4">
      <h3 class="font-bold text-ink">Ganti kunci</h3>
      <p class="mt-0.5 text-muted">Bila kunci ini bocor. Kiriman logger berikutnya akan ditolak sekali, lalu logger mengambil kunci baru dan mengirim ulang datanya, biasanya dalam satu sampai dua jam.</p>
      <button type="button" class="mt-3" :class="BUTTON" :disabled="working" @click="renew">{{ working ? 'Membuat kunci…' : 'Buat kunci baru' }}</button>
    </section>
  </div>
</template>
