<script setup>
import { computed, ref } from 'vue';
import PanelTabs from '@/Components/PanelTabs.vue';
import SidePanel from '@/Components/SidePanel.vue';
import DeviceForm from '@/Components/Equipment/DeviceForm.vue';
import EquipmentList from '@/Components/Equipment/EquipmentList.vue';
import MaintenanceLog from '@/Components/Equipment/MaintenanceLog.vue';
import RecordForm from '@/Components/Equipment/RecordForm.vue';
import { siteDue } from '@/Utils/equipment.js';

// One site: what is installed and what was done to it. A form takes the place of the tab it was opened from.
const props = defineProps({
  site: { type: Object, required: true },      // from buildSites
  tabs: { type: Array, required: true },
  tab: { type: String, required: true },
  form: { type: Object, default: null },        // {kind: 'record', target} or {kind: 'device', device, field}
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
  canEdit: { type: Boolean, default: false },
  canDelete: { type: Boolean, default: false },
});
const emit = defineEmits(['close', 'update:tab', 'open', 'cancel', 'record', 'device', 'retire', 'restore', 'delete', 'changed', 'dirty']);

const shell = ref(null);
defineExpose({ focusHeading: () => shell.value?.focusHeading() });
const due = computed(() => siteDue(props.site));
</script>

<template>
  <SidePanel
    ref="shell"
    :title="site.name"
    :status="due.tone === 'none' ? 'Belum ada jadwal perawatan' : due.text"
    :status-class="due.tone === 'late' ? 'text-breach' : 'text-muted'"
    :label="`Perangkat di ${site.name}`"
    :close-label="`Tutup ${site.name}`"
    back="Perangkat"
    :body-attrs="{ id: 'equipment-tabpanel', role: 'tabpanel', 'aria-labelledby': `equipment-tab-${tab}` }"
    @close="emit('close')"
  >
    <template #tabs>
      <PanelTabs name="equipment" :tabs="tabs" :tab="tab" :label="`Bagian ${site.name}`" @update:tab="(name) => emit('update:tab', name)" />
    </template>

    <RecordForm
      v-if="form?.kind === 'record'"
      :site="site"
      :target="form.target"
      :saving="saving"
      :error="error"
      @save="(record) => emit('record', record)"
      @cancel="emit('cancel')"
      @dirty="(value) => emit('dirty', value)"
    />
    <DeviceForm
      v-else-if="form?.kind === 'device'"
      :site="site"
      :device="form.device"
      :field="form.field"
      :saving="saving"
      :error="error"
      :can-delete="canDelete"
      @save="(body) => emit('device', body)"
      @cancel="emit('cancel')"
      @retire="emit('retire')"
      @delete="emit('delete')"
      @dirty="(value) => emit('dirty', value)"
    />
    <MaintenanceLog v-else-if="tab === 'perawatan'" :site="site" :can-edit="canEdit" @record="emit('open', { kind: 'record', target: '' })" @changed="emit('changed')" />
    <template v-else>
      <EquipmentList
        :site="site"
        :can-edit="canEdit"
        @record="(target) => emit('open', { kind: 'record', target })"
        @edit="(row) => emit('open', { kind: 'device', device: row.device, field: row.field ?? '' })"
        @add="emit('open', { kind: 'device', device: null, field: '' })"
        @restore="(device) => emit('restore', device)"
      />
      <nav class="mt-4 flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[13px]" :aria-label="`Halaman lain untuk ${site.name}`">
        <span class="text-muted">Kondisi saat ini ada di</span>
        <router-link :to="{ path: '/dashboard', query: { site: site.uid } }" class="inline-flex min-h-[32px] items-center font-semibold text-primary hover:underline">Dashboard</router-link>
        <router-link v-if="site.is_active" :to="{ path: '/loggers', query: { logger: site.uid } }" class="inline-flex min-h-[32px] items-center font-semibold text-primary hover:underline">Logger</router-link>
      </nav>
    </template>
  </SidePanel>
</template>
