<script setup>
import { computed, ref } from 'vue';
import PanelDevice from '@/Components/Loggers/PanelDevice.vue';
import PanelHistory from '@/Components/Loggers/PanelHistory.vue';
import PanelKlhk from '@/Components/Loggers/PanelKlhk.vue';
import PanelLog from '@/Components/Loggers/PanelLog.vue';
import PanelSummary from '@/Components/Loggers/PanelSummary.vue';
import SidePanel from '@/Components/SidePanel.vue';
import { STATE_META, panelTabs, statusText } from '@/Utils/loggerDiagnosis.js';

// The panel beside the list (spec Bagian 4–5): a header and tabs, one tab at a time.
const props = defineProps({
  row: { type: Object, required: true },
  tab: { type: String, default: 'ringkasan' },
  incidents: { type: Array, default: () => [] },
  historyFailed: { type: Boolean, default: false },
  events: { type: Array, default: () => [] },
  eventsStatus: { type: String, default: 'idle' },
  eventsHasMore: { type: Boolean, default: false },
  klhk: { type: Object, default: () => ({ history: null, status: 'idle', saving: '' }) },
  now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['close', 'update:tab', 'more-events', 'retry-events', 'retry-history', 'retry-klhk', 'download-klhk']);

const shell = ref(null);
defineExpose({ focusHeading: () => shell.value?.focusHeading() });

const tabs = computed(() => panelTabs(props.row));
const active = computed(() => (tabs.value.some((t) => t.key === props.tab) ? props.tab : 'ringkasan'));
const meta = computed(() => STATE_META[props.row.state] ?? STATE_META.unknown);
const status = computed(() => statusText(props.row, props.now));
const tz = computed(() => props.row.timezone || 'Asia/Jakarta');
const tabId = (key) => `logger-tab-${key}`;
</script>

<template>
  <SidePanel
    ref="shell"
    :title="row.site_name"
    :status="status"
    :status-class="meta.text"
    :label="`Rincian logger ${row.site_name}`"
    :close-label="`Tutup rincian ${row.site_name}`"
    back="Logger"
    :body-attrs="{ id: 'logger-tabpanel', role: 'tabpanel', 'aria-labelledby': tabId(active) }"
    @close="emit('close')"
  >
    <template #tabs>
      <div class="mt-2 flex gap-1 overflow-x-auto" role="tablist" :aria-label="`Bagian rincian ${row.site_name}`">
        <button
          v-for="t in tabs"
          :id="tabId(t.key)"
          :key="t.key"
          type="button"
          role="tab"
          class="min-h-[40px] shrink-0 border-b-2 px-2 text-[13px] font-semibold sm:px-3"
          :class="active === t.key ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'"
          :aria-selected="active === t.key ? 'true' : 'false'"
          aria-controls="logger-tabpanel"
          @click="emit('update:tab', t.key)"
        >{{ t.label }}</button>
      </div>
    </template>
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
    <PanelKlhk
      v-else-if="active === 'klhk'"
      :history="klhk.history"
      :status="klhk.status"
      :saving="klhk.saving"
      :time-zone="tz"
      :site-name="row.site_name"
      :now="now"
      @retry="emit('retry-klhk')"
      @download="emit('download-klhk')"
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
  </SidePanel>
</template>
