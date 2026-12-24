<script setup>
import { computed, ref } from 'vue';
import SidePanel from '@/Components/SidePanel.vue';
import AccountForm from '@/Components/Accounts/AccountForm.vue';
import PasswordReset from '@/Components/Accounts/PasswordReset.vue';
import { useToast } from '@/Composables/useToast';
import { madeOn, roleOf, signInText } from '@/Utils/accounts.js';

// One account: what it may do, which sites it sees, and what an admin can change about it.
const props = defineProps({
  account: { type: Object, required: true },      // from buildAccounts
  sites: { type: Array, required: true },
  own: { type: Boolean, default: false },
  form: { type: String, default: '' },            // 'edit' or 'password'
  handover: { type: Object, default: null },      // {email, password} just set, shown once
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['close', 'open-form', 'cancel', 'save', 'save-password', 'set-active', 'delete', 'dirty']);

const shell = ref(null);
defineExpose({ focusHeading: () => shell.value?.focusHeading() });
const toast = useToast();
const role = computed(() => roleOf(props.account.role));
const message = computed(() => (props.handover ? signInText(props.handover, window.location.origin) : ''));

async function copy() {
  try {
    await navigator.clipboard.writeText(message.value);
    toast.success('Data masuk disalin.');
  } catch {
    toast.error('Tidak bisa menyalin. Pilih teksnya lalu salin sendiri.');
  }
}
const PLAIN = 'min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
</script>

<template>
  <SidePanel
    ref="shell"
    :title="account.name"
    :status="account.is_active ? `${role.label}${own ? ', akun Anda' : ''}` : 'Tidak aktif, tidak bisa masuk'"
    :status-class="account.is_active ? 'text-muted' : 'text-breach'"
    :label="`Rincian akun ${account.name}`"
    :close-label="`Tutup rincian ${account.name}`"
    back="Pengguna"
    @close="emit('close')"
  >
    <AccountForm
      v-if="form === 'edit'"
      :account="account"
      :sites="sites"
      :own="own"
      :saving="saving"
      :error="error"
      @save="(payload) => emit('save', payload)"
      @cancel="emit('cancel')"
      @dirty="(value) => emit('dirty', value)"
    />
    <PasswordReset
      v-else-if="form === 'password'"
      :account="account"
      :saving="saving"
      :error="error"
      @save="(password) => emit('save-password', password)"
      @cancel="emit('cancel')"
      @dirty="(value) => emit('dirty', value)"
    />
    <div v-else class="space-y-5 text-[13px]">
      <section v-if="handover" class="rounded-lg border border-[#A9C4C5] bg-primary-soft px-4 py-3" aria-label="Data masuk">
        <h3 class="font-bold text-ink">Berikan data masuk ini kepada {{ account.name }}</h3>
        <p class="mt-0.5 text-ink">Salin sekarang. Setelah panel ini ditutup, passwordnya tidak bisa dilihat lagi.</p>
        <p class="mt-2 whitespace-pre-line break-all rounded-lg bg-white px-3 py-2.5 font-mono text-ink">{{ message }}</p>
        <button type="button" class="mt-2" :class="PLAIN" @click="copy">Salin data masuk</button>
      </section>
      <dl class="grid grid-cols-[6rem_minmax(0,1fr)] gap-x-3 gap-y-2.5">
        <dt class="text-muted">Email</dt>
        <dd class="break-all font-semibold text-ink">{{ account.email }}</dd>
        <dt class="text-muted">Peran</dt>
        <dd><span class="block font-semibold text-ink">{{ role.label }}</span><span class="block text-muted">{{ role.can }}</span></dd>
        <dt class="text-muted">Lokasi</dt>
        <dd v-if="account.role === 'admin'" class="font-semibold text-ink">Semua lokasi</dd>
        <dd v-else-if="account.sites.length">
          <ul class="space-y-1">
            <li v-for="site in account.sites" :key="site.uid"><span class="font-semibold text-ink">{{ site.name }}</span> <span class="text-muted">{{ site.company_name }}</span></li>
          </ul>
        </dd>
        <dd v-else class="font-semibold text-breach">Belum diberi lokasi, jadi tidak melihat data apa pun.</dd>
        <dt class="text-muted">Dibuat</dt>
        <dd class="text-ink">{{ madeOn(account) }}</dd>
      </dl>
      <div class="border-t border-line pt-4">
        <div class="flex flex-wrap gap-2">
          <button type="button" :class="PLAIN" @click="emit('open-form', 'edit')">Ubah akun</button>
          <template v-if="!own">
            <button type="button" :class="PLAIN" @click="emit('open-form', 'password')">Ganti password</button>
            <button type="button" :class="PLAIN" :disabled="saving" @click="emit('set-active', !account.is_active)">{{ account.is_active ? 'Nonaktifkan' : 'Aktifkan lagi' }}</button>
            <button type="button" class="min-h-[40px] rounded-lg border border-[#E6C9BC] bg-white px-4 text-[13px] font-semibold text-breach hover:bg-breach-soft disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-breach" :disabled="saving" @click="emit('delete')">Hapus akun</button>
          </template>
        </div>
        <p v-if="own" class="mt-2 text-xs text-muted">Password Anda diganti di halaman <router-link to="/settings" class="font-semibold text-primary hover:underline">Pengaturan</router-link>. Menonaktifkan atau menghapus akun Anda hanya bisa dilakukan admin lain.</p>
        <p v-else class="mt-2 text-xs text-muted">Akun yang dinonaktifkan tidak bisa masuk, tetapi namanya tetap tercatat pada alarm dan perawatan yang pernah ditangani. Kalau dihapus, nama itu ikut hilang.</p>
      </div>
    </div>
  </SidePanel>
</template>
