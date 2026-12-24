<script setup>
import { computed } from 'vue';

// segments: output of completenessSegments().
const props = defineProps({
  segments: { type: Object, default: null },
  // The figures under the bar; without them the bar only fits next to its own words.
  legend: { type: Boolean, default: true },
  // On the dashboard's dark status band.
  dark: { type: Boolean, default: false },
});

const parts = computed(() => {
  const s = props.segments;
  if (!s) return [];
  const tone = (light, dark) => (props.dark ? dark : light);
  return [
    { key: 'received', word: 'masuk', bar: tone('bg-primary', 'bg-ok-bright'), text: tone('text-ink', 'text-white') },
    { key: 'missing', word: 'hilang', bar: tone('bg-[#C9732B]', 'bg-[#E58F65]'), text: s.missing ? tone('text-[#9A4A12]', 'text-[#FFC4A6]') : '' },
    { key: 'marked', word: 'kalibrasi/berhenti', bar: tone('bg-[#8FA0A3]', 'bg-[#9DB4C9]'), text: '', optional: true },
    // A site that stopped sending: its readings may still arrive, so they are not called missing.
    { key: 'late', word: 'belum diterima', bar: tone('bg-[#E3B45C]', 'bg-[#E8C37A]'), text: tone('text-[#7A5200]', 'text-[#FBE3B0]'), optional: true },
    { key: 'waiting', word: 'menunggu kiriman', bar: tone('bg-[#A9CDCB]', 'bg-white/45'), text: '', optional: true },
    { key: 'notYet', word: 'belum waktunya', bar: tone('bg-[#E5EDED]', 'bg-white/15'), text: '' },
  ].map((part) => ({ ...part, count: s[part.key], width: s[`${part.key}Pct`] }))
    .filter((part) => !part.optional || part.count > 0);
});
const label = computed(() => `Hari ini: ${parts.value
  .map((part, index) => (index ? `${part.count} ${part.word}` : `${part.count} bacaan ${part.word}`)).join(', ')}`);
</script>

<template>
  <div v-if="segments">
    <div class="flex h-1.5 w-full overflow-hidden rounded" role="img" :aria-label="label">
      <div v-for="part in parts" :key="part.key" class="h-full" :class="part.bar" :style="{ width: `${part.width}%` }"></div>
    </div>
    <!-- The figures double as the key to the bar's colours. -->
    <div v-if="legend" class="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs" :class="dark ? '' : 'text-[#617377]'">
      <span v-for="part in parts" :key="part.key" class="inline-flex items-baseline gap-1.5" :class="part.text">
        <span class="h-[7px] w-[7px] shrink-0 rounded-[2px]" :class="part.bar" aria-hidden="true"></span>{{ part.count }} {{ part.word }}
      </span>
    </div>
  </div>
</template>
