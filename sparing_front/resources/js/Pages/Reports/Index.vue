<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Data', 'Laporan']"
      title="Laporan"
      subtitle="Rekap satu lokasi untuk pelaporan KLHK, dinilai dari rata-rata harian."
    >
      <template #actions>
        <button type="button" :class="ACTION" :disabled="loading" @click="refresh">
          <i class="fas fa-sync-alt" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
          Muat ulang
        </button>
        <button type="button" :class="ACTION" :disabled="!savable" @click="save('Excel')">
          <i class="fas fa-file-excel" aria-hidden="true"></i>
          {{ saving === 'Excel' ? 'Menyiapkan…' : 'Unduh Excel' }}
        </button>
        <button
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :disabled="!savable"
          @click="save('Pdf')"
        >
          <i class="fas fa-file-pdf" aria-hidden="true"></i>
          {{ saving === 'Pdf' ? 'Menyiapkan…' : 'Unduh PDF' }}
        </button>
      </template>
    </PageHeader>

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      {{ loadError }} belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>

    <div v-if="site" class="space-y-4" :aria-busy="loading ? 'true' : 'false'">
      <section class="grid grid-cols-2 gap-2 rounded-xl border border-[#DCE6E6] bg-white px-4 py-3 sm:px-5 lg:flex lg:flex-wrap lg:items-center" aria-label="Lokasi dan periode">
        <select
          class="col-span-2 min-h-[36px] w-full min-w-0 rounded-lg border border-[#DCE6E6] bg-white px-2.5 text-base text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px] lg:w-auto lg:max-w-[16rem]"
          aria-label="Lokasi"
          :value="site.uid"
          @change="setView({ site: $event.target.value })"
        >
          <option v-for="item in sites" :key="item.uid" :value="item.uid">{{ item.name }}</option>
        </select>
        <MonthPicker :view="view" :dates="dates" :today="today" @change="setView" />
      </section>

      <div v-if="loading && !shown" class="h-96 animate-pulse rounded-xl bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat laporan"></div>
      <div v-else-if="shown" class="space-y-4" :class="outdated ? 'opacity-60' : ''">
        <section class="rounded-xl border border-[#DCE6E6] bg-white px-4 py-4 sm:px-5" aria-label="Kesimpulan">
          <p class="text-[13px] text-muted">
            <b class="font-semibold text-ink">{{ shown.site.name }}</b>{{ shown.site.company_name ? `, ${shown.site.company_name}` : '' }}.
            {{ reportPeriod(shown.dates) }}, jam {{ zoneName(shown.report.site.timezone) }}.{{ running ? ` Masih berjalan, angka sampai ${running}.` : '' }}
          </p>
          <template v-if="hasFigures">
            <h3 class="mt-1.5 flex items-start gap-2 text-lg font-bold leading-snug sm:text-xl" :class="outcome.tone === 'outside' ? 'text-breach' : 'text-ink'">
              <i class="mt-1 text-base" :class="TONE_ICON[outcome.tone]" aria-hidden="true"></i>
              <span>{{ outcome.text }}</span>
            </h3>
            <p v-if="coverage" class="mt-1 text-[13px] font-semibold text-breach">{{ coverage }}</p>
            <ul class="mt-2 space-y-0.5 text-[13px] text-muted">
              <li v-for="fact in facts" :key="fact">{{ fact }}</li>
            </ul>
          </template>
          <template v-else>
            <h3 class="mt-1.5 text-lg font-bold leading-snug text-ink sm:text-xl">Tidak ada bacaan kualitas air pada periode ini.</h3>
            <router-link :to="{ path: '/loggers', query: { logger: shown.site.uid } }" class="mt-1 inline-block text-[13px] font-semibold text-primary hover:underline">Lihat keadaan logger lokasi ini</router-link>
          </template>
        </section>

        <template v-if="hasFigures">
          <section v-if="built.quality.length" class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Pemenuhan baku mutu">
            <h3 class="px-4 pb-3 pt-4 text-[15px] font-bold text-ink sm:px-5">Pemenuhan baku mutu</h3>
            <ComplianceTable :quality="built.quality" />
          </section>

          <section v-if="built.flow" class="rounded-xl border border-[#DCE6E6] bg-white px-4 py-4 sm:px-5" aria-label="Debit dan beban pencemaran">
            <h3 class="text-[15px] font-bold text-ink">Debit dan beban pencemaran</h3>
            <p class="mb-3 mt-0.5 text-[13px] text-muted">Jumlah yang tercatat; jam tanpa data tidak diperkirakan.</p>
            <dl class="grid grid-cols-2 gap-x-4 gap-y-3 lg:grid-cols-[repeat(auto-fit,minmax(11rem,1fr))]">
              <div v-for="item in amounts" :key="item.label" class="min-w-0">
                <dt class="text-xs text-muted">{{ item.label }}</dt>
                <dd class="mt-0.5 text-lg font-bold text-ink tabular-nums">{{ item.value }}</dd>
                <dd class="text-xs text-muted">{{ item.note }}</dd>
              </div>
            </dl>
          </section>

          <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Per hari">
            <h3 class="border-b border-line px-4 py-3 text-[15px] font-bold text-ink sm:px-5">Rata-rata per hari</h3>
            <DayTable :report="built" :site="shown.site.uid" />
          </section>
        </template>

        <section v-if="gaps.length || shortGaps" class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Data yang tidak ada">
          <div class="border-b border-line px-4 py-3 sm:px-5">
            <h3 class="text-[15px] font-bold text-ink">Data yang tidak ada</h3>
            <p class="mt-0.5 text-[13px] text-muted">Catatan tindak lanjut pada alarm logger ikut tampil di sini.</p>
          </div>
          <RecordList v-if="gaps.length" :rows="gaps" noun="jeda" />
          <p v-if="shortGaps" class="px-4 py-2.5 text-[13px] text-muted sm:px-5" :class="gaps.length ? 'border-t border-line' : ''">{{ gaps.length ? 'Selain itu ada ' : '' }}{{ shortGaps }}</p>
        </section>

        <section v-if="episodes.length" class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Kejadian di luar baku mutu">
          <div class="border-b border-line px-4 py-3 sm:px-5">
            <h3 class="text-[15px] font-bold text-ink">Kejadian di luar baku mutu</h3>
            <p class="mt-0.5 text-[13px] text-muted">Dilihat per bacaan, yang terlama lebih dulu. Rata-rata harinya bisa tetap memenuhi baku mutu.</p>
          </div>
          <RecordList :rows="episodes" noun="kejadian" />
        </section>

        <p v-if="hasFigures" class="px-1 text-xs text-muted">{{ METHOD }}</p>
      </div>
    </div>
    <p v-else-if="sitesLoaded && !loadError" class="rounded-xl border border-[#DCE6E6] bg-white px-5 py-10 text-center text-[13px] text-muted">
      Belum ada lokasi yang bisa dilihat akun ini.
    </p>
  </AppLayout>
</template>

<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import ComplianceTable from '@/Components/Reports/ComplianceTable.vue';
import DayTable from '@/Components/Reports/DayTable.vue';
import MonthPicker from '@/Components/Reports/MonthPicker.vue';
import RecordList from '@/Components/Reports/RecordList.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useToast } from '@/Composables/useToast';
import { localDateISO } from '@/Utils/dashboardStatus.js';
import { DEFAULT_ZONE, zoneName } from '@/Utils/history.js';
import {
  METHOD, amountRows, buildReport, coverageText, episodeRow, factTexts, gapRow, headline, longestFirst, parseView,
  reportPeriod, runningUntil, shortGapsText, viewDates, viewQuery,
} from '@/Utils/report.js';
import logger from '@/Utils/logger';

// The Laporan page: one site over one month (or a range of days), judged per day.
// The view lives in the URL (?site=&month= or ?site=&from=&to=).
const { generateReport, getSites } = useApi();
const { filterSitesByUser } = useAuth();
const toast = useToast();
const route = useRoute();
const router = useRouter();

const ACTION = 'flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#DCE6E6] bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const TONE_ICON = { met: 'fas fa-check-circle text-ok', outside: 'fas fa-exclamation-circle', open: 'fas fa-circle-question text-muted' };

const sites = ref([]);
const sitesLoaded = ref(false);
const shown = ref(null);       // the last answer with the site and period it belongs to
const loading = ref(false);
const loadError = ref('');     // what could not be loaded
const saving = ref('');
const nowTick = ref(Date.now());

const view = computed(() => parseView(route.query));
// An address naming a site this account cannot see opens its first site instead.
const site = computed(() => sites.value.find((item) => item.uid === view.value.site) ?? sites.value[0] ?? null);
const timeZone = computed(() => site.value?.timezone || DEFAULT_ZONE);
const today = computed(() => localDateISO(timeZone.value, new Date(nowTick.value)));
const dates = computed(() => viewDates(view.value, timeZone.value, nowTick.value));
const key = computed(() => (site.value ? `${site.value.uid} ${dates.value.from} ${dates.value.to}` : ''));
const outdated = computed(() => shown.value?.key !== key.value);

// Everything below describes the answer on screen, also while the next one loads.
const built = computed(() => buildReport(shown.value.report, shown.value.dates));
const hasFigures = computed(() => built.value.quality.length > 0 || built.value.flow !== null);
const savable = computed(() => Boolean(shown.value) && !outdated.value && !saving.value && hasFigures.value);
const outcome = computed(() => headline(built.value));
const coverage = computed(() => coverageText(built.value));
const facts = computed(() => factTexts(shown.value.report, built.value));
const running = computed(() => runningUntil(shown.value.report, shown.value.dates));
const amounts = computed(() => amountRows(built.value));
const shortGaps = computed(() => shortGapsText(shown.value.report.short_gaps));
const gaps = computed(() => shown.value.report.gaps.map((gap) => {
  const row = gapRow(gap, shown.value.report);
  return { key: row.key, title: row.span, detail: `${row.lasted}, ${row.missing}`, text: row.cause, note: row.note };
}));
const episodes = computed(() => longestFirst(shown.value.report.episodes.map((episode) => episodeRow(episode, shown.value.report))).map((row) => ({
  key: row.key, title: `${row.label}, ${row.from}`, detail: `${row.lasted}${row.minutes ? `, ${row.count}` : ''}`, text: `${row.peak} (${row.limit})`, strong: true,
})));

const setView = (patch) => router.replace({ query: viewQuery({ ...view.value, ...patch }) });

// Only the newest request may write: quick choices overlap.
let newest = 0;
async function load() {
  if (!site.value) return;
  const seq = ++newest;
  const asked = { key: key.value, site: site.value, dates: dates.value };
  loading.value = true;
  try {
    const report = await generateReport({ site_uid: asked.site.uid, period_from: asked.dates.from, period_to: asked.dates.to });
    if (seq !== newest) return;
    shown.value = { ...asked, report };
    loadError.value = '';
  } catch (e) {
    if (seq !== newest) return;
    logger.error('Failed to load the report:', e);
    loadError.value = 'Laporan';
    // Figures of another site or period must not stand in for this one.
    if (outdated.value) shown.value = null;
  } finally {
    if (seq === newest) loading.value = false;
  }
}

async function loadSites() {
  try {
    const answer = await getSites({ per_page: 100 });
    sites.value = filterSitesByUser(answer?.items || (Array.isArray(answer) ? answer : []));
    sitesLoaded.value = true;
    loadError.value = '';
  } catch (e) {
    logger.error('Failed to load sites:', e);
    loadError.value = 'Daftar lokasi';
  }
}

async function refresh() {
  if (!sites.value.length) await loadSites(); // the watcher below loads the rest
  else {
    const before = key.value;
    nowTick.value = Date.now();
    if (key.value === before) await load(); // past the end of a month the watcher does it
  }
}

async function save(kind) {
  if (!savable.value) return;
  saving.value = kind;
  try {
    // The file makers weigh as much as the rest of the page: fetched when asked for.
    const files = await import('@/Utils/reportExport.js');
    files[`save${kind}`]({ report: shown.value.report, dates: shown.value.dates });
    toast.success(`Laporan tersimpan ke ${kind === 'Pdf' ? 'PDF' : 'Excel'}.`);
  } catch (e) {
    logger.error('Report export failed:', e);
    toast.error(`File ${kind === 'Pdf' ? 'PDF' : 'Excel'} belum bisa dibuat. Muat ulang halaman, lalu coba lagi.`);
  } finally {
    saving.value = '';
  }
}

watch(key, load);
onMounted(loadSites);
</script>
