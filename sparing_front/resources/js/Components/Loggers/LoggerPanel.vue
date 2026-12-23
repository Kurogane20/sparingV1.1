<script setup>
import { computed, ref } from 'vue';
import PanelDevice from '@/Components/Loggers/PanelDevice.vue';
import PanelHistory from '@/Components/Loggers/PanelHistory.vue';
import PanelLog from '@/Components/Loggers/PanelLog.vue';
import PanelSummary from '@/Components/Loggers/PanelSummary.vue';
import { STATE_META, panelTabs, statusText } from '@/Utils/loggerDiagnosis.js';

// The panel beside the list (spec Bagian 4–5): a header and tabs, one tab at a
// time. From lg up a sticky column; below lg a full-screen sheet.
const props = defineProps({
  row: { type: Object, required: true },
  tab: { type: String, default: 'ringkasan' },
  incidents: { type: Array, default: () => [] },
  historyFailed: { type: Boolean, default: false },
  events: { type: Array, default: () => [] },
  eventsStatus: { type: String, default: 'idle' },
  eventsHasMore: { type: Boolean, default: false },
  now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['close', 'update:tab', 'more-events', 'retry-events', 'retry-history']);

const heading = ref(null);
defineExpose({ focusHeading: () => heading.value?.focus() });

const tabs = computed(() => panelTabs(props.row));
const active = computed(() => (tabs.value.some((t) => t.key === props.tab) ? props.tab : 'ringkasan'));
const meta = computed(() => STATE_META[props.row.state] ?? STATE_META.unknown);
const status = computed(() => statusText(props.row, props.now));
const tz = computed(() => props.row.timezone || 'Asia/Jakarta');
const tabId = (key) => `logger-tab-${key}`;
</script>

<template>
  <aside
    class="fixed inset-0 z-40 flex flex-col bg-white lg:sticky lg:inset-auto lg:top-0 lg:z-auto lg:max-h-[calc(100dvh-9rem)] lg:rounded-xl lg:border lg:border-[#DCE6E6]"
    :aria-label="`Rincian logger ${row.site_name}`"
  >
    <header class="border-b border-line px-4 pt-3 md:px-5">
      <button
        type="button"
        class="mb-1 inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-semibold text-primary lg:hidden"
        @click="emit('close')"
      >
        <i class="fas fa-arrow-left" aria-hidden="true"></i>Logger
      </button>
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <h2 ref="heading" tabindex="-1" class="truncate text-[17px] font-bold text-ink">{{ row.site_name }}</h2>
          <p class="text-xs font-semibold" :class="meta.text">{{ status }}</p>
        </div>
        <button
          type="button"
          class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-[#EEF4F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary lg:inline-flex"
          :aria-label="`Tutup rincian ${row.site_name}`"
          @click="emit('close')"
        >
          <i class="fas fa-times" aria-hidden="true"></i>
        </button>
      </div>
      <div class="mt-2 flex gap-1 overflow-x-auto" role="tablist" :aria-label="`Bagian rincian ${row.site_name}`">
        <button
          v-for="t in tabs"
          :id="tabId(t.key)"
          :key="t.key"
          type="button"
          role="tab"
          class="min-h-[40px] shrink-0 border-b-2 px-3 text-[13px] font-semibold"
          :class="active === t.key ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'"
          :aria-selected="active === t.key ? 'true' : 'false'"
          aria-controls="logger-tabpanel"
          @click="emit('update:tab', t.key)"
        >{{ t.label }}</button>
      </div>
    </header>
    <div id="logger-tabpanel" role="tabpanel" :aria-labelledby="tabId(active)" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 md:px-5">
      <PanelSummary v-if="active === 'ringkasan'" :row="row" :incidents="incidents" :now="now" />
      <PanelHistory
        v-else-if="active === 'riwayat'"
        :incidents="incidents"
        :time-zone="tz"
        :created-at="row.site_created_at ?? null"
        :site-name="row.site_name"
        :failed="historyFailed"
        :now="now"
        @retry="emit('retry-history')"
      />
      <PanelDevice
        v-else-if="active === 'perangkat'"
        :device="row.device"
        :tech="row.tech ?? null"
        :findings="row.findings ?? []"
        :time-zone="tz"
        :now="now"
      />
      <PanelLog
        v-else-if="active === 'log'"
        :events="events"
        :status="eventsStatus"
        :has-more="eventsHasMore"
        :time-zone="tz"
        :now="now"
        @more="emit('more-events')"
        @retry="emit('retry-events')"
      />
    </div>
  </aside>
</template>
