<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Alarm']"
      title="Alarm"
      subtitle="Kejadian yang perlu ditangani dan riwayatnya. Klik baris untuk rincian."
    >
      <template #actions>
        <button
          type="button"
          class="flex items-center gap-1.5 rounded-lg border border-[#DCE6E6] bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :disabled="loading"
          @click="refresh"
        >
          <i class="fas fa-sync-alt" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
          Muat ulang
        </button>
      </template>
    </PageHeader>

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      Alarm belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>
    <div :class="selected ? 'lg:grid lg:grid-cols-[minmax(0,1fr)_26rem] lg:items-start lg:gap-4 xl:grid-cols-[minmax(0,1fr)_30rem]' : ''">
      <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Daftar alarm" :aria-busy="loading ? 'true' : 'false'">
        <AlarmFilters :view="view" :counts="result.counts" :sites="sites" :compact="!!selected" @change="changeView" />
        <div
          v-if="loading && !result.key"
          class="m-5 mt-0 h-40 animate-pulse rounded-lg bg-[#E3ECEC] motion-reduce:animate-none"
          aria-label="Memuat alarm"
        ></div>
        <template v-else-if="result.key">
          <AlarmList
            v-if="result.items.length"
            :class="outdated ? 'opacity-60' : ''"
            :rows="result.items"
            :selected="view.alarm"
            :tab="result.status"
            :compact="!!selected"
            :now="nowTick"
            @select="open"
          />
          <p v-else class="border-t border-line px-5 py-10 text-center text-[13px] text-muted">{{ emptyText }}</p>
          <div v-if="result.items.length" class="flex flex-wrap items-center justify-between gap-2 border-t border-line px-5 py-2.5 text-[12.5px] text-muted">
            <span class="tabular-nums">{{ rangeText }}</span>
            <div v-if="totalPages > 1" class="flex items-center gap-2">
              <button type="button" :class="PAGE_BUTTON" :disabled="view.page <= 1 || loading" @click="setView({ page: view.page - 1 })">Sebelumnya</button>
              <span class="tabular-nums">Halaman {{ view.page }} dari {{ totalPages }}</span>
              <button type="button" :class="PAGE_BUTTON" :disabled="view.page >= totalPages || loading" @click="setView({ page: view.page + 1 })">Berikutnya</button>
            </div>
          </div>
        </template>
      </section>
      <AlarmPanel
        v-if="selected"
        ref="panel"
        :key="selected.id"
        :alarm="selected"
        :rule="rule"
        :can-operate="isOperator"
        :draft="drafts[selected.id] ?? selected.followup_note ?? ''"
        :saving="saving"
        :now="nowTick"
        @close="close"
        @update:draft="(text) => { drafts[selected.id] = text; }"
        @followup="(note) => act('followup', note)"
        @resolve="(note) => act('resolve', note)"
      />
    </div>
  </AppLayout>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, reactive, ref, watch } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import AlarmFilters from '@/Components/Alarms/AlarmFilters.vue';
import AlarmList from '@/Components/Alarms/AlarmList.vue';
import AlarmPanel from '@/Components/Alarms/AlarmPanel.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useToast } from '@/Composables/useToast';
import {
  alarmKind, alarmRowId, listParams, notifyAlarmsChanged, parseView, viewQuery,
} from '@/Utils/alarms.js';
import logger from '@/Utils/logger';

// The Alarm page: a list by status and, for the chosen alarm, a panel with the
// follow-up form. The whole view lives in the URL, so a link opens the same one
// (?status=&site=&kind=&level=&page=&alarm=<id>; the bell links with ?alarm=).
const { getAlerts, getAlert, getAlertRules, getSites, followupAlert, resolveAlert } = useApi();
const { isOperator } = useAuth();
const toast = useToast();
const route = useRoute();
const router = useRouter();

const PER_PAGE = 20;
const PAGE_BUTTON = 'min-h-[36px] rounded-lg border border-[#DCE6E6] bg-white px-3 font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-40';
const NOTHING = { key: '', status: 'active', page: 1, items: [], total: 0 };

const sites = ref([]);
const result = ref({ ...NOTHING, counts: null }); // the last answer and the view it belongs to
const detail = ref(null);                         // the open alarm, also when it is not on this page
const rules = ref({});                            // site_uid -> its alert rules
const drafts = reactive({});                      // alarm id -> note being written, kept while browsing
const loading = ref(false);
const loadError = ref(false);
const saving = ref(false);
const nowTick = ref(Date.now());
const panel = ref(null);
let timer = null;

const view = computed(() => parseView(route.query));
const listKey = computed(() => JSON.stringify(listParams(view.value, PER_PAGE)));
const outdated = computed(() => result.value.key !== listKey.value);
const totalPages = computed(() => Math.max(1, Math.ceil(result.value.total / PER_PAGE)));
const rangeText = computed(() => {
  const start = (result.value.page - 1) * PER_PAGE + 1;
  return `${start}–${start + result.value.items.length - 1} dari ${result.value.total} alarm`;
});
const emptyText = computed(() => {
  if (view.value.site || view.value.kind || view.value.level) return 'Tidak ada alarm yang cocok dengan filter ini.';
  return {
    active: 'Tidak ada alarm yang menunggu tindak lanjut.',
    acknowledged: 'Tidak ada alarm yang sedang ditindaklanjuti.',
    resolved: 'Belum ada alarm yang selesai.',
  }[view.value.status] ?? 'Belum ada alarm.';
});
const selected = computed(() => {
  const id = view.value.alarm;
  if (!id) return null;
  return detail.value?.id === id ? detail.value : result.value.items.find((row) => row.id === id) ?? null;
});
const rule = computed(() => (rules.value[selected.value?.site_uid] ?? []).find((item) => item.field === selected.value?.field) ?? null);

function setView(patch) {
  router.replace({ query: viewQuery({ ...view.value, ...patch }) });
}
// Another status or filter is another list: back to its first page, panel closed.
const changeView = (patch) => setView({ ...patch, page: 1, alarm: null });
const open = (id) => setView({ alarm: id });

function close() {
  const id = view.value.alarm;
  setView({ alarm: null });
  nextTick(() => document.getElementById(alarmRowId(id))?.focus());
}

function onKey(event) {
  if (event.key === 'Escape' && view.value.alarm) close(); // an unsaved note stays in `drafts`
}

// Only the newest request may write: the timer, the button and a new filter can overlap.
let listSeq = 0;
async function loadList() {
  const seq = ++listSeq;
  const key = listKey.value;
  const { status, page } = view.value;
  loading.value = true;
  nowTick.value = Date.now();
  try {
    const answer = await getAlerts(listParams(view.value, PER_PAGE));
    if (seq !== listSeq) return;
    const items = Array.isArray(answer?.items) ? answer.items : [];
    const total = Number(answer?.total ?? items.length);
    loadError.value = false;
    result.value = { key, status, page, items, total, counts: answer?.counts ?? null };
    // The last alarm of the last page was closed: show the page before it.
    if (!items.length && total > 0 && page > 1) setView({ page: Math.ceil(total / PER_PAGE) });
  } catch (e) {
    if (seq !== listSeq) return;
    logger.error('Failed to load alarms:', e);
    loadError.value = true;
    // Rows of another filter must not stand in for this one.
    if (result.value.key !== key) result.value = { ...NOTHING, counts: result.value.counts };
  } finally {
    if (seq === listSeq) loading.value = false;
  }
}

async function loadDetail() {
  const id = view.value.alarm;
  if (!id) {
    detail.value = null;
    return;
  }
  try {
    const alarm = await getAlert(id);
    if (view.value.alarm === id) detail.value = alarm;
  } catch (e) {
    if (view.value.alarm !== id) return;
    logger.error('Failed to load the alarm:', e);
    if (selected.value) return; // the list's row still says enough
    toast.error(e?.response?.status === 404 ? 'Alarm itu tidak ditemukan.' : 'Alarm itu belum bisa dimuat.');
    setView({ alarm: null });
  }
}

const refresh = () => Promise.all([loadList(), loadDetail()]);

async function loadRules(alarm) {
  const uid = alarm?.site_uid;
  if (!uid || alarmKind(alarm) !== 'compliance' || rules.value[uid]) return;
  try {
    const list = await getAlertRules(uid);
    rules.value = { ...rules.value, [uid]: Array.isArray(list) ? list : [] };
  } catch (e) {
    logger.error('Failed to load the site limits:', e); // the panel leaves the limit out
  }
}

async function act(kind, note) {
  const alarm = selected.value;
  if (!alarm || saving.value) return;
  saving.value = true;
  try {
    if (kind === 'resolve') await resolveAlert(alarm.id, note);
    else await followupAlert(alarm.id, note);
    delete drafts[alarm.id];
    toast.success(kind === 'resolve' ? 'Alarm selesai.' : 'Tindak lanjut tersimpan.');
  } catch (e) {
    logger.error('Failed to save the alarm follow-up:', e);
    // 409: it ended on its own meanwhile; the refresh below shows how.
    toast.error(e?.response?.data?.detail || 'Tindak lanjut belum tersimpan. Coba lagi.');
    if (e?.response?.status !== 409) return;
    delete drafts[alarm.id];
  } finally {
    saving.value = false;
  }
  notifyAlarmsChanged();
  await refresh();
  nextTick(() => panel.value?.focusHeading()); // the pressed button may be gone
}

async function loadSites() {
  try {
    const answer = await getSites({ per_page: 100 });
    sites.value = answer?.items || (Array.isArray(answer) ? answer : []);
  } catch (e) {
    logger.error('Failed to load sites:', e);
  }
}

watch(listKey, loadList);
watch(() => view.value.alarm, loadDetail);
watch(selected, loadRules);
// Focus the panel's heading when an alarm opens (keyboard and screen readers).
watch(() => selected.value?.id, (id) => {
  if (id) nextTick(() => panel.value?.focusHeading());
});

onMounted(() => {
  loadSites();
  refresh();
  timer = setInterval(refresh, 60000);
  window.addEventListener('keydown', onKey);
});
onUnmounted(() => {
  if (timer) clearInterval(timer);
  window.removeEventListener('keydown', onKey);
});
</script>
