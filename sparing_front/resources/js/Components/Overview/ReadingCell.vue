<script setup>
import { computed } from 'vue';
import { FIELD_LABELS, limitPosition, readingText } from '@/Utils/dashboardStatus.js';
import { readingLevel, readingNote, unitOf } from '@/Utils/overview.js';

// One parameter of one site: the value, where it sits against the limit, and a few words when that matters.
const props = defineProps({
  field: { type: String, required: true },
  sensor: { type: Object, default: null },   // one of GET /overview's sensors
});

const level = computed(() => readingLevel(props.sensor));
const pos = computed(() => (level.value ? limitPosition(props.sensor.value, props.sensor.rule) : null));
const note = computed(() => readingNote(props.sensor));
const absent = computed(() => !props.sensor || props.sensor.state === 'not_installed');
const marker = computed(() => (pos.value.kind === 'range' && pos.value.breach && props.sensor.value < props.sensor.rule.danger_min ? pos.value.start : pos.value.end));
const TONE = {
  outside: { value: 'text-breach', note: 'font-semibold text-breach', mark: 'bg-breach' },
  near: { value: 'text-ink', note: 'font-semibold text-[#8A5A00]', mark: 'bg-near' },
};
const tone = computed(() => TONE[level.value] ?? {
  value: ['ok', 'idle'].includes(props.sensor?.state) ? 'text-ink' : 'text-muted',
  note: props.sensor?.state === 'problem' ? 'font-semibold text-[#8A5A00]' : 'text-muted',
  mark: 'bg-primary',
});
</script>

<template>
  <!-- A sensor that is not there leaves a gap in the table, and no cell in the card. -->
  <div class="min-w-0" :class="{ 'hidden xl:block': absent }">
    <span class="block text-xs text-muted xl:sr-only">{{ FIELD_LABELS[field] }}</span>
    <span v-if="!absent" class="block text-[17px] font-bold leading-snug tabular-nums" :class="tone.value">
      {{ readingText(sensor.value, field) }}<small v-if="unitOf(field)" class="ml-1 text-[11px] font-medium text-muted xl:sr-only">{{ unitOf(field) }}</small>
    </span>
    <span v-if="pos" class="relative mb-1.5 mt-1.5 block h-1 max-w-[7rem] rounded-full bg-[#E3E9EA]" aria-hidden="true">
      <span class="absolute inset-y-0 rounded-full" :class="tone.mark" :style="{ left: `${pos.start}%`, width: `${Math.max(pos.end - pos.start, 2)}%` }"></span>
      <template v-if="pos.kind === 'range'">
        <span v-for="at in [pos.minAt, pos.maxAt]" :key="at" class="absolute -inset-y-[3px] w-px bg-muted" :style="{ left: `${at}%` }"></span>
      </template>
      <span class="absolute top-1/2 h-2 w-2 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white" :class="tone.mark" :style="{ left: `${Math.min(Math.max(marker, 3), 97)}%` }"></span>
    </span>
    <span v-if="note" class="block text-[11.5px] leading-snug" :class="[tone.note, { 'xl:pt-1': absent }]">{{ note }}</span>
    <span v-else-if="sensor.state === 'unknown'" class="sr-only">bacaan lama</span>
  </div>
</template>
