<script setup>
import { computed, ref } from 'vue';
import { KINDS, countKinds, dayLines, headlineText, noteText, periodWords, troubleGroups } from '@/Utils/klhk.js';

// KLHK tab: did every package of readings reach KLHK, and if not, which and why.
const props = defineProps({
  history: { type: Object, default: null },        // /logger/klhk, null until it is there
  status: { type: String, default: 'idle' },       // idle | loading | error | ready
  saving: { type: String, default: '' },           // '' | busy | error
  timeZone: { type: String, default: 'Asia/Jakarta' },
  siteName: { type: String, default: '' },
  now: { type: Number, default: () => Date.now() },
});
defineEmits(['retry', 'download']);

const FIRST_DAYS = 7;
const FIRST_GROUPS = 4;
const allDays = ref(false);
const allGroups = ref(false);

const items = computed(() => props.history?.items ?? []);
const opts = computed(() => ({ timeZone: props.timeZone, now: props.now }));
const note = computed(() => (props.history ? noteText(props.history) : ''));
const counts = computed(() => countKinds(items.value));
const headline = computed(() => headlineText(counts.value, periodWords(props.history?.since, opts.value)));
const lines = computed(() => dayLines(items.value, { ...opts.value, since: props.history?.since }));
// All days: only those the history knows, never fewer than the first week.
const knownDays = computed(() => Math.max(FIRST_DAYS, lines.value.filter((line) => !line.before).length));
const shownLines = computed(() => lines.value.slice(0, allDays.value ? knownDays.value : FIRST_DAYS));
const groups = computed(() => troubleGroups(items.value, opts.value));
const shownGroups = computed(() => (allGroups.value ? groups.value : groups.value.slice(0, FIRST_GROUPS)));
const legend = computed(() => Object.entries(KINDS).filter(([kind]) => kind === 'onTime' || counts.value[kind]));
const AXIS = ['00', '06', '12', '18', '24'];
</script>

<template>
  <div class="space-y-4 text-[13px]">
    <p v-if="status === 'error'" class="rounded-lg border border-line bg-[#F3F7F7] px-3 py-2.5 text-muted">
      Riwayat kiriman KLHK tidak dapat {{ history ? 'diperbarui' : 'dimuat' }}.
      <button type="button" class="ml-1 font-semibold text-primary hover:underline" @click="$emit('retry')">Coba lagi</button>
    </p>
    <p v-else-if="!history" class="py-6 text-center text-muted">Memuat riwayat kiriman…</p>
    <template v-if="history">
      <p v-if="note" class="rounded-lg border border-line bg-[#F3F7F7] px-3 py-2.5 text-ink">{{ note }}</p>
      <template v-if="items.length">
        <p class="font-semibold text-ink">{{ headline }}</p>
        <section :aria-label="`Kiriman KLHK per hari, ${siteName}`">
          <ol class="space-y-[5px]">
            <li v-for="line in shownLines" :key="line.date" class="relative grid grid-cols-[3rem_minmax(0,1fr)] items-center gap-2">
              <span class="text-xs tabular-nums text-muted" aria-hidden="true">{{ line.label }}</span>
              <span
                class="relative block h-3.5 overflow-hidden rounded-[3px]"
                :class="line.before ? 'border border-dashed border-[#A9C4C5]' : 'bg-[#EAF0F0]'"
                :title="line.before ? line.text : undefined"
                aria-hidden="true"
              >
                <span
                  v-for="segment in line.segments"
                  :key="segment.key"
                  class="absolute inset-y-0"
                  :class="KINDS[segment.kind].fill"
                  :style="{ left: `${segment.left}%`, width: `${segment.width}%` }"
                  :title="segment.text"
                ></span>
              </span>
              <span class="sr-only">{{ line.text }}</span>
            </li>
          </ol>
          <p class="ml-14 mt-1 flex justify-between text-[11px] tabular-nums text-muted" aria-hidden="true">
            <span v-for="hour in AXIS" :key="hour">{{ hour }}</span>
          </p>
          <p class="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] text-muted">
            <span v-for="[kind, meta] in legend" :key="kind" class="inline-flex items-center gap-1">
              <span class="h-2.5 w-2.5 rounded-[2px]" :class="meta.fill" aria-hidden="true"></span>{{ counts[kind] }} {{ meta.label }}
            </span>
            <span class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-[2px] border border-[#D3DEDE] bg-[#EAF0F0]" aria-hidden="true"></span>tidak ada kiriman</span>
            <span v-if="shownLines.some((line) => line.before)" class="inline-flex items-center gap-1"><span class="h-2.5 w-2.5 rounded-[2px] border border-dashed border-[#A9C4C5]" aria-hidden="true"></span>belum tercatat</span>
          </p>
          <button v-if="knownDays > FIRST_DAYS" type="button" class="mt-2 font-semibold text-primary hover:underline" @click="allDays = !allDays">
            {{ `Tampilkan ${allDays ? FIRST_DAYS : knownDays} hari` }}
          </button>
        </section>
        <section v-if="groups.length">
          <h4 class="text-[12.5px] font-semibold text-muted">Yang tidak tepat waktu</h4>
          <ul class="divide-y divide-line">
            <li v-for="group in shownGroups" :key="group.key" class="py-2">
              <div class="flex flex-wrap items-baseline justify-between gap-x-3">
                <span class="font-semibold" :class="group.kind === 'lost' ? 'text-breach' : 'text-ink'">{{ group.title }}, {{ group.count }}</span>
                <span class="text-xs tabular-nums text-muted">{{ group.range }}</span>
              </div>
              <p class="text-ink">{{ group.text }}</p>
              <p v-if="group.info" class="break-words text-xs text-muted">Jawaban server: {{ group.info }}</p>
            </li>
          </ul>
          <button v-if="!allGroups && groups.length > FIRST_GROUPS" type="button" class="font-semibold text-primary hover:underline" @click="allGroups = true">
            Tampilkan semua ({{ groups.length }})
          </button>
        </section>
        <div>
          <button
            type="button"
            class="rounded-lg border border-[#DCE6E6] bg-white px-3 py-1.5 text-xs font-semibold text-ink transition-colors hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
            :disabled="saving === 'busy'"
            @click="$emit('download')"
          >
            <i class="fas fa-file-excel mr-1.5" aria-hidden="true"></i>{{ saving === 'busy' ? 'Menyiapkan…' : 'Unduh Excel, 90 hari' }}
          </button>
          <p v-if="saving === 'error'" class="mt-1.5 text-xs text-breach" role="alert">Berkas tidak dapat dibuat. Coba lagi.</p>
        </div>
      </template>
    </template>
  </div>
</template>
