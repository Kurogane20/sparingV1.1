<script setup>
import { computed } from 'vue';
import DayStrip from '@/Components/Loggers/DayStrip.vue';
import StripLegend from '@/Components/Loggers/StripLegend.vue';
import { STATE_META, dayStrip, groupRows, rowDomId, statusText } from '@/Utils/loggerDiagnosis.js';

// The Logger page's list (logger page redesign spec, Bagian 3): one row per
// logger, grouped by state. A row is one button; it opens the panel. Its spoken
// name leaves the strip out (30 days read aloud per row); Riwayat has every day.
const props = defineProps({
  rows: { type: Array, default: () => [] },             // /logger/diagnosis rows, in server order
  incidentsBySite: { type: Object, default: () => ({}) }, // site_uid -> /logger/incidents rows
  selected: { type: String, default: null },
  compact: { type: Boolean, default: false },            // the panel is open beside the list
  historyFailed: { type: Boolean, default: false },      // /logger/incidents could not be loaded
  now: { type: Number, default: () => Date.now() },
});
defineEmits(['select']);

const groups = computed(() => groupRows(props.rows));
const firstDay = computed(() => dayStrip([], { now: props.now })[0]?.label ?? '');
const meta = (row) => STATE_META[row.state] ?? STATE_META.unknown;
const strip = (row) => {
  const opts = { timeZone: row.timezone || 'Asia/Jakarta', now: props.now, createdAt: row.site_created_at ?? null };
  if (!props.historyFailed) return dayStrip(props.incidentsBySite[row.site_uid] ?? [], opts);
  // Without the history an empty strip would claim "tanpa gangguan": show grey instead.
  return dayStrip([], opts).map((cell) => (cell.level === 'before'
    ? cell
    : { ...cell, level: 'unknown', text: `${cell.label}: riwayat tidak dapat dimuat` }));
};
const strips = computed(() => Object.fromEntries(props.rows.map((row) => [row.site_uid, strip(row)])));
const anyBefore = computed(() => Object.values(strips.value).some((cells) => cells[0]?.level === 'before'));
const WIDE = 'lg:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_minmax(0,16rem)_1rem] lg:items-center lg:gap-4';
</script>

<template>
  <div class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white">
    <div class="flex flex-wrap items-center justify-between gap-x-6 gap-y-1.5 border-b border-line px-5 py-3">
      <h3 class="card-title">Logger per lokasi</h3>
      <!-- Without the history the strips are grey, so their colours need no key. -->
      <p v-if="historyFailed" class="text-xs text-muted">Riwayat 30 hari tidak dapat dimuat.</p>
      <StripLegend v-else :before="anyBefore" />
    </div>
    <div v-if="!compact" class="hidden px-5 pt-2.5 pb-1 text-[11px] text-muted lg:grid" :class="WIDE" aria-hidden="true">
      <span></span><span></span>
      <span class="flex justify-between"><span>{{ firstDay }}</span><span>hari ini</span></span>
      <span></span>
    </div>
    <section
      v-for="group in groups"
      :key="group.key"
      class="border-t border-line first-of-type:border-t-0"
      :aria-label="`${group.label} (${group.rows.length})`"
    >
      <h4 class="bg-[#F7FAFA] px-5 py-1.5 text-[12.5px] font-semibold text-muted">
        {{ group.label }} ({{ group.rows.length }})
      </h4>
      <ul>
        <li v-for="row in group.rows" :key="row.site_uid" class="border-t border-line">
          <button
            :id="rowDomId(row.site_uid)"
            type="button"
            class="grid w-full gap-1.5 px-5 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
            :class="[selected === row.site_uid ? 'bg-primary-soft' : 'hover:bg-[#F7FAFA]', compact ? '' : WIDE]"
            :aria-current="selected === row.site_uid ? 'true' : undefined"
            :aria-label="`${row.site_name}, ${statusText(row, now)}. ${row.headline}`"
            @click="$emit('select', row.site_uid)"
          >
            <span class="flex min-w-0 items-start gap-2.5">
              <span class="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-full" :class="meta(row).dot" aria-hidden="true"></span>
              <span class="min-w-0">
                <span class="block truncate text-[14.5px] font-bold text-ink">{{ row.site_name }}</span>
                <span class="block text-xs font-semibold" :class="meta(row).text">{{ statusText(row, now) }}</span>
              </span>
            </span>
            <!-- pl-5: under the name, not under the dot, while the row is stacked. -->
            <span class="min-w-0 pl-5 text-[13px]" :class="[row.state === 'normal' ? 'text-muted' : 'text-ink', compact ? '' : 'lg:truncate lg:pl-0']">
              {{ row.headline }}
            </span>
            <span class="block min-w-0 pl-5" :class="compact ? '' : 'lg:pl-0'">
              <DayStrip :cells="strips[row.site_uid]" :label="`Gangguan 30 hari terakhir — ${row.site_name}`" />
            </span>
            <i v-if="!compact" class="fas fa-chevron-right hidden text-xs text-muted lg:block" aria-hidden="true"></i>
          </button>
        </li>
      </ul>
    </section>
  </div>
</template>
