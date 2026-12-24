<template>
  <AppLayout>
    <PageHeader :crumb="['Beranda', 'Administrasi', 'Pengaturan']" title="Pengaturan" subtitle="Akun Anda: nama, password, dan email alarm." />

    <div class="grid items-start gap-4 lg:grid-cols-2">
      <div class="space-y-4">
        <section :class="CARD" aria-labelledby="own-account">
          <h3 id="own-account" :class="HEADING">Akun Anda</h3>
          <dl class="mt-3 grid grid-cols-[5rem_minmax(0,1fr)] gap-x-3 gap-y-2.5 text-[13px]">
            <dt class="text-muted">Email</dt>
            <dd class="break-all font-semibold text-ink">{{ user?.email }}</dd>
            <dt class="text-muted">Peran</dt>
            <dd><span class="block font-semibold text-ink">{{ role.label }}</span><span class="block text-muted">{{ role.can }}</span></dd>
            <dt class="text-muted">Lokasi</dt>
            <dd class="font-semibold" :class="isAdmin || user?.sites?.length ? 'text-ink' : 'text-breach'">{{ siteText }}</dd>
          </dl>
          <p class="mt-3 text-xs text-muted">
            <template v-if="isAdmin">Email diganti di halaman <router-link to="/users" class="font-semibold text-primary hover:underline">Pengguna</router-link>.</template>
            <template v-else>Email, peran, dan lokasi diatur oleh admin.</template>
          </p>
          <form class="mt-4 border-t border-line pt-4" novalidate @submit.prevent="saveName">
            <label for="own-name" class="text-[13px] font-semibold text-ink">Nama</label>
            <input
              id="own-name"
              v-model="name"
              type="text"
              autocomplete="name"
              maxlength="120"
              class="mt-1 min-h-[40px] w-full rounded-lg border border-[#DCE6E6] bg-white px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-sm"
              aria-describedby="own-name-note"
            />
            <p id="own-name-note" class="mt-1 text-xs text-muted">Tampil di menu, dan pada alarm serta perawatan yang Anda tangani.</p>
            <button type="submit" class="mt-3" :class="MAIN" :disabled="savingName || !name.trim() || name.trim() === user?.name">{{ savingName ? 'Menyimpan…' : 'Simpan nama' }}</button>
          </form>
        </section>
        <section :class="CARD" aria-labelledby="alarm-email">
          <h3 id="alarm-email" :class="HEADING">Email alarm</h3>
          <div class="mt-1 text-[13px]">
            <template v-if="user?.alarm_email">
              <p class="font-semibold text-ink">Aktif, dikirim ke {{ user.email }}</p>
              <p class="mt-0.5 text-muted">Satu email saat parameter mulai melewati batas di {{ isAdmin ? 'semua lokasi' : 'lokasi Anda' }}. Logger yang mati hanya tampil di web ini.</p>
            </template>
            <template v-else>
              <p class="font-semibold text-ink">Belum aktif</p>
              <p class="mt-0.5 text-muted">Alarm hanya tampil di halaman <router-link to="/alarms" class="font-semibold text-primary hover:underline">Alarm</router-link>.{{ isAdmin ? ' Untuk mengirimnya lewat email, server perlu diberi alamat server email (SMTP).' : '' }}</p>
            </template>
          </div>
        </section>
      </div>
      <div class="space-y-4">
        <section :class="CARD" aria-labelledby="own-password">
          <h3 id="own-password" :class="HEADING">Ganti password</h3>
          <p class="mt-0.5 text-[13px] text-muted">Setelah diganti, perangkat lain yang masih masuk dengan akun ini harus masuk lagi.</p>
          <form class="mt-3 space-y-4" novalidate @submit.prevent="savePassword">
            <input type="text" class="hidden" autocomplete="username" :value="user?.email" tabindex="-1" aria-hidden="true" readonly />
            <PasswordField id="current-password" v-model="current" label="Password sekarang" autocomplete="current-password" :error="wrong.current" />
            <PasswordField id="new-password" v-model="next" label="Password baru" :hint="PASSWORD_RULE" :error="wrong.next" />
            <p v-if="passwordFailed" class="text-[13px] font-semibold text-breach" role="alert">{{ passwordFailed }}</p>
            <button type="submit" :class="MAIN" :disabled="savingPassword || !current || !next">{{ savingPassword ? 'Menyimpan…' : 'Ganti password' }}</button>
          </form>
        </section>
        <section :class="CARD" aria-labelledby="elsewhere">
          <h3 id="elsewhere" :class="HEADING">Diatur di halaman lain</h3>
          <ul class="mt-1 divide-y divide-line text-[13px]">
            <li v-for="item in elsewhere" :key="item.to" class="py-2">
              <router-link :to="item.to" class="font-semibold text-primary hover:underline">{{ item.label }}</router-link>
              <span class="block text-muted">{{ item.words }}</span>
            </li>
          </ul>
        </section>
      </div>
    </div>
  </AppLayout>
</template>

<script setup>
import { computed, onMounted, ref } from 'vue';
import AppLayout from '@/Layouts/AppLayout.vue';
import PageHeader from '@/Components/PageHeader.vue';
import PasswordField from '@/Components/PasswordField.vue';
import { useApi } from '@/Composables/useApi';
import { useAuth } from '@/Composables/useAuth';
import { useToast } from '@/Composables/useToast';
import { PASSWORD_RULE, passwordError, roleOf } from '@/Utils/accounts.js';
import { sortSites } from '@/Utils/sites.js';
import logger from '@/Utils/logger';

// The Pengaturan page: what someone can see and change about the own account.
const { getSites, updateProfile, changePassword } = useApi();
const { user, isAdmin, isViewer, filterSitesByUser, keepUser, keepTokens } = useAuth();
const toast = useToast();

const role = computed(() => roleOf(user.value?.role));
const siteNames = ref([]);
const siteText = computed(() => {
  if (isAdmin.value) return 'Semua lokasi';
  const count = user.value?.sites?.length ?? 0;
  if (!count) return 'Belum diberi lokasi. Hubungi admin supaya data bisa tampil.';
  return siteNames.value.join(', ') || `${count} lokasi`;
});
async function loadSites() {
  if (isAdmin.value) return;
  try {
    const list = await getSites();
    siteNames.value = sortSites(filterSitesByUser(Array.isArray(list) ? list : list?.items ?? [])).map((site) => site.name);
  } catch (e) {
    logger.error('Failed to load sites:', e);   // the number of sites is shown instead
  }
}

const elsewhere = computed(() => [
  { to: '/sites', label: 'Baku mutu dan peringatan dini', words: `${isViewer.value ? 'Dilihat' : 'Diatur'} per lokasi di halaman Lokasi, tab Baku mutu.` },
  ...(isViewer.value ? [] : [{ to: '/devices', label: 'Sensor dan jadwal perawatan', words: 'Dicatat per lokasi di halaman Perangkat.' }]),
  ...(isAdmin.value ? [{ to: '/users', label: 'Akun dan akses lokasi', words: 'Diatur di halaman Pengguna.' }] : []),
]);

// ── Name ────────────────────────────────────────────────────────────

const name = ref(user.value?.name ?? '');
const savingName = ref(false);
async function saveName() {
  if (savingName.value || !name.value.trim()) return;
  savingName.value = true;
  try {
    const saved = await updateProfile({ name: name.value.trim() });
    keepUser({ name: saved.name });
    name.value = saved.name;
    toast.success('Nama disimpan.');
  } catch (e) {
    logger.error('Failed to save the name:', e);
    toast.error('Nama belum tersimpan. Periksa koneksi, lalu coba lagi.');
  } finally {
    savingName.value = false;
  }
}

// ── Password ────────────────────────────────────────────────────────

const current = ref('');
const next = ref('');
const wrong = ref({});
const passwordFailed = ref('');
const savingPassword = ref(false);
async function savePassword() {
  if (savingPassword.value) return;
  passwordFailed.value = '';
  const same = next.value && next.value === current.value ? 'Password baru masih sama dengan yang sekarang.' : '';
  wrong.value = { next: passwordError(next.value) || same };
  if (wrong.value.next) return;
  savingPassword.value = true;
  try {
    // Every session with the old password ends; this one goes on with new tokens.
    keepTokens(await changePassword({ current_password: current.value, new_password: next.value }));
    current.value = '';
    next.value = '';
    toast.success('Password diganti.');
  } catch (e) {
    logger.error('Failed to change the password:', e);
    if (e?.response?.status === 400) wrong.value = { current: 'Password sekarang salah.' };
    else passwordFailed.value = 'Password belum diganti. Periksa koneksi, lalu coba lagi.';
  } finally {
    savingPassword.value = false;
  }
}

onMounted(loadSites);

const CARD = 'rounded-xl border border-[#DCE6E6] bg-white px-4 py-4 sm:px-5';
const HEADING = 'text-[15px] font-bold text-ink';
const MAIN = 'min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
</script>
