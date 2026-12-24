<template>
  <div class="flex min-h-dvh items-center justify-center px-4 py-10">
    <main class="w-full max-w-md rounded-xl border border-[#DCE6E6] bg-white px-6 py-8 sm:px-8">
      <div class="flex items-center gap-3">
        <span class="grid h-9 w-9 shrink-0 place-items-center rounded-lg bg-primary" aria-hidden="true"><i class="fas fa-water text-base text-white"></i></span>
        <p class="text-base font-bold text-ink">SPARING Web</p>
      </div>
      <h1 class="mt-6 text-[22px] font-bold leading-tight tracking-tight text-ink">Halaman tidak ditemukan</h1>
      <p class="mt-2 text-[13px] text-muted">Alamat ini salah atau halamannya sudah dipindahkan.</p>
      <router-link
        to="/dashboard"
        class="mt-5 inline-flex min-h-[40px] items-center rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >Buka Dashboard</router-link>
    </main>
  </div>
</template>
