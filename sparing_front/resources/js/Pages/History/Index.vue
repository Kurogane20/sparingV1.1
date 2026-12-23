<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Data', 'Riwayat Data']"
      title="Riwayat Data"
      subtitle="Bacaan yang tersimpan di server, per lokasi."
    >
      <template #actions>
        <button
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#DCE6E6] bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :disabled="loading"
          @click="refresh"
        >
          <i class="fas fa-sync-alt" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
          Muat ulang
        </button>
        <button
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold tabular-nums text-white transition-colors hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :disabled="Boolean(exporting) || outdated || !result.total"
          @click="exportExcel"
        >
          <i class="fas fa-file-excel" aria-hidden="true"></i>
          {{ exporting || 'Unduh Excel' }}
        </button>
      </template>
    </PageHeader>

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      {{ loadError }} belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>
    <p v-else-if="rulesFailed" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      Baku mutu lokasi ini belum bisa dimuat, jadi nilai di tabel belum dinilai. Muat ulang untuk mencoba lagi.
    </p>

    <section v-if="site" class="rounded-xl border border-[#DCE6E6] bg-white" aria-label="Riwayat data" :aria-busy="loading ? 'true' : 'false'">
      <HistoryFilters
        :view="view"
        :site="site.uid"
        :sites="sites"
        :dates="dates"
        :today="today"
        :counts="countsNow"
        :choices="choices"
        :columns="columns"
        @change="changeView"
      />
      <p class="border-t border-line px-4 py-2.5 text-[13px] text-muted sm:px-5">
        <b class="font-semibold text-ink">{{ periodText(dates) }}</b>, jam {{ zone }}. {{ explanation }}
      </p>
      <div
        v-if="loading && !result.key"
        class="m-5 mt-0 h-64 animate-pulse rounded-lg bg-[#E3ECEC] motion-reduce:animate-none"
        aria-label="Memuat riwayat data"
      ></div>
      <template v-else-if="result.key">
        <HistoryTable
          v-if="result.items.length"
          class="border-t border-line"
          :class="outdated ? 'opacity-60' : ''"
          :rows="result.items"
          :columns="columns"
          :rules="rules"
          :interval="result.interval"
          :time-zone="timeZone"
          :zone="zone"
          :gaps="!result.only"
          :label="`Riwayat data ${site.name}, ${periodText(dates)}`"
          :now="result.at"
        />
        <div v-else class="border-t border-line px-5 py-10 text-center text-[13px] text-muted">
          <p>{{ emptyText }}</p>
          <router-link
            v-if="!result.only"
            :to="{ path: '/loggers', query: { logger: site.uid } }"
            class="mt-2 inline-block font-semibold text-primary hover:underline"
          >Lihat keadaan logger lokasi ini</router-link>
        </div>
        <div v-if="result.items.length" class="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 text-[12.5px] text-muted sm:px-5">
          <span class="tabular-nums">{{ rangeText }}</span>
          <div v-if="totalPages > 1" class="flex items-center gap-2">
            <button type="button" :class="PAGE_BUTTON" :disabled="view.page <= 1 || loading" @click="turnPage(view.page - 1)">Lebih baru</button>
            <span class="tabular-nums">Halaman {{ number.format(view.page) }} dari {{ number.format(totalPages) }}</span>
            <button type="button" :class="PAGE_BUTTON" :disabled="view.page >= totalPages || loading" @click="turnPage(view.page + 1)">Lebih lama</button>
          </div>
        </div>
      </template>
    </section>
    <p v-else-if="sitesLoaded && !loadError" class="rounded-xl border border-[#DCE6E6] bg-white px-5 py-10 text-center text-[13px] text-muted">
      Belum ada lokasi yang bisa dilihat akun ini.
    </p>
  </AppLayout>
</template>

<script setup>
import { computed, nextTick, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import HistoryFilters from '@/Components/History/HistoryFilters.vue';
import HistoryTable from '@/Components/History/HistoryTable.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useToast } from '@/Composables/useToast';
import { localDateISO } from '@/Utils/dashboardStatus.js';
import {
  DEFAULT_ZONE, activeRules, columnChoices, dataParams, fieldsOf, parseView, periodDates, periodText,
  shownColumns, viewQuery, zoneName,
} from '@/Utils/history.js';
import { EXPORT_LIMIT, ExportTooLarge, fetchAllRows, saveWorkbook } from '@/Utils/historyExport.js';
import logger from '@/Utils/logger';

// The Riwayat Data page: one site's stored readings for a period, as they came or
// averaged per hour/day. The view lives in the URL, so a link opens the same rows
// (?site=&period=&from=&to=&view=&only=&cols=&page=).
const { getData, getAlertRules, getSites } = useApi();
const { filterSitesByUser } = useAuth();
const toast = useToast();
const route = useRoute();
const router = useRouter();

const PER_PAGE = 50;
const PAGE_BUTTON = 'min-h-[36px] rounded-lg border border-[#DCE6E6] bg-white px-3 font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-40';
const NOTHING = { key: '', interval: 'raw', only: '', page: 1, items: [], total: 0, at: Date.now() };
const number = new Intl.NumberFormat('id-ID');

const sites = ref([]);
const sitesLoaded = ref(false);
const result = ref(NOTHING);          // the last answer and the view it belongs to
const summary = ref({ key: '' });     // { key, counts, fields } of the period, whatever rows are listed
const siteRules = ref({ uid: '' });   // { uid, list }
const loading = ref(false);
const loadError = ref('');            // what could not be loaded
const rulesFailed = ref(false);
const exporting = ref('');            // the button's words while a file is being made
const nowTick = ref(Date.now());

const view = computed(() => parseView(route.query));
// An address naming a site this account cannot see opens its first site instead.
const site = computed(() => sites.value.find((item) => item.uid === view.value.site) ?? sites.value[0] ?? null);
const timeZone = computed(() => site.value?.timezone || DEFAULT_ZONE);
const zone = computed(() => zoneName(timeZone.value));
const today = computed(() => localDateISO(timeZone.value, new Date(nowTick.value)));
const dates = computed(() => periodDates(view.value, timeZone.value, nowTick.value));
const params = computed(() => (site.value
  ? dataParams(view.value, { site: site.value.uid, timeZone: timeZone.value, perPage: PER_PAGE, now: nowTick.value }) : null));
const listKey = computed(() => (params.value ? JSON.stringify(params.value) : ''));
// The counts do not depend on the page or on which rows are listed.
const periodKey = computed(() => (params.value ? JSON.stringify({ ...params.value, only: undefined, page: undefined }) : ''));

const outdated = computed(() => result.value.key !== listKey.value);
const countsNow = computed(() => (summary.value.key === periodKey.value ? summary.value.counts : null));
const choices = computed(() => columnChoices(summary.value.fields ?? fieldsOf(result.value.items)));
const columns = computed(() => shownColumns(choices.value, view.value.cols));
const rules = computed(() => (siteRules.value.uid === site.value?.uid ? activeRules(siteRules.value.list) : {}));

const totalPages = computed(() => Math.max(1, Math.ceil(result.value.total / PER_PAGE)));
const UNITS = { raw: 'bacaan', hourly: 'jam', daily: 'hari' };
const rangeText = computed(() => {
  const start = (result.value.page - 1) * PER_PAGE + 1;
  const end = start + result.value.items.length - 1;
  return `${number.format(start)}–${number.format(end)} dari ${number.format(result.value.total)} ${UNITS[result.value.interval]}`;
});
const explanation = computed(() => {
  if (view.value.interval !== 'raw') return 'Nilai yang diragukan, kalibrasi, dan alat berhenti tidak ikut dirata-rata.';
  return view.value.only === 'flagged'
    ? 'Nilai yang dicoret diragukan: tetap disimpan, tetapi tidak dinilai terhadap baku mutu dan tidak ikut dirata-rata.' : '';
});
const emptyText = computed(() => ({
  breach: Object.keys(rules.value).length || rulesFailed.value
    ? 'Tidak ada nilai di luar baku mutu pada periode ini.' : 'Lokasi ini belum punya baku mutu yang aktif.',
  flagged: 'Tidak ada bacaan yang diragukan pada periode ini.',
  status: 'Tidak ada catatan kalibrasi, alat berhenti, atau alat rusak pada periode ini.',
}[result.value.only] ?? 'Server tidak menyimpan bacaan dari lokasi ini pada periode ini.'));

const setView = (patch) => router.replace({ query: viewQuery({ ...view.value, ...patch }) });
/** Another site, period or kind is another list: back to its first page. */
function changeView(patch) {
  const next = { ...patch, page: 1 };
  // Averages have no doubtful or calibration rows to list.
  if (patch.interval && patch.interval !== 'raw' && view.value.only !== 'breach') next.only = '';
  if ('cols' in patch && Object.keys(patch).length === 1) next.page = view.value.page; // same rows, other columns
  setView(next);
}
async function turnPage(page) {
  await setView({ page });
  nextTick(() => document.querySelector('main')?.scrollTo?.({ top: 0 }));
  window.scrollTo({ top: 0 });
}

// Only the newest request may write: quick choices overlap.
let listSeq = 0;
async function loadRows(fresh = false) {
  if (!params.value) return;
  const seq = ++listSeq;
  const [key, period] = [listKey.value, periodKey.value];
  const { interval, only, page } = view.value;
  const withSummary = fresh || summary.value.key !== period;
  loading.value = true;
  try {
    const answer = await getData({ ...params.value, ...(withSummary ? { summary: 1 } : {}) });
    if (seq !== listSeq) return;
    const items = Array.isArray(answer?.items) ? answer.items : [];
    const total = Number(answer?.total ?? items.length);
    loadError.value = '';
    if (withSummary) summary.value = { key: period, counts: answer?.summary?.counts ?? null, fields: answer?.summary?.fields ?? fieldsOf(items) };
    result.value = { key, interval, only, page, items, total, at: Date.now() };
    // An old link can point past the last page.
    if (!items.length && total > 0 && page > 1) setView({ page: Math.ceil(total / PER_PAGE) });
  } catch (e) {
    if (seq !== listSeq) return;
    logger.error('Failed to load history data:', e);
    loadError.value = 'Riwayat data';
    // Rows of another period must not stand in for this one.
    if (result.value.key !== key) result.value = NOTHING;
  } finally {
    if (seq === listSeq) loading.value = false;
  }
}

async function loadRules(fresh = false) {
  const uid = site.value?.uid;
  if (!uid || (!fresh && siteRules.value.uid === uid)) return;
  try {
    const list = await getAlertRules(uid);
    if (site.value?.uid !== uid) return;
    siteRules.value = { uid, list: Array.isArray(list) ? list : [] };
    rulesFailed.value = false;
  } catch (e) {
    if (site.value?.uid !== uid) return;
    logger.error('Failed to load the site limits:', e);
    rulesFailed.value = true;
  }
}

async function loadSites() {
  try {
    const answer = await getSites({ per_page: 100 });
    // The server lists every site to an account that has none assigned.
    sites.value = filterSitesByUser(answer?.items || (Array.isArray(answer) ? answer : []));
    sitesLoaded.value = true;
    loadError.value = '';
  } catch (e) {
    logger.error('Failed to load sites:', e);
    loadError.value = 'Daftar lokasi';
  }
}

async function refresh() {
  if (!sites.value.length) await loadSites(); // the watchers below load the rest
  else {
    nowTick.value = Date.now();
    await Promise.all([loadRows(true), loadRules(true)]);
  }
}

async function exportExcel() {
  if (exporting.value || !params.value) return;
  await loadRules();
  if (siteRules.value.uid !== site.value.uid) {
    // Without the limits the file would claim that nothing was outside them.
    toast.error('Baku mutu lokasi ini belum bisa dimuat, jadi file belum dibuat. Coba lagi.');
    return;
  }
  const options = {
    site: site.value, dates: dates.value, interval: view.value.interval, only: view.value.only,
    columns: columns.value, rules: rules.value, timeZone: timeZone.value,
  };
  exporting.value = 'Menyiapkan…';
  try {
    const rows = await fetchAllRows(getData, params.value, {
      onProgress: (done, total) => { if (total) exporting.value = `Mengunduh ${Math.round((done * 100) / total)}%`; },
    });
    saveWorkbook(rows, options);
    toast.success(`${number.format(rows.length)} baris tersimpan ke Excel.`);
  } catch (e) {
    logger.error('Excel export failed:', e);
    toast.error(e instanceof ExportTooLarge
      ? `Periode ini berisi ${number.format(e.total)} baris; satu file paling banyak ${number.format(EXPORT_LIMIT)}. Persempit periodenya atau pilih rata-rata per jam.`
      : 'File Excel belum bisa dibuat. Coba lagi.');
  } finally {
    exporting.value = '';
  }
}

watch(listKey, () => loadRows());
watch(() => site.value?.uid, () => {
  rulesFailed.value = false;
  loadRules();
});
onMounted(loadSites);
</script>
