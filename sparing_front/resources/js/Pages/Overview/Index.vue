<template>
  <AppLayout>
    <PageHeader :crumb="['Beranda', 'Command Center']" title="Command Center" subtitle="Semua lokasi dalam satu layar, yang perlu ditangani paling atas.">
      <template #actions>
        <span v-if="asOf && !failed" class="text-xs tabular-nums text-muted">Diperbarui {{ asOf }}, otomatis tiap menit</span>
        <button
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#DCE6E6] bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :disabled="loading"
          @click="load"
        >
          <i class="fas fa-sync-alt" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
          Muat ulang
        </button>
      </template>
    </PageHeader>

    <p v-if="failed" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      {{ asOf ? `Belum bisa diperbarui. Yang tampil adalah keadaan pukul ${asOf}.` : 'Kondisi lokasi belum bisa dimuat.' }} Dicoba lagi tiap menit.
    </p>
    <div v-if="!sites" v-show="!failed" class="space-y-4" aria-busy="true" aria-label="Memuat kondisi lokasi">
      <div class="h-32 animate-pulse rounded-xl bg-[#DCE7E7] motion-reduce:animate-none"></div>
      <div class="h-96 animate-pulse rounded-xl bg-[#E3ECEC] motion-reduce:animate-none"></div>
    </div>
    <p v-else-if="!sites.length" class="rounded-xl border border-[#DCE6E6] bg-white px-5 py-10 text-center text-[13px] text-muted">
      Belum ada lokasi yang dipantau. Tambahkan di halaman <router-link to="/sites" class="font-semibold text-primary hover:underline">Lokasi</router-link>.
    </p>
    <div v-else class="space-y-4">
      <OverviewBand :summary="summary" />
      <SiteTable :groups="groups" :now="now" />
    </div>
  </AppLayout>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import OverviewBand from '@/Components/Overview/OverviewBand.vue';
import SiteTable from '@/Components/Overview/SiteTable.vue';
import { useApi } from '@/Composables/useApi';
import { bandSummary, clockText, siteGroups } from '@/Utils/overview.js';
import logger from '@/Utils/logger';

// The Command Center (admins): every watched site in one table. It names what is wrong and
// links to the page that says more; nothing is handled here.
const { getOverview } = useApi();
const REFRESH_MS = 60000;

const sites = ref(null);        // null until the first answer
const generatedAt = ref(null);
const now = ref(Date.now());
const loading = ref(false);
const failed = ref(false);
let timer = null;

const groups = computed(() => siteGroups(sites.value, now.value));
const summary = computed(() => bandSummary(groups.value));
const asOf = computed(() => (generatedAt.value ? clockText(generatedAt.value, 'Asia/Jakarta', now.value) : ''));

async function load() {
  if (loading.value) return;
  loading.value = true;
  try {
    const answer = await getOverview();
    sites.value = answer.sites;
    generatedAt.value = answer.generated_at;
    failed.value = false;
  } catch (e) {
    logger.error('Failed to load the overview:', e);
    failed.value = true;
  } finally {
    now.value = Date.now();
    loading.value = false;
  }
}

// A page in the background asks for nothing; it catches up when it is looked at again.
const refresh = () => { if (!document.hidden) load(); };
onMounted(() => {
  load();
  timer = setInterval(refresh, REFRESH_MS);
  document.addEventListener('visibilitychange', refresh);
});
onUnmounted(() => {
  clearInterval(timer);
  document.removeEventListener('visibilitychange', refresh);
});
</script>
