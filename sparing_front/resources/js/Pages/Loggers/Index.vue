<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Logger']"
      title="Monitoring Logger"
      subtitle="Kondisi logger di tiap lokasi. Klik baris untuk rincian."
    >
      <template #actions>
        <div class="flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
          <span v-if="!groups.length && !loading && !loadError" class="text-muted">{{ summary }}</span>
          <span v-for="group in groups" :key="group.key" class="inline-flex items-center gap-1.5 font-semibold tabular-nums text-ink">
            <span class="h-2 w-2 rounded-full" :class="STATE_META[group.key].dot" aria-hidden="true"></span>
            {{ group.rows.length }} {{ group.label.toLowerCase() }}
          </span>
          <button
            type="button"
            class="flex items-center gap-1.5 rounded-lg border border-[#DCE6E6] bg-white px-3 py-1.5 font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            :disabled="loading"
            @click="reload"
          >
            <i class="fas fa-sync-alt" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
            Muat ulang
          </button>
        </div>
      </template>
    </PageHeader>

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      Diagnosis logger belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>
    <div
      v-if="loading && !rows.length"
      class="h-40 animate-pulse rounded-xl bg-[#E3ECEC] motion-reduce:animate-none"
      aria-busy="true"
      aria-label="Memuat diagnosis logger"
    ></div>
    <div
      v-else-if="rows.length"
      :class="selectedRow ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start lg:gap-4 xl:grid-cols-[minmax(0,1fr)_33rem]' : ''"
    >
      <LoggerList
        :rows="rows"
        :incidents-by-site="incidentsBySite"
        :selected="selectedUid"
        :compact="!!selectedRow"
        :history-failed="historyFailed"
        :now="nowTick"
        @select="select"
      />
      <LoggerPanel
        v-if="selectedRow"
        ref="panel"
        :key="selectedRow.site_uid"
        :row="selectedRow"
        :tab="activeTab"
        :incidents="incidentsBySite[selectedRow.site_uid] || []"
        :history-failed="historyFailed"
        :events="selectedEvents.list"
        :events-status="selectedEvents.status"
        :events-has-more="selectedEvents.more"
        :klhk="selectedKlhk"
        :now="nowTick"
        @close="close"
        @update:tab="setTab"
        @more-events="loadEvents(selectedRow.site_uid, true)"
        @retry-events="loadEvents(selectedRow.site_uid)"
        @retry-history="refresh"
        @retry-klhk="loadKlhk(selectedRow.site_uid)"
        @download-klhk="downloadKlhk"
      />
    </div>
    <p v-else-if="!loadError" class="rounded-xl border border-[#DCE6E6] bg-white px-4 py-6 text-[13px] text-muted">
      Belum ada lokasi yang bisa ditampilkan.
    </p>

    <UnknownLoggers v-if="isAdmin" :rejections="unknownRejections" />
  </AppLayout>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import LoggerList from '@/Components/Loggers/LoggerList.vue';
import LoggerPanel from '@/Components/Loggers/LoggerPanel.vue';
import UnknownLoggers from '@/Components/Loggers/UnknownLoggers.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { STATE_META, groupRows, panelTabs, rowDomId, summaryText } from '@/Utils/loggerDiagnosis.js';
import { KLHK_DAYS } from '@/Utils/klhk.js';
import logger from '@/Utils/logger';

// The Logger page: a grouped list and, for the chosen logger, a panel with
// tabs. The open logger and tab live in the URL
// (?logger=<site_uid>&tab=<tab>) so a link opens the same view.
const { getLoggerDiagnosis, getLoggerIncidents, getLoggerRejections, getLoggerEvents, getKlhkDeliveries } = useApi();
const { isAdmin } = useAuth();
const route = useRoute();
const router = useRouter();

const EVENTS_PER_PAGE = 100;
const NO_EVENTS = { list: [], page: 0, more: false, status: 'idle' };
const NO_KLHK = { history: null, status: 'idle', saving: '' };

const rows = ref([]);
const incidents = ref([]);
const rejections = ref([]);
const loading = ref(false);
const loadError = ref(false);
const historyFailed = ref(false);
const eventsBySite = ref({}); // site_uid -> { list, page, more, status }
const klhkBySite = ref({});   // site_uid -> { history, status, saving }
const nowTick = ref(Date.now());
const panel = ref(null);
let timer = null;

const groups = computed(() => groupRows(rows.value));
const summary = computed(() => summaryText(rows.value));
const incidentsBySite = computed(() => {
  const map = {};
  for (const incident of incidents.value) (map[incident.site_uid] ||= []).push(incident);
  return map;
});
const unknownRejections = computed(() => rejections.value.filter((r) => !r.site_uid));

const selectedUid = computed(() => (typeof route.query.logger === 'string' ? route.query.logger : null));
const selectedRow = computed(() => rows.value.find((r) => r.site_uid === selectedUid.value) ?? null);
const activeTab = computed(() => {
  const want = typeof route.query.tab === 'string' ? route.query.tab : 'ringkasan';
  return selectedRow.value && panelTabs(selectedRow.value).some((t) => t.key === want) ? want : 'ringkasan';
});
const selectedEvents = computed(() => (selectedUid.value && eventsBySite.value[selectedUid.value]) || NO_EVENTS);
const selectedKlhk = computed(() => (selectedUid.value && klhkBySite.value[selectedUid.value]) || NO_KLHK);

function setQuery(uid, tab) {
  const query = { ...route.query };
  if (uid) {
    query.logger = uid;
    query.tab = tab;
  } else {
    delete query.logger;
    delete query.tab;
  }
  router.replace({ query });
}

function select(uid) {
  if (uid !== selectedUid.value) setQuery(uid, activeTab.value);
}

function setTab(tab) {
  if (selectedUid.value) setQuery(selectedUid.value, tab);
}

function close() {
  const uid = selectedUid.value;
  setQuery(null);
  nextTick(() => document.getElementById(rowDomId(uid))?.focus());
}

function onKey(event) {
  if (event.key === 'Escape' && selectedUid.value) close();
}

// Only the newest refresh may write: the timer and the button can overlap.
let refreshSeq = 0;

async function refresh() {
  const seq = ++refreshSeq;
  loading.value = true;
  nowTick.value = Date.now();
  const [diagnosis, history] = await Promise.allSettled([getLoggerDiagnosis(), getLoggerIncidents({ days: 30 })]);
  if (seq !== refreshSeq) return;
  if (diagnosis.status === 'fulfilled') {
    rows.value = Array.isArray(diagnosis.value) ? diagnosis.value : [];
    loadError.value = false;
    // A logger that left the list (deactivated, or a stale link) closes its panel.
    if (selectedUid.value && !selectedRow.value) setQuery(null);
  } else {
    loadError.value = true;
    logger.error('Failed to load logger diagnosis:', diagnosis.reason);
  }
  // The history only colours the strips and fills Riwayat; the rows still say what is wrong.
  historyFailed.value = history.status !== 'fulfilled';
  if (history.status === 'fulfilled') {
    incidents.value = Array.isArray(history.value) ? history.value : [];
  } else {
    logger.error('Failed to load logger incidents:', history.reason);
  }
  loading.value = false;
  // An hour's package can arrive while the tab is open.
  if (selectedRow.value && activeTab.value === 'klhk') loadKlhk(selectedRow.value.site_uid);
  if (isAdmin.value && seq === refreshSeq) {
    try {
      const list = await getLoggerRejections();
      if (seq === refreshSeq) rejections.value = Array.isArray(list) ? list : [];
    } catch (e) {
      if (seq === refreshSeq) rejections.value = [];
      logger.error('Failed to load device rejections:', e);
    }
  }
}

// Log tab (admins): one page per request; loaded once per logger, `more` appends
// the next page, a failure keeps what was loaded and can be retried.
async function loadEvents(uid, more = false) {
  const row = rows.value.find((r) => r.site_uid === uid);
  if (!row?.tech) return;
  const current = eventsBySite.value[uid] ?? NO_EVENTS;
  if (current.status === 'loading' || (!more && current.status === 'ready')) return;
  const page = more ? current.page + 1 : 1;
  eventsBySite.value = { ...eventsBySite.value, [uid]: { ...current, status: 'loading' } };
  try {
    const res = await getLoggerEvents({ site_uid: uid, page, per_page: EVENTS_PER_PAGE });
    const items = Array.isArray(res?.items) ? res.items : [];
    // Events that arrived since page 1 push older ones onto the next page again.
    const known = new Set(more ? current.list.map((event) => event.id) : []);
    const list = more ? [...current.list, ...items.filter((event) => !known.has(event.id))] : items;
    eventsBySite.value = {
      ...eventsBySite.value,
      [uid]: { list, page, more: page * EVENTS_PER_PAGE < Number(res?.total ?? 0), status: 'ready' },
    };
  } catch (e) {
    logger.error('Failed to load logger events:', e);
    eventsBySite.value = { ...eventsBySite.value, [uid]: { ...current, status: 'error' } };
  }
}

// KLHK tab: what is on screen stays until the new answer is there.
const patchKlhk = (uid, change) => {
  klhkBySite.value = { ...klhkBySite.value, [uid]: { ...NO_KLHK, ...klhkBySite.value[uid], ...change } };
};

async function loadKlhk(uid) {
  if (klhkBySite.value[uid]?.status === 'loading') return;
  patchKlhk(uid, { status: 'loading' });
  try {
    patchKlhk(uid, { history: await getKlhkDeliveries({ site_uid: uid, days: KLHK_DAYS }), status: 'ready' });
  } catch (e) {
    logger.error('Failed to load the KLHK deliveries:', e);
    patchKlhk(uid, { status: 'error' });
  }
}

async function downloadKlhk() {
  const { site_uid: uid, timezone } = selectedRow.value;
  patchKlhk(uid, { saving: 'busy' });
  try {
    const [{ downloadPackages }, { items }] = await Promise.all([
      import('@/Utils/klhkExport.js'), getKlhkDeliveries({ site_uid: uid, days: 90 }),
    ]);
    downloadPackages({ items, site: uid, timeZone: timezone || 'Asia/Jakarta' });
    patchKlhk(uid, { saving: '' });
  } catch (e) {
    logger.error('Failed to export the KLHK deliveries:', e);
    patchKlhk(uid, { saving: 'error' });
  }
}

// The button also renews the logs already read; the 60 s timer leaves them alone.
function reload() {
  eventsBySite.value = {};
  refresh();
  if (selectedRow.value && activeTab.value === 'log') loadEvents(selectedRow.value.site_uid);
}

watch([selectedRow, activeTab], ([row, tab]) => {
  if (row && tab === 'log') loadEvents(row.site_uid);
});
// By uid: a refresh replaces every row, and renews this tab itself.
watch([() => selectedRow.value?.site_uid, activeTab], ([uid, tab]) => {
  if (uid && tab === 'klhk') loadKlhk(uid);
});

// Focus the panel's heading when a logger opens (keyboard and screen readers).
watch(selectedUid, (uid, previous) => {
  if (uid && uid !== previous) nextTick(() => panel.value?.focusHeading());
});

onMounted(() => {
  refresh();
  timer = setInterval(refresh, 60000);
  window.addEventListener('keydown', onKey);
});
onUnmounted(() => {
  if (timer) clearInterval(timer);
  window.removeEventListener('keydown', onKey);
});
</script>
