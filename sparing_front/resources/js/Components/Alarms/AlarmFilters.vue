<script setup>
import { computed } from 'vue';
import { ALARM_KINDS, STATUS_TABS } from '@/Utils/alarms.js';

// The top of the Alarm list: one button per status with its count, then the
// filters. A choice applies at once. `counts` follows the filters, so each number
// is what a click shows. `compact`: the panel is open beside the list, which is
// then as narrow as a phone from lg to xl.
const props = defineProps({
  view: { type: Object, required: true },      // parseView(): status, site, kind, level
  counts: { type: Object, default: null },     // {active, acknowledged, resolved}
  sites: { type: Array, default: () => [] },
  compact: { type: Boolean, default: false },
});
const emit = defineEmits(['change']);

const number = new Intl.NumberFormat('id-ID');
const countOf = (key) => {
  if (!props.counts) return '–';
  const value = key === 'all'
    ? Object.values(props.counts).reduce((sum, count) => sum + (Number(count) || 0), 0)
    : props.counts[key];
  return typeof value === 'number' ? number.format(value) : '–';
};
const filtered = computed(() => Boolean(props.view.site || props.view.kind || props.view.level));
const LEVEL_OPTIONS = [{ key: 'danger', label: 'Bahaya' }, { key: 'warning', label: 'Waspada' }];
const SELECT = 'w-full min-w-0 rounded-lg border border-[#DCE6E6] bg-white py-1.5 pl-2.5 pr-2 text-base text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px]';
const selectWidth = computed(() => (props.compact ? '' : 'lg:w-auto lg:max-w-[15rem]'));
</script>

<template>
  <div>
    <div
      class="grid grid-cols-2 border-b border-line px-2 sm:grid-cols-[repeat(4,minmax(0,11rem))]"
      :class="compact ? 'lg:grid-cols-2 xl:grid-cols-4' : ''"
      role="group"
      aria-label="Status alarm"
    >
      <button
        v-for="tab in STATUS_TABS"
        :key="tab.key"
        type="button"
        class="flex flex-col justify-start border-b-2 px-3 pb-2 pt-2.5 text-left focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
        :class="view.status === tab.key ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'"
        :aria-pressed="view.status === tab.key ? 'true' : 'false'"
        @click="emit('change', { status: tab.key })"
      >
        <span class="block text-[19px] font-bold leading-tight tabular-nums" :class="view.status === tab.key ? '' : 'text-ink'">{{ countOf(tab.key) }}</span>
        <span class="block text-xs font-semibold">{{ tab.label }}</span>
      </button>
    </div>
    <div class="grid gap-2 px-5 py-3 sm:grid-cols-3" :class="compact ? 'lg:grid-cols-2 xl:grid-cols-3' : 'lg:flex lg:items-center'">
      <select
        :class="[SELECT, selectWidth, compact ? 'lg:col-span-2 xl:col-span-1' : '']"
        aria-label="Lokasi"
        :value="view.site"
        @change="emit('change', { site: $event.target.value })"
      >
        <option value="">Semua lokasi</option>
        <option v-for="site in sites" :key="site.uid" :value="site.uid">{{ site.name }}</option>
      </select>
      <select :class="[SELECT, selectWidth]" aria-label="Jenis" :value="view.kind" @change="emit('change', { kind: $event.target.value })">
        <option value="">Semua jenis</option>
        <option v-for="kind in ALARM_KINDS" :key="kind.key" :value="kind.key">{{ kind.label }}</option>
      </select>
      <select :class="[SELECT, selectWidth]" aria-label="Tingkat" :value="view.level" @change="emit('change', { level: $event.target.value })">
        <option value="">Semua tingkat</option>
        <option v-for="level in LEVEL_OPTIONS" :key="level.key" :value="level.key">{{ level.label }}</option>
      </select>
      <button
        v-if="filtered"
        type="button"
        class="min-h-[36px] justify-self-start text-[13px] font-semibold text-primary hover:underline"
        @click="emit('change', { site: '', kind: '', level: '' })"
      >Hapus filter</button>
    </div>
  </div>
</template>
