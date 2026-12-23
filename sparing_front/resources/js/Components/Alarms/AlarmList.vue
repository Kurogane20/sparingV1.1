<script setup>
import { computed } from 'vue';
import {
  alarmMeta, alarmRowId, alarmSentence, alarmStatusText, alarmTimeOptions, alarmTitle, groupByLevel, handlingText, isOpenTab,
} from '@/Utils/alarms.js';
import { localTimeText } from '@/Utils/loggerDiagnosis.js';

// The Alarm page's rows. Each is one button that opens the panel. Open alarms are
// grouped Bahaya / Waspada; ended ones stay in the order they came (newest first).
// `tab`: under "Belum ditindaklanjuti" the rows do not repeat those words.
const props = defineProps({
  rows: { type: Array, default: () => [] },
  selected: { type: Number, default: null },
  tab: { type: String, default: 'all' },
  compact: { type: Boolean, default: false },   // the panel is open beside the list
  now: { type: Number, default: () => Date.now() },
});
defineEmits(['select']);

const groups = computed(() => (isOpenTab(props.tab) ? groupByLevel(props.rows) : [{ key: 'all', label: '', rows: props.rows }]));
const when = (row) => [
  `Mulai ${localTimeText(row.triggered_at, alarmTimeOptions(row, props.now))}`,
  props.tab === 'active' ? '' : handlingText(row, props.now),
].filter(Boolean);
const where = (row) => [row.site_name, alarmSentence(row)].filter(Boolean);
const spoken = (row) => [
  `${alarmTitle(row)}, ${row.site_name}`, alarmStatusText(row, props.now), handlingText(row, props.now),
].join('. ');
const WIDE = 'lg:grid-cols-[minmax(0,18rem)_minmax(0,1fr)_minmax(0,14rem)_1rem] lg:items-center lg:gap-4';
</script>

<template>
  <div>
    <section v-for="group in groups" :key="group.key" class="border-t border-line" :aria-label="group.label || undefined">
      <h4 v-if="group.label" class="bg-[#F7FAFA] px-5 py-1.5 text-[12.5px] font-semibold text-muted">{{ group.label }}</h4>
      <ul>
        <li v-for="row in group.rows" :key="row.id" class="border-t border-line first:border-t-0">
          <button
            :id="alarmRowId(row.id)"
            type="button"
            class="grid w-full gap-1.5 px-5 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            :class="[selected === row.id ? 'bg-primary-soft' : 'hover:bg-[#F7FAFA]', compact ? '' : WIDE]"
            :aria-current="selected === row.id ? 'true' : undefined"
            :aria-label="spoken(row)"
            @click="$emit('select', row.id)"
          >
            <span class="flex min-w-0 items-start gap-2.5">
              <span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" :class="alarmMeta(row).dot" aria-hidden="true"></span>
              <span class="min-w-0">
                <span class="block text-[14.5px] font-bold leading-snug text-ink">{{ alarmTitle(row) }}</span>
                <span class="block text-xs font-semibold" :class="alarmMeta(row).text">{{ alarmStatusText(row, now) }}</span>
              </span>
            </span>
            <!-- pl-5: under the title, not under the dot, while the row is stacked. -->
            <span class="min-w-0 pl-5 text-[13px]" :class="compact ? '' : 'lg:pl-0'">
              <span class="block font-semibold text-ink">{{ where(row)[0] }}</span>
              <span v-if="where(row)[1]" class="block text-muted" :class="compact ? '' : 'lg:truncate'">{{ where(row)[1] }}</span>
            </span>
            <span class="min-w-0 pl-5 text-xs tabular-nums text-muted" :class="compact ? '' : 'lg:pl-0'">
              <!-- One line while the row is stacked, two in its own column. -->
              <template v-for="(line, i) in when(row)" :key="i">
                <span v-if="i" :class="compact ? '' : 'lg:hidden'">{{ ' · ' }}</span>
                <span :class="compact ? '' : 'lg:block lg:truncate'">{{ line }}</span>
              </template>
            </span>
            <i v-if="!compact" class="fas fa-chevron-right hidden text-xs text-muted lg:block" aria-hidden="true"></i>
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
