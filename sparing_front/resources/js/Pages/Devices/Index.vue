<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Administrasi', 'Perangkat']"
      title="Perangkat"
      subtitle="Sensor dan logger di tiap lokasi, dan kapan terakhir dirawat."
    >
      <template #actions>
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

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      Data perangkat belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>
    <div v-if="loading && !loaded" class="h-96 animate-pulse rounded-xl bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat perangkat"></div>
    <div v-else-if="loaded" class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Daftar lokasi" :aria-busy="loading ? 'true' : 'false'">
        <h3 class="border-b border-line px-4 py-3 text-[15px] font-bold text-ink sm:px-5">{{ sites.length }} lokasi</h3>
        <SiteRows v-if="sites.length" :sites="sites" :selected="selected?.uid ?? null" @select="(uid) => select(uid)" />
        <p v-else class="px-5 py-10 text-center text-[13px] text-muted">Belum ada lokasi yang bisa dilihat akun ini.</p>
      </section>

      <EquipmentPanel
        v-if="selected"
        ref="panel"
        :key="selected.uid"
        :site="selected"
        :tabs="TABS"
        :tab="tab"
        :form="form"
        :saving="saving"
        :error="saveError"
        :can-edit="isOperator"
        :can-delete="isAdmin"
        @close="close"
        @update:tab="setTab"
        @open="openForm"
        @cancel="mayLeave"
        @record="saveRecord"
        @device="saveDevice"
        @retire="retire"
        @restore="restore"
        @delete="remove"
        @changed="load"
        @dirty="(value) => { dirty = value; }"
      />
      <Schedule v-else-if="sites.length" :sites="sites" :can-edit="isOperator" @select="(uid) => select(uid, 'alat')" />
    </div>
  </AppLayout>
</template>

<script setup>
import { nextTick, onMounted, ref } from 'vue';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import EquipmentPanel from '@/Components/Equipment/EquipmentPanel.vue';
import Schedule from '@/Components/Equipment/Schedule.vue';
import SiteRows from '@/Components/Equipment/SiteRows.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useConfirm } from '@/Composables/useConfirm';
import { useSidePanel } from '@/Composables/useSidePanel';
import { useToast } from '@/Composables/useToast';
import { bareSensor, buildSites, rowDomId, thingLabel } from '@/Utils/equipment.js';
import logger from '@/Utils/logger';

// The Perangkat page: per site what is installed, the maintenance recorded for it,
// and what comes next. Whether a sensor works right now is on Dashboard and Logger.
const { getSites, getDevices, getLoggerStatus, createDevice, updateDevice, deleteDevice, addMaintenanceLog } = useApi();
const { isAdmin, isOperator, filterSitesByUser } = useAuth();
const { confirm } = useConfirm();
const toast = useToast();

const TABS = [{ key: 'alat', label: 'Alat terpasang' }, { key: 'perawatan', label: 'Catatan perawatan' }];
const sites = ref([]);
const loaded = ref(false);
const loading = ref(false);
const loadError = ref(false);
const form = ref(null);      // {kind: 'record', target} or {kind: 'device', device, field}
const saving = ref(false);
const saveError = ref('');
let registered = {};         // sensors registered while the open form was being saved

function endForms() {
  form.value = null;
  saveError.value = '';
  registered = {};
}
const { panel, dirty, selected, tab, leave, mayLeave, show, select, setTab, close } = useSidePanel({
  items: sites, tabs: ref(TABS), endForms, rowId: rowDomId,
});

async function load() {
  loading.value = true;
  try {
    const [list, devices, statuses] = await Promise.all([
      getSites(), getDevices(),
      getLoggerStatus().catch(() => []),   // only says which sensors the loggers read
    ]);
    // The server already leaves out sites of others; the account's own list still applies.
    sites.value = buildSites(filterSitesByUser(Array.isArray(list) ? list : list?.items ?? []), devices, statuses);
    loaded.value = true;
    loadError.value = false;
  } catch (e) {
    logger.error('Failed to load the equipment:', e);
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function openForm(next) {
  if (await mayLeave()) form.value = next;
}

const SERVER_WORDS = {
  'This sensor is already registered': 'Sensor ini sudah dicatat di lokasi ini. Muat ulang halaman untuk melihatnya.',
  'This name or serial number is already in use': 'Nama atau nomor seri ini sudah dipakai alat lain di lokasi ini.',
  'Device has readings': 'Alat ini sudah mengirim data, jadi tidak bisa dihapus.',
  'Device has maintenance records': 'Alat ini punya catatan perawatan, jadi tidak bisa dihapus.',
};
const reason = (error, otherwise) => SERVER_WORDS[error?.response?.data?.detail] ?? otherwise;

/** Saves what a form holds, then shows the result; what went wrong is said in the form. */
async function save(write, done, then = tab.value) {
  if (saving.value) return;
  saving.value = true;
  saveError.value = '';
  const { uid } = selected.value;
  try {
    await write(uid);
    toast.success(done);
    await load();
    leave();
    await show(uid, then);
    nextTick(() => panel.value?.focusHeading());
  } catch (e) {
    logger.error('Failed to save:', e);
    saveError.value = reason(e, 'Belum tersimpan. Periksa koneksi, lalu coba lagi.');
  } finally {
    saving.value = false;
  }
}
const saveRecord = ({ target, body }) => save(async (uid) => {
  let id = target.id ?? registered[target.field];
  if (!id) {   // the first record of a sensor registers it
    ({ id } = await createDevice({ site_uid: uid, ...bareSensor(target.field) }));
    registered[target.field] = id;   // a second try must not register it again
  }
  await addMaintenanceLog(id, body);
}, 'Perawatan dicatat.', 'perawatan');
const saveDevice = (body) => save((uid) => {
  const { device } = form.value;
  if (!device) return createDevice({ site_uid: uid, ...body });
  return Object.keys(body).length ? updateDevice(device.id, body) : null;
}, 'Data alat disimpan.');

async function retire() {
  const { device } = form.value;
  if (!await confirm(`Tandai ${thingLabel(device)} sudah diganti atau dilepas? Catatan perawatannya tetap tersimpan, jadwalnya berhenti.`)) return;
  await save(() => updateDevice(device.id, { is_active: false }), 'Alat ditandai sudah tidak dipakai.');
}
async function remove() {
  const { device } = form.value;
  if (!await confirm(`Hapus ${thingLabel(device)} dari lokasi ini?`)) return;
  await save(() => deleteDevice(device.id), 'Alat dihapus.');
}
async function restore(device) {
  try {
    await updateDevice(device.id, { is_active: true });
    toast.success('Alat dipakai lagi.');
    await load();
  } catch (e) {
    logger.error('Failed to restore a device:', e);
    toast.error(e?.response?.status === 409 ? 'Sensor penggantinya masih dipakai. Tandai itu sudah dilepas dulu.' : 'Belum tersimpan. Coba lagi.');
  }
}

onMounted(load);
</script>
