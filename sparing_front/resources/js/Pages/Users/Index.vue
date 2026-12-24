<template>
  <AppLayout>
    <PageHeader
      :crumb="['Beranda', 'Administrasi', 'Pengguna']"
      title="Pengguna"
      subtitle="Akun yang bisa masuk, dan lokasi yang bisa dilihatnya."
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
        <button
          type="button"
          class="flex min-h-[34px] items-center gap-1.5 rounded-lg bg-primary px-3 text-xs font-semibold text-white transition-colors hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
          @click="add"
        >
          <i class="fas fa-plus" aria-hidden="true"></i>
          Tambah akun
        </button>
      </template>
    </PageHeader>

    <p v-if="loadError" class="mb-3 rounded-lg bg-idle px-4 py-3 text-[13px] text-white" role="status">
      Daftar akun belum bisa dimuat. Muat ulang untuk mencoba lagi.
    </p>
    <div v-if="loading && !loaded" class="h-96 animate-pulse rounded-xl bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat akun"></div>
    <div v-else-if="loaded" class="grid items-start gap-4 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)]">
      <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Daftar akun" :aria-busy="loading ? 'true' : 'false'">
        <div class="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-line px-4 py-3 sm:px-5">
          <p class="text-[15px] font-bold text-ink">{{ accounts.length }} akun</p>
          <input
            v-model="search"
            type="search"
            class="min-h-[36px] w-full rounded-lg border border-[#DCE6E6] bg-white px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:w-56 sm:text-[13px]"
            placeholder="Cari nama, email, atau lokasi"
            aria-label="Cari akun"
          />
        </div>
        <AccountList :accounts="accounts" :search="search" :selected="selected?.uid ?? null" :me="me?.id ?? null" @select="select" />
      </section>
      <SidePanel
        v-if="form === 'new'"
        ref="panel"
        title="Tambah akun"
        label="Tambah akun"
        close-label="Tutup formulir"
        back="Pengguna"
        @close="close"
      >
        <AccountForm :sites="sites" :saving="saving" :error="saveError" @save="create" @cancel="close" @dirty="(value) => { dirty = value; }" />
      </SidePanel>
      <AccountPanel
        v-else-if="selected"
        ref="panel"
        :key="selected.uid"
        :account="selected"
        :sites="sites"
        :own="selected.id === me?.id"
        :form="form"
        :handover="handover?.uid === selected.uid ? handover : null"
        :saving="saving"
        :error="saveError"
        @close="close"
        @open-form="openForm"
        @cancel="mayLeave"
        @save="saveChanges"
        @save-password="savePassword"
        @set-active="setActive"
        @delete="remove"
        @dirty="(value) => { dirty = value; }"
      />
      <SiteAccess v-else :sites="sites" :accounts="accounts" @select="select" />
    </div>
  </AppLayout>
</template>

<script setup>
import { nextTick, onMounted, ref } from 'vue';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import SidePanel from '@/Components/SidePanel.vue';
import AccountForm from '@/Components/Accounts/AccountForm.vue';
import AccountList from '@/Components/Accounts/AccountList.vue';
import AccountPanel from '@/Components/Accounts/AccountPanel.vue';
import SiteAccess from '@/Components/Accounts/SiteAccess.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useConfirm } from '@/Composables/useConfirm';
import { useSidePanel } from '@/Composables/useSidePanel';
import { useToast } from '@/Composables/useToast';
import { buildAccounts, rowDomId } from '@/Utils/accounts.js';
import { sortSites } from '@/Utils/sites.js';
import logger from '@/Utils/logger';

// The Pengguna page (admins only): the accounts, who sees which site, and a panel for
// the chosen account. The open account lives in the URL (?akun=).
const { getUsers, getSites, createUser, updateUser, deleteUser } = useApi();
const { user: me, filterSitesByUser, keepUser } = useAuth();
const { confirm } = useConfirm();
const toast = useToast();

const accounts = ref([]);
const sites = ref([]);
const search = ref('');
const loaded = ref(false);
const loading = ref(false);
const loadError = ref(false);
const form = ref('');            // 'new', 'edit' or 'password'
const saving = ref(false);
const saveError = ref('');
const handover = ref(null);      // the sign-in data just made, until the panel moves on

function endForms() {
  form.value = '';
  saveError.value = '';
  handover.value = null;
}
const { panel, dirty, selected, leave, mayLeave, show, select, close } = useSidePanel({
  items: accounts, param: 'akun', endForms, extra: () => (form.value === 'new' ? 'new' : ''), rowId: rowDomId,
});

async function load() {
  loading.value = true;
  try {
    const [list, places] = await Promise.all([getUsers(), getSites()]);
    sites.value = sortSites(filterSitesByUser(Array.isArray(places) ? places : places?.items ?? []));
    accounts.value = buildAccounts(list.users, sites.value);
    loaded.value = true;
    loadError.value = false;
  } catch (e) {
    logger.error('Failed to load the accounts:', e);
    loadError.value = true;
  } finally {
    loading.value = false;
  }
}

async function add() {
  if (form.value === 'new' || !await mayLeave()) return;
  await show('');
  form.value = 'new';
}
async function openForm(name) {
  if (await mayLeave()) form.value = name;
}

const SERVER_WORDS = {
  'Email already in use': 'Email ini sudah dipakai akun lain.',
  'Unknown site': 'Salah satu lokasi sudah tidak ada. Muat ulang halaman.',
  'User not found': 'Akun ini sudah dihapus. Muat ulang halaman.',
};
const reason = (error, otherwise) => {
  const detail = error?.response?.data?.detail;
  if (SERVER_WORDS[detail]) return SERVER_WORDS[detail];
  if (error?.response?.status === 422 && detail?.[0]?.loc?.includes('email')) return 'Periksa lagi penulisan emailnya.';
  return otherwise;
};

/** Saves, then shows the account as it is now; what went wrong is said in the form. */
async function save(write, done) {
  if (saving.value) return false;
  saving.value = true;
  saveError.value = '';
  try {
    const uid = await write();
    toast.success(done);
    await load();
    leave();
    await show(uid);
    nextTick(() => panel.value?.focusHeading());
    return uid || true;
  } catch (e) {
    logger.error('Failed to save the account:', e);
    saveError.value = reason(e, 'Belum tersimpan. Periksa koneksi, lalu coba lagi.');
    if (!form.value) toast.error(saveError.value);
    return false;
  } finally {
    saving.value = false;
  }
}

async function create(payload) {
  const uid = await save(async () => String((await createUser(payload)).id), 'Akun ditambahkan.');
  if (uid) handover.value = { uid, email: payload.email, password: payload.password };
}
const saveChanges = (payload) => save(async () => {
  const { id, uid } = selected.value;
  if (Object.keys(payload).length) await updateUser(id, payload);
  const { name, email } = payload;
  if (id === me.value?.id) keepUser({ ...(name ? { name } : {}), ...(email ? { email } : {}) });
  return uid;
}, 'Perubahan disimpan.');
async function savePassword(password) {
  const { id, uid, email } = selected.value;
  if (await save(async () => { await updateUser(id, { password }); return uid; }, 'Password diganti.')) handover.value = { uid, email, password };
}
async function setActive(active) {
  const { id, uid, name } = selected.value;
  if (!active && !await confirm(`Nonaktifkan akun ${name}? Akun ini langsung keluar dan tidak bisa masuk lagi sampai diaktifkan.`)) return;
  await save(async () => { await updateUser(id, { is_active: active }); return uid; }, active ? 'Akun aktif lagi.' : 'Akun dinonaktifkan.');
}
async function remove() {
  const { id, name } = selected.value;
  if (!await confirm(`Hapus akun ${name}? Namanya ikut hilang dari alarm dan perawatan yang pernah ditangani.`)) return;
  await save(async () => { await deleteUser(id); return ''; }, 'Akun dihapus.');
}

onMounted(load);
</script>
