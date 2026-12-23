<script setup>
import { computed } from 'vue';
import { eventText, groupEvents, localTimeText } from '@/Utils/loggerDiagnosis.js';

// Log tab (spec Bagian 4, admins): the logger's own events, newest first, repeats
// folded into one line "×N". The page loads them page by page.
const props = defineProps({
  events: { type: Array, default: () => [] },
  status: { type: String, default: 'idle' }, // idle | loading | error | ready
  hasMore: { type: Boolean, default: false },
  timeZone: { type: String, default: 'Asia/Jakarta' },
  now: { type: Number, default: () => Date.now() },
});
defineEmits(['more', 'retry']);
const opts = computed(() => ({ timeZone: props.timeZone, now: props.now }));
const lines = computed(() => groupEvents(props.events).map((group) => ({
  ...group,
  ...eventText(group),
  when: localTimeText(group.lastTs, opts.value),
  since: group.count > 1 ? `berulang sejak ${localTimeText(group.firstTs, opts.value)}` : '',
})));
</script>

<template>
  <div class="text-[13px]">
    <p v-if="status === 'error' && !events.length" class="rounded-lg border border-line bg-[#F3F7F7] px-3 py-2.5 text-muted">
      Log tidak dapat dimuat.
      <button type="button" class="ml-1 font-semibold text-primary hover:underline" @click="$emit('retry')">Coba lagi</button>
    </p>
    <p v-else-if="(status === 'loading' || status === 'idle') && !events.length" class="py-6 text-center text-muted">Memuat kejadian…</p>
    <p v-else-if="!events.length" class="py-6 text-center text-muted">Belum ada kejadian tercatat.</p>
    <ul v-else class="divide-y divide-line">
      <li v-for="line in lines" :key="line.key" class="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-1.5">
        <span class="text-xs tabular-nums text-muted">{{ line.when }}</span>
        <span class="min-w-0 break-words" :class="line.bad ? 'font-semibold text-breach' : 'text-ink'">
          {{ line.label }}<span v-if="line.detail" class="ml-1" :class="line.bad ? '' : 'text-muted'">— {{ line.detail }}</span><span
            v-if="line.count > 1"
            class="ml-1.5 rounded-full bg-[#EEF3F3] px-1.5 text-[11px] font-semibold text-ink"
          >×{{ line.count }}</span>
          <span v-if="line.since" class="block text-[11.5px] font-normal text-muted">{{ line.since }}</span>
        </span>
      </li>
    </ul>
    <button
      v-if="events.length && hasMore && status !== 'error'"
      type="button"
      class="mt-2 font-semibold text-primary hover:underline disabled:opacity-50"
      :disabled="status === 'loading'"
      @click="$emit('more')"
    >{{ status === 'loading' ? 'Memuat…' : 'Muat lebih lama' }}</button>
    <p v-if="status === 'error' && events.length" class="mt-2 text-xs text-breach">
      Gagal memuat kejadian lebih lama.
      <button type="button" class="font-semibold underline" @click="$emit('more')">Coba lagi</button>
    </p>
  </div>
</template>
