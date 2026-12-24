<template>
  <div class="flex min-h-dvh flex-col items-center px-4 py-6 sm:justify-center sm:py-10">
    <main class="grid w-full max-w-md overflow-hidden rounded-xl border border-[#DCE6E6] bg-white md:max-w-[860px] md:grid-cols-[minmax(0,21rem)_minmax(0,1fr)]">
      <!-- The band of the dashboard, with the name where the menu has it. -->
      <div class="relative flex flex-col overflow-hidden bg-deep bg-band-deep px-5 py-5 text-[#EAF4F3] sm:px-7 md:min-h-[480px] md:bg-band-tall md:py-7">
        <div class="flex items-center gap-3">
          <span class="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-white/15" aria-hidden="true"><i class="fas fa-water text-base text-white"></i></span>
          <div class="min-w-0">
            <p class="text-base font-bold leading-tight text-white">SPARING Web</p>
            <p class="mt-0.5 text-xs text-[#C6E2DD]">Mitra Mutiara</p>
          </div>
        </div>
        <p class="mt-4 text-[13px] leading-relaxed text-[#C6E2DD] md:mt-10 md:text-[22px] md:font-bold md:leading-snug md:tracking-tight md:text-[#EAF4F3]">Pemantauan kualitas air limbah industri</p>
        <p class="mt-2.5 hidden text-[13px] leading-relaxed text-[#C6E2DD] md:block">pH, TSS, COD, NH₃-N, dan debit, dibaca&nbsp;tiap&nbsp;2&nbsp;menit.</p>

        <!-- A trend under its limit, as on the dashboard. A drawing, no data: anyone can open this page. -->
        <svg class="absolute inset-x-0 bottom-0 hidden h-[200px] w-full md:block" viewBox="0 0 336 200" preserveAspectRatio="xMaxYMax slice" aria-hidden="true" focusable="false">
          <defs>
            <linearGradient id="login-trend" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0" stop-color="#4FC3A1" stop-opacity="0.32" />
              <stop offset="1" stop-color="#4FC3A1" stop-opacity="0" />
            </linearGradient>
          </defs>
          <path d="M0 44H336" stroke="#C6E2DD" stroke-opacity="0.45" stroke-dasharray="4 5" />
          <path :d="`${TREND}V200H0Z`" fill="url(#login-trend)" />
          <path :d="TREND" fill="none" stroke="#4FC3A1" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
          <circle cx="300" cy="98" r="5" fill="#4FC3A1" stroke="#0F5650" stroke-width="2.5" />
        </svg>
      </div>

      <div class="px-5 py-6 sm:px-8 md:flex md:flex-col md:justify-center md:px-12 md:py-10">
        <h1 class="text-[22px] font-bold leading-tight tracking-tight text-ink">Masuk</h1>
        <p v-if="notice" class="mt-3 rounded-lg bg-[#EEF4F4] px-3.5 py-2.5 text-[13px] text-ink" role="status">{{ notice }}</p>
        <form ref="form" class="mt-5 space-y-4" novalidate @submit.prevent="handleLogin">
          <div>
            <label for="email" class="text-[13px] font-semibold text-ink">Email</label>
            <input
              id="email"
              v-model="email"
              type="email"
              autocomplete="username"
              autocapitalize="off"
              spellcheck="false"
              class="mt-1 min-h-[40px] w-full rounded-lg border border-[#DCE6E6] bg-white px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-sm"
            />
          </div>
          <PasswordField id="password" v-model="password" label="Password" autocomplete="current-password" />
          <p v-if="errorMessage" class="rounded-lg bg-breach-soft px-3.5 py-2.5 text-[13px] font-semibold text-breach" role="alert">{{ errorMessage }}</p>
          <button
            type="submit"
            class="min-h-[42px] w-full rounded-lg bg-primary px-4 text-sm font-semibold text-white transition-colors hover:bg-primary-dark disabled:opacity-60 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            :disabled="isLoading"
          >{{ isLoading ? 'Memeriksa…' : 'Masuk' }}</button>
        </form>
        <p class="mt-5 border-t border-line pt-4 text-[13px] text-muted">Lupa password atau belum punya akun? Hubungi&nbsp;admin.</p>
      </div>
    </main>
    <p class="mt-4 text-xs text-muted">SPARING Web v2</p>
  </div>
</template>

<script setup>
import { onMounted, ref } from 'vue';
import PasswordField from '@/Components/PasswordField.vue';
import { useAuth } from '@/Composables/useAuth';

const { login } = useAuth();

const TREND = 'M0 128C18 122 26 104 44 106S72 134 92 130 122 88 142 86 170 118 190 116 214 72 234 74 262 112 278 110 292 100 300 98';

const email = ref('');
const password = ref('');
const isLoading = ref(false);
const errorMessage = ref('');
const form = ref(null);

// Why someone who was signed in is here again: Components/IdleLogout.vue, the router
// guard and Composables/useApi.js send the reason along.
const NOTICES = {
  idle: 'Anda keluar otomatis karena 30 menit tidak ada aktivitas. Silakan masuk lagi.',
  ended: 'Sesi Anda sudah berakhir. Silakan masuk lagi.',
};
const notice = NOTICES[new URLSearchParams(window.location.search).get('reason')] ?? '';

const SERVER_WORDS = {
  401: 'Email atau password salah.',
  403: 'Akun ini dinonaktifkan. Hubungi admin.',
  422: 'Periksa lagi penulisan email Anda.',
  429: 'Terlalu banyak percobaan. Tunggu satu menit, lalu coba lagi.',
};
const field = (id) => form.value?.querySelector(`#${id}`);

async function handleLogin() {
  if (isLoading.value) return;
  if (!email.value.trim() || !password.value) {
    errorMessage.value = 'Isi email dan password Anda.';
    field(email.value.trim() ? 'password' : 'email')?.focus();
    return;
  }
  isLoading.value = true;
  errorMessage.value = '';
  try {
    await login({ email: email.value.trim(), password: password.value });
    window.location.href = '/dashboard';   // the button stays busy until that page opens
  } catch (error) {
    const status = error.response?.status;
    errorMessage.value = SERVER_WORDS[status] ?? 'Belum bisa masuk. Periksa koneksi, lalu coba lagi.';
    isLoading.value = false;
    if (status === 401) field('password')?.select();
    if (status === 422) field('email')?.select();
  }
}

// With a mouse one can type at once; on a phone the keyboard would cover half the page.
onMounted(() => { if (window.matchMedia('(pointer: fine)').matches) field('email')?.focus(); });
</script>
