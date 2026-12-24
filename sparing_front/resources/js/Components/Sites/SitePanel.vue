<script setup>
import { computed, ref } from 'vue';
import SiteMap from '@/Components/SiteMap.vue';
import SidePanel from '@/Components/SidePanel.vue';
import LoggerKey from '@/Components/Sites/LoggerKey.vue';
import SiteForm from '@/Components/Sites/SiteForm.vue';
import SiteLimits from '@/Components/Sites/SiteLimits.vue';
import { zoneName } from '@/Utils/history.js';
import { localTimeText } from '@/Utils/loggerDiagnosis.js';
import { hasPoint, isSilent, mapLink, pointText, sentText } from '@/Utils/sites.js';

// One site: its data, its limits and (admins) the key of its logger.
const props = defineProps({
  site: { type: Object, required: true },
  tabs: { type: Array, required: true },       // [{key, label}]
  tab: { type: String, required: true },
  editing: { type: Boolean, default: false },
  saving: { type: Boolean, default: false },
  saveError: { type: String, default: '' },
  canEdit: { type: Boolean, default: false },
  canDelete: { type: Boolean, default: false },
  now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['close', 'update:tab', 'edit', 'cancel', 'save', 'delete', 'dirty']);

const shell = ref(null);
defineExpose({ focusHeading: () => shell.value?.focusHeading() });

const facts = computed(() => [
  ['Perusahaan', props.site.company_name],
  ['UID logger', props.site.uid],
  ['Zona waktu', zoneName(props.site.timezone)],
  ['Kiriman terakhir', props.site.last_ingest_at ? localTimeText(props.site.last_ingest_at, { timeZone: props.site.timezone, now: props.now }) : 'Belum pernah'],
]);
const LINKS = [
  { path: '/dashboard', label: 'Dashboard', key: 'site' }, { path: '/history', label: 'Riwayat Data', key: 'site' },
  { path: '/reports', label: 'Laporan', key: 'site' }, { path: '/loggers', label: 'Logger', key: 'logger' },
];
const links = computed(() => LINKS.filter((link) => props.site.is_active || link.path !== '/loggers'));
const tabId = (key) => `site-tab-${key}`;
</script>

<template>
  <SidePanel
    ref="shell"
    :title="site.name"
    :status="`${site.is_active ? '' : 'Tidak dipantau. '}${sentText(site, now)}`"
    :status-class="isSilent(site, now) ? 'text-breach' : 'text-muted'"
    :label="`Rincian lokasi ${site.name}`"
    :close-label="`Tutup rincian ${site.name}`"
    back="Lokasi"
    :body-attrs="{ id: 'site-tabpanel', role: 'tabpanel', 'aria-labelledby': tabId(tab) }"
    @close="emit('close')"
  >
    <template #tabs>
      <div class="mt-2 flex gap-1 overflow-x-auto" role="tablist" :aria-label="`Bagian rincian ${site.name}`">
        <button
          v-for="item in tabs"
          :id="tabId(item.key)"
          :key="item.key"
          type="button"
          role="tab"
          class="min-h-[40px] shrink-0 border-b-2 px-3 text-[13px] font-semibold"
          :class="tab === item.key ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'"
          :aria-selected="tab === item.key ? 'true' : 'false'"
          aria-controls="site-tabpanel"
          @click="emit('update:tab', item.key)"
        >{{ item.label }}</button>
      </div>
    </template>

    <SiteLimits v-if="tab === 'baku-mutu'" :site="site" :can-edit="canEdit" @dirty="(value) => emit('dirty', value)" />
    <LoggerKey v-else-if="tab === 'kunci'" :site="site" />
    <SiteForm
      v-else-if="editing"
      :site="site"
      :saving="saving"
      :error="saveError"
      @save="(payload) => emit('save', payload)"
      @cancel="emit('cancel')"
      @dirty="(value) => emit('dirty', value)"
    />
    <div v-else class="space-y-5">
      <dl class="grid grid-cols-[8rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-[13px]">
        <template v-for="[term, value] in facts" :key="term">
          <dt class="text-muted">{{ term }}</dt>
          <dd class="break-words font-semibold text-ink">{{ value }}</dd>
        </template>
        <dt class="text-muted">Koordinat</dt>
        <dd v-if="hasPoint(site)" class="font-semibold text-ink">
          {{ pointText(site) }}
          <a :href="mapLink(site)" target="_blank" rel="noopener noreferrer" class="block font-semibold text-primary hover:underline">Buka di Google Maps</a>
        </dd>
        <dd v-else class="text-muted">Belum diisi, jadi lokasi ini tidak tampil di peta.</dd>
      </dl>
      <div v-if="hasPoint(site)" class="h-52 overflow-hidden rounded-lg border border-[#DCE6E6]">
        <SiteMap :sites="[site]" :label="`Peta ${site.name}`" />
      </div>
      <nav class="flex flex-wrap items-center gap-x-4 gap-y-1 border-t border-line pt-3 text-[13px]" :aria-label="`Halaman lain untuk ${site.name}`">
        <span class="text-muted">Buka di</span>
        <router-link v-for="link in links" :key="link.path" :to="{ path: link.path, query: { [link.key]: site.uid } }" class="inline-flex min-h-[32px] items-center font-semibold text-primary hover:underline">{{ link.label }}</router-link>
      </nav>
      <div v-if="canEdit || canDelete" class="border-t border-line pt-4">
        <div class="flex flex-wrap gap-2">
          <button v-if="canEdit" type="button" class="min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" @click="emit('edit')">Ubah data lokasi</button>
          <button v-if="canDelete && !site.last_ingest_at" type="button" class="min-h-[40px] rounded-lg border border-[#E6C9BC] bg-white px-4 text-[13px] font-semibold text-breach hover:bg-breach-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-breach" @click="emit('delete')">Hapus lokasi</button>
        </div>
        <p v-if="canDelete && site.last_ingest_at" class="mt-2 text-xs text-muted">Lokasi yang sudah punya data tidak bisa dihapus, karena datanya dipakai untuk laporan. Bila tidak dipakai lagi, matikan “Pantau lokasi ini” di Ubah data lokasi.</p>
      </div>
    </div>
  </SidePanel>
</template>
