<script setup>
// `before`: a strip on show has days from before its site was registered.
defineProps({ before: { type: Boolean, default: false } });
</script>

<template>
  <!-- One legend for every 30-day strip on the page (the list card and the Riwayat tab). -->
  <p class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-muted">
    <span>30 hari:</span>
    <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-[2px] bg-[#CFE3DF]" aria-hidden="true"></span>tanpa gangguan</span>
    <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-[2px] bg-breach-muted" aria-hidden="true"></span>&lt; 1 jam</span>
    <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-[2px] bg-[#D9835F]" aria-hidden="true"></span>&gt; 1 jam</span>
    <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-[2px] bg-breach" aria-hidden="true"></span>seharian</span>
    <span v-if="before" class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-[2px] border border-dashed border-[#A9C4C5]" aria-hidden="true"></span>belum terdaftar</span>
  </p>
</template>
