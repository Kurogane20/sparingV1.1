<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Administrasi', 'Lokasi']"
      title="Lokasi"
      subtitle="Tempat logger terpasang. Klik lokasi untuk rincian dan baku mutunya."
    >
      <template #actions>
        <button
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg border border-[#DCE6E6] bg-white px-3 text-xs font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          :disabled="loading"
          @click="loadSites"
        >
          <i class="fas fa-sync-alt" :class="{ 'animate-spin': loading }" aria-hidden="true"></i>
          Muat ulang
        </button>
        <button
          v-if="isOperator"
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          @click="add"
        >
          <i class="fas fa-plus" aria-hidden="true"></i>
          Tambah lokasi
        </button>
      </template>
    </PageHeader>

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      Daftar lokasi belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>
    <div v-if="loading && !loaded" class="h-96 animate-pulse rounded-xl bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat lokasi"></div>
    <div v-else-if="loaded" class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Daftar lokasi" :aria-busy="loading ? 'true' : 'false'">
        <h3 class="border-b border-line px-4 py-3 text-[15px] font-bold text-ink sm:px-5">{{ countText }}</h3>
        <SiteList v-if="sites.length" :sites="sites" :selected="selected?.uid ?? null" :now="nowTick" @select="select" />
        <p v-else class="px-5 py-10 text-center text-[13px] text-muted">{{ isAdmin ? 'Tambahkan lokasi pertama supaya logger bisa mengirim data.' : 'Belum ada lokasi yang bisa dilihat akun ini.' }}</p>
      </section>

      <SidePanel
        v-if="adding"
        ref="panel"
        title="Tambah lokasi"
        label="Tambah lokasi"
        close-label="Tutup formulir"
        back="Lokasi"
        @close="close"
      >
        <SiteForm :uids="sites.map((site) => site.uid)" :saving="saving" :error="saveError" @save="save" @cancel="close" @dirty="(value) => { dirty = value; }" />
      </SidePanel>
      <SitePanel
        v-else-if="selected"
        ref="panel"
        :key="selected.uid"
        :site="selected"
        :tabs="tabs"
        :tab="tab"
        :editing="editing"
        :saving="saving"
        :save-error="saveError"
        :can-edit="isOperator"
        :can-delete="isAdmin"
        :now="nowTick"
        @close="close"
        @update:tab="setTab"
        @edit="editing = true"
        @cancel="cancelEdit"
        @save="save"
        @delete="remove"
        @dirty="(value) => { dirty = value; }"
      />
      <section v-else-if="sites.length" class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white lg:sticky lg:top-0" aria-label="Peta">
        <div class="h-72 lg:h-[min(34rem,calc(100dvh-16rem))]"><SiteMap :sites="sites" @select="select" /></div>
        <p v-if="unplaced.length" class="border-t border-line px-4 py-2.5 text-[13px] text-muted sm:px-5">
          Belum ada koordinat, jadi tidak tampil di peta:
          <template v-for="(site, i) in unplaced" :key="site.uid"><button type="button" class="font-semibold text-primary hover:underline" @click="select(site.uid)">{{ site.name }}</button>{{ i < unplaced.length - 1 ? ', ' : '.' }}</template>
        </p>
      </section>
    </div>
  </AppLayout>
</template>

<script setup>
import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import SidePanel from '@/Components/SidePanel.vue';
import SiteMap from '@/Components/SiteMap.vue';
import SiteForm from '@/Components/Sites/SiteForm.vue';
import SiteList from '@/Components/Sites/SiteList.vue';
import SitePanel from '@/Components/Sites/SitePanel.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useConfirm } from '@/Composables/useConfirm';
import { useToast } from '@/Composables/useToast';
import { hasPoint, rowDomId, sortSites } from '@/Utils/sites.js';
import logger from '@/Utils/logger';

// The Lokasi page: the sites this account may see, a map of them, and a panel for
// the chosen one. The open site and tab live in the URL (?site=&tab=).
const { getSites, createSite, updateSite, deleteSite } = useApi();
const { isAdmin, isOperator, filterSitesByUser } = useAuth();
const { confirm, state: question } = useConfirm();
const toast = useToast();
const route = useRoute();
const router = useRouter();

const sites = ref([]);
const loaded = ref(false);
const loading = ref(false);
const loadError = ref(false);
const adding = ref(false);
const editing = ref(false);
const dirty = ref(false);     // the open form holds something not saved yet
const saving = ref(false);
const saveError = ref('');
const nowTick = ref(Date.now());
const panel = ref(null);
let timer = null;

const query = (key) => (typeof route.query[key] === 'string' ? route.query[key] : '');
const selected = computed(() => sites.value.find((site) => site.uid === query('site')) ?? null);
const tabs = computed(() => [
  { key: 'ringkasan', label: 'Ringkasan' }, { key: 'baku-mutu', label: 'Baku mutu' },
  ...(isAdmin.value ? [{ key: 'kunci', label: 'Kunci logger' }] : []),
]);
const tab = computed(() => (tabs.value.some((item) => item.key === query('tab')) ? query('tab') : 'ringkasan'));
const unplaced = computed(() => sites.value.filter((site) => !hasPoint(site)));
const countText = computed(() => {
  const off = sites.value.filter((site) => !site.is_active).length;
  return `${sites.value.length} lokasi${off ? `, ${off} tidak dipantau` : ''}`;
});

async function loadSites() {
  loading.value = true;
  nowTick.value = Date.now();
  try {
    const list = await getSites();
    // The server already leaves out sites of others; the account's own list still applies.
    sites.value = sortSites(filterSitesByUser(Array.isArray(list) ? list : list?.items ?? []));
    loaded.value = true;
    loadError.value = false;
  } catch (e) {
    logger.error('Failed to load sites:', e);
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

// ── The panel ───────────────────────────────────────────────────────

/** False when someone wants to keep typing. */
async function mayLeave() {
  if (dirty.value && !await confirm('Perubahan belum disimpan. Tutup tanpa menyimpan?')) return false;
  endForms();
  return true;
}
function endForms() {
  dirty.value = false;
  adding.value = false;
  editing.value = false;
  saveError.value = '';
}
const show = (uid, name) => router.replace({
  query: { ...(uid ? { site: uid } : {}), ...(uid && name && name !== 'ringkasan' ? { tab: name } : {}) },
});

async function select(uid) {
  if ((uid !== selected.value?.uid || adding.value) && await mayLeave()) await show(uid, tab.value);
}
async function setTab(name) {
  if (name !== tab.value && await mayLeave()) await show(selected.value.uid, name);
}
async function close() {
  const uid = selected.value?.uid;
  if (!await mayLeave()) return;
  await show('');
  nextTick(() => uid && document.getElementById(rowDomId(uid))?.focus());
}
async function add() {
  if (adding.value || !await mayLeave()) return;
  await show('');
  adding.value = true;
}
async function cancelEdit() {
  await mayLeave();
}

const SERVER_WORDS = {
  'uid exists': 'UID ini sudah dipakai lokasi lain.',
  'Site has readings': 'Lokasi ini sudah punya data, jadi tidak bisa dihapus.',
  'Site has devices': 'Lokasi ini masih punya perangkat. Hapus dulu di halaman Perangkat.',
};
const reason = (error, otherwise) => SERVER_WORDS[error?.response?.data?.detail] ?? otherwise;

async function save(payload) {
  if (saving.value) return;
  saving.value = true;
  saveError.value = '';
  const uid = adding.value ? payload.uid : selected.value.uid;
  try {
    if (adding.value) await createSite(payload);
    else if (Object.keys(payload).length) await updateSite(uid, payload);
    toast.success(adding.value ? 'Lokasi ditambahkan.' : 'Perubahan disimpan.');
    await loadSites();
    endForms();
    await show(uid);
  } catch (e) {
    logger.error('Failed to save the site:', e);
    saveError.value = reason(e, 'Belum tersimpan. Periksa koneksi, lalu coba lagi.');
  } finally {
    saving.value = false;
  }
}

async function remove() {
  const site = selected.value;
  if (!await confirm(`Hapus lokasi ${site.name}? Baku mutu dan pengaturannya ikut terhapus.`)) return;
  try {
    await deleteSite(site.uid);
    toast.success('Lokasi dihapus.');
    await show('');
    await loadSites();
  } catch (e) {
    logger.error('Failed to delete the site:', e);
    toast.error(reason(e, 'Lokasi gagal dihapus. Coba lagi.'));
  }
}

const onKey = (event) => {
  // With the confirm dialog open, Esc is not meant for the panel behind it.
  if (event.key === 'Escape' && !question.value.visible && (selected.value || adding.value)) close();
};
watch(() => (adding.value ? 'new' : selected.value?.uid), (open, before) => {
  if (open && open !== before) nextTick(() => panel.value?.focusHeading());
});

onBeforeRouteLeave(mayLeave);
onMounted(() => {
  loadSites();
  timer = setInterval(loadSites, 60000);
  window.addEventListener('keydown', onKey);
});
onUnmounted(() => {
  clearInterval(timer);
  window.removeEventListener('keydown', onKey);
});
</script>
