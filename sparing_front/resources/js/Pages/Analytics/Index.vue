<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Data', 'Analisis']"
      title="Analisis"
      subtitle="Rangkuman semua bacaan satu lokasi dalam satu periode."
    >
      <template #actions>
        <button type="button" :class="ACTION" :disabled="loading" @click="refresh">
          <i class="fas fa-sync-alt" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
          Muat ulang
        </button>
        <button type="button" :class="ACTION" :disabled="Boolean(saving) || outdated || !fields.length" @click="save('Pdf')">
          <i class="fas fa-file-pdf" aria-hidden="true"></i>
          {{ saving === 'Pdf' ? 'Menyiapkan…' : 'Unduh PDF' }}
        </button>
        <button
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :disabled="Boolean(saving) || outdated || !fields.length"
          @click="save('Excel')"
        >
          <i class="fas fa-file-excel" aria-hidden="true"></i>
          {{ saving === 'Excel' ? 'Menyiapkan…' : 'Unduh Excel' }}
        </button>
      </template>
    </PageHeader>

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      {{ loadError }} belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>

    <div v-if="site" class="space-y-4" :aria-busy="loading ? 'true' : 'false'">
      <section class="rounded-xl border border-[#DCE6E6] bg-white" aria-label="Lokasi dan periode">
        <div class="grid grid-cols-2 gap-2 px-4 py-3 sm:px-5 lg:flex lg:flex-wrap lg:items-center">
          <select
            class="col-span-2 min-h-[36px] w-full min-w-0 rounded-lg border border-[#DCE6E6] bg-white px-2.5 text-base text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px] lg:w-auto lg:max-w-[16rem]"
            aria-label="Lokasi"
            :value="site.uid"
            @change="setView({ site: $event.target.value, param: '' })"
          >
            <option v-for="item in sites" :key="item.uid" :value="item.uid">{{ item.name }}</option>
          </select>
          <PeriodPicker :period="view.period" :dates="dates" :today="today" :max-days="MAX_DAYS" @change="setView" />
        </div>
        <p v-if="shown" class="border-t border-line px-4 py-2.5 text-[13px] text-muted sm:px-5">
          <b class="font-semibold text-ink">{{ periodText(shown.dates) }}</b>, jam {{ zoneName(shown.timeZone) }}. {{ facts }}
        </p>
      </section>

      <div v-if="loading && !shown" class="h-96 animate-pulse rounded-xl bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat analisis"></div>
      <div v-else-if="shown && fields.length" class="space-y-4" :class="outdated ? 'opacity-60' : ''">
        <ParameterCards
          :analysis="shown.analysis"
          :fields="fields"
          :model-value="param"
          :dates="shown.dates"
          :time-zone="shown.timeZone"
          :step="tableStep"
          @update:model-value="(field) => setView({ param: field })"
        />

        <section class="rounded-xl border border-[#DCE6E6] bg-white" :aria-label="`Analisis ${name}`">
          <div class="px-4 pb-4 pt-4 sm:px-5">
            <h3 class="text-[15px] font-bold text-ink">{{ name }} {{ chartStep === 'day' ? 'per hari' : 'per jam' }}</h3>
            <p class="mb-3 mt-0.5 text-[13px]" :class="figure.breach ? 'font-semibold text-breach' : 'text-muted'">{{ verdictText(figure, param, dayCells) }}</p>
            <RangeChart :cells="chartCells" :field="param" :rule="asRule(figure)" :label="`Grafik ${name}, ${periodText(shown.dates)}`" />
          </div>
          <dl class="grid grid-cols-2 gap-x-4 gap-y-3 border-t border-line px-4 py-4 sm:px-5 lg:grid-cols-[repeat(auto-fit,minmax(9rem,1fr))]">
            <div v-for="item in numbers" :key="item.label" class="min-w-0">
              <dt class="text-xs text-muted">{{ item.label }}</dt>
              <dd class="mt-0.5 text-[15px] font-bold text-ink tabular-nums">{{ item.value }}</dd>
              <dd v-if="item.note" class="text-xs text-muted">{{ item.note }}</dd>
            </div>
          </dl>
        </section>

        <section v-if="pattern" class="rounded-xl border border-[#DCE6E6] bg-white px-4 py-4 sm:px-5" aria-label="Pola dalam sehari">
          <h3 class="text-[15px] font-bold text-ink">Pola {{ name }} dalam sehari</h3>
          <p class="mb-3 mt-0.5 text-[13px] text-muted">{{ pattern }}</p>
          <RangeChart :cells="patternCells" :field="param" :rule="asRule(figure)" :height="200" :label="`Grafik pola ${name} per jam dalam sehari`" />
        </section>

        <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" :aria-label="`Tabel ${name}`">
          <h3 class="border-b border-line px-4 py-3 text-[15px] font-bold text-ink sm:px-5">{{ name }} dalam angka</h3>
          <StepTable :cells="tableCells" :figure="figure" :site="shown.site.uid" :step="tableStep" :label="`${name} ${tableStep === 'day' ? 'per hari' : 'per jam'}`" />
        </section>
      </div>
      <div v-else-if="shown" class="rounded-xl border border-[#DCE6E6] bg-white px-5 py-10 text-center text-[13px] text-muted">
        <p>Server tidak menyimpan bacaan dari lokasi ini pada periode ini.</p>
        <router-link :to="{ path: '/loggers', query: { logger: shown.site.uid } }" class="mt-2 inline-block font-semibold text-primary hover:underline">Lihat keadaan logger lokasi ini</router-link>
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
import PeriodPicker from '@/Components/PeriodPicker.vue';
import ParameterCards from '@/Components/Analytics/ParameterCards.vue';
import RangeChart from '@/Components/Analytics/RangeChart.vue';
import StepTable from '@/Components/Analytics/StepTable.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useToast } from '@/Composables/useToast';
import {
  MAX_DAYS, amountText, asRule, changeText, chosenParameter, countText, dayPattern, momentText, parameters, parseView, patternText,
  periodCells, receivedText, unfittedText, verdictText, viewQuery, withUnit,
} from '@/Utils/analytics.js';
import { localDateISO } from '@/Utils/dashboardStatus.js';
import { DEFAULT_ZONE, columnLabel, dayCount, periodBounds, periodDates, periodText, valueText, zoneName } from '@/Utils/history.js';
import logger from '@/Utils/logger';

// The Analisis page: one site over one period, from every reading the server holds
// (not a sample). The view lives in the URL (?site=&period=&from=&to=&param=).
const { getPeriodAnalysis, getSites } = useApi();
const { filterSitesByUser } = useAuth();
const toast = useToast();
const route = useRoute();
const router = useRouter();

const ACTION = 'flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#DCE6E6] bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
const HOURLY_CHART_DAYS = 8;   // longer periods are drawn per day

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
const dates = computed(() => periodDates(view.value, timeZone.value, nowTick.value));
const key = computed(() => (site.value ? `${site.value.uid} ${dates.value.from} ${dates.value.to}` : ''));
const outdated = computed(() => shown.value?.key !== key.value);

// Everything below describes the answer on screen, also while the next one loads.
const available = computed(() => parameters(shown.value?.analysis));
const fields = computed(() => available.value.shown);
const param = computed(() => (shown.value ? chosenParameter(shown.value.analysis, fields.value, view.value.param) : ''));
const figure = computed(() => shown.value.analysis.fields[param.value]);
const name = computed(() => columnLabel(param.value));
const facts = computed(() => [
  receivedText(shown.value.analysis),
  shown.value.analysis.received ? 'Nilai yang diragukan, kalibrasi, dan alat berhenti tidak ikut dihitung.' : '',
  unfittedText(available.value.unfitted),
].filter(Boolean).join(' '));

const days = computed(() => dayCount(shown.value.dates));
const tableStep = computed(() => (days.value > 1 ? 'day' : 'hour'));
const chartStep = computed(() => (days.value > HOURLY_CHART_DAYS ? 'day' : 'hour'));
const cellsPer = (step) => periodCells(shown.value.analysis, param.value, { ...shown.value, step });
const dayCells = computed(() => cellsPer('day'));
const hourCells = computed(() => cellsPer('hour'));
const tableCells = computed(() => (tableStep.value === 'day' ? dayCells.value : hourCells.value));
const chartCells = computed(() => (chartStep.value === 'day' ? dayCells.value : hourCells.value));
const patternCells = computed(() => dayPattern(shown.value.analysis, param.value, shown.value.timeZone));
// One or two days do not make a pattern.
const pattern = computed(() => (dayCells.value.filter((day) => day.count).length >= 3 ? patternText(patternCells.value, param.value) : ''));

const numbers = computed(() => {
  const { avg, median, min, max, p5, p95, count, doubtful, volume_m3: volume } = figure.value;
  if (!count) return [{ label: 'Jumlah bacaan', value: '0', note: doubtful ? `${countText(doubtful)} diragukan` : '' }];
  const zone = shown.value.timeZone;
  return [
    { label: 'Rata-rata', value: withUnit(avg, param.value), note: changeText(figure.value, param.value, shown.value.dates, shown.value.period) },
    { label: 'Nilai tengah', value: withUnit(median, param.value), note: 'Separuh bacaan di bawahnya' },
    { label: 'Tertinggi', value: withUnit(max.value, param.value), note: momentText(max.ts, zone) },
    { label: 'Terendah', value: withUnit(min.value, param.value), note: momentText(min.ts, zone) },
    { label: 'Nilai yang biasa', value: `${valueText(p5)} – ${valueText(p95)}`, note: '90% bacaan ada di rentang ini' },
    ...(volume != null ? [{ label: 'Total volume', value: `${amountText(volume)} m³`, note: 'Tanpa jeda data > 15 menit' }] : []),
    { label: 'Jumlah bacaan', value: countText(count), note: doubtful ? `${countText(doubtful)} lagi diragukan` : '' },
  ];
});

const setView = (patch) => router.replace({ query: viewQuery({ ...view.value, ...patch }) });

// Only the newest request may write: quick choices overlap.
let newest = 0;
async function load() {
  if (!site.value) return;
  const seq = ++newest;
  const asked = { key: key.value, site: site.value, dates: dates.value, period: view.value.period, timeZone: timeZone.value };
  loading.value = true;
  try {
    const analysis = await getPeriodAnalysis(asked.site.uid, periodBounds(asked.dates, asked.timeZone));
    if (seq !== newest) return;
    shown.value = { ...asked, analysis };
    loadError.value = '';
  } catch (e) {
    if (seq !== newest) return;
    logger.error('Failed to load the period analysis:', e);
    loadError.value = 'Analisis';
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
    if (key.value === before) await load(); // past midnight the watcher does it
  }
}

async function save(kind) {
  if (saving.value || !shown.value) return;
  saving.value = kind;
  try {
    // The file makers weigh as much as the rest of the page: fetched when asked for.
    const files = await import('@/Utils/analyticsExport.js');
    files[`save${kind}`]({ ...shown.value, fields: fields.value });
    toast.success(`Analisis tersimpan ke ${kind === 'Pdf' ? 'PDF' : 'Excel'}.`);
  } catch (e) {
    logger.error('Analysis export failed:', e);
    toast.error(`File ${kind === 'Pdf' ? 'PDF' : 'Excel'} belum bisa dibuat. Muat ulang halaman, lalu coba lagi.`);
  } finally {
    saving.value = '';
  }
}

watch(key, load);
onMounted(loadSites);
</script>
