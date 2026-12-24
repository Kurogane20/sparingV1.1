<script setup>
// All sites in one sentence, with the two figures behind it. Same band as on the dashboard.
defineProps({ summary: { type: Object, required: true } }); // bandSummary()

const TONES = {
  ok: { band: 'bg-deep bg-band-deep text-[#EAF4F3]', muted: 'text-[#C6E2DD]', icon: 'fas fa-check', badge: 'bg-ok-bright text-deep' },
  watch: { band: 'bg-deep bg-band-deep text-[#EAF4F3]', muted: 'text-[#C6E2DD]', icon: 'fas fa-exclamation', badge: 'bg-[#E0A45A] text-deep' },
  act: { band: 'bg-breach-band bg-band-breach text-[#FCEDE6]', muted: 'text-breach-muted', icon: 'fas fa-exclamation', badge: 'bg-[#F4A582] text-breach-band' },
  idle: { band: 'bg-idle text-white', muted: 'text-[#C9D6D9]', icon: 'fas fa-clock', badge: 'bg-white/20 text-white' },
};
</script>

<template>
  <section
    class="grid grid-cols-2 gap-x-6 gap-y-5 rounded-xl px-5 py-5 md:px-6 lg:grid-cols-[minmax(0,1.6fr)_minmax(0,0.8fr)_minmax(0,1fr)]"
    :class="TONES[summary.tone].band"
    aria-label="Ringkasan semua lokasi"
  >
    <div class="col-span-2 min-w-0 lg:col-span-1 lg:border-r lg:border-white/15 lg:pr-6">
      <div class="flex items-center gap-3" role="status" aria-live="polite">
        <span class="grid h-8 w-8 shrink-0 place-items-center rounded-full text-sm" :class="TONES[summary.tone].badge" aria-hidden="true"><i :class="TONES[summary.tone].icon"></i></span>
        <h3 class="min-w-0 text-[22px] font-bold leading-tight tracking-tight md:text-[26px]">{{ summary.title }}</h3>
      </div>
      <p v-if="summary.detail" class="mt-2 text-[13px]">{{ summary.detail }}</p>
    </div>
    <div class="min-w-0">
      <p class="text-[12.5px]" :class="TONES[summary.tone].muted">Mengirim data</p>
      <p class="mt-1 text-[28px] font-bold leading-none tracking-tight tabular-nums md:text-[34px]">
        {{ summary.sending.value }} <span class="text-sm font-medium tracking-normal" :class="TONES[summary.tone].muted">dari {{ summary.sending.total }} lokasi</span>
      </p>
      <p class="mt-1.5 text-[12.5px]" :class="TONES[summary.tone].muted">{{ summary.receivedText }}</p>
    </div>
    <div class="min-w-0">
      <p class="text-[12.5px]" :class="TONES[summary.tone].muted">Di luar baku mutu hari ini</p>
      <p class="mt-1 text-[28px] font-bold leading-none tracking-tight tabular-nums md:text-[34px]">
        <template v-if="!summary.received">—</template>
        <template v-else>{{ summary.outsideText }} <span class="text-sm font-medium tracking-normal" :class="TONES[summary.tone].muted">nilai</span></template>
      </p>
      <p class="mt-1.5 text-[12.5px]" :class="TONES[summary.tone].muted">{{ summary.outside.sites ? `di ${summary.outside.sites} lokasi` : summary.received ? 'di lokasi yang mengirim' : 'belum ada bacaan hari ini' }}</p>
    </div>
  </section>
</template>
