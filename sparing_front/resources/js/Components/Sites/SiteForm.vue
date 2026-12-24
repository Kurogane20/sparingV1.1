<script setup>
import { computed, reactive, ref, watch } from 'vue';
import { ZONES, siteErrors, siteForm, sitePayload } from '@/Utils/sites.js';

// The data of a site: a new one, or changes to one that exists.
const props = defineProps({
  site: { type: Object, default: null },      // null: a new site
  uids: { type: Array, default: () => [] },   // those taken already
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },       // what the server said
});
const emit = defineEmits(['save', 'cancel', 'dirty']);

const form = reactive(siteForm(props.site));
const start = JSON.stringify(form);
const isNew = computed(() => !props.site);
const errors = computed(() => siteErrors(form, { isNew: isNew.value, uids: props.uids }));
const dirty = computed(() => JSON.stringify(form) !== start);
const tried = ref(false);   // errors show once the button was pressed
const shown = (field) => (tried.value ? errors.value[field] : '');
watch(dirty, (value) => emit('dirty', value));

function submit() {
  tried.value = true;
  if (!Object.keys(errors.value).length) emit('save', sitePayload(form, props.site));
}

const FIELDS = computed(() => [
  { key: 'name', label: 'Nama lokasi', hint: 'Tampil di semua halaman dan laporan.' },
  { key: 'company_name', label: 'Nama perusahaan' },
  { key: 'uid', label: 'UID logger', hint: isNew.value ? 'Harus sama persis dengan UID di Pengaturan logger. Tidak bisa diubah setelah disimpan.' : 'Dipakai logger untuk mengirim data, jadi tidak bisa diubah.' },
  { key: 'point', label: 'Koordinat', hint: 'Di Google Maps: klik kanan titiknya, klik angkanya untuk menyalin, lalu tempel di sini. Boleh dikosongkan.', placeholder: '-6.17539, 106.82700' },
]);
const INPUT = 'mt-1 min-h-[40px] w-full rounded-lg border bg-white px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:bg-[#F2F6F6] disabled:text-muted sm:text-sm';
</script>

<template>
  <form class="space-y-4" novalidate @submit.prevent="submit">
    <div v-for="field in FIELDS" :key="field.key">
      <label :for="`site-${field.key}`" class="text-[13px] font-semibold text-ink">{{ field.label }}</label>
      <input
        :id="`site-${field.key}`"
        v-model="form[field.key]"
        type="text"
        autocomplete="off"
        :class="[INPUT, shown(field.key) ? 'border-breach' : 'border-[#DCE6E6]']"
        :placeholder="field.placeholder"
        :disabled="field.key === 'uid' && !isNew"
        :aria-invalid="shown(field.key) ? 'true' : undefined"
        :aria-describedby="shown(field.key) || field.hint ? `site-${field.key}-note` : undefined"
      />
      <p v-if="shown(field.key) || field.hint" :id="`site-${field.key}-note`" class="mt-1 text-xs" :class="shown(field.key) ? 'font-semibold text-breach' : 'text-muted'">{{ shown(field.key) || field.hint }}</p>
    </div>
    <div>
      <label for="site-timezone" class="text-[13px] font-semibold text-ink">Zona waktu</label>
      <select id="site-timezone" v-model="form.timezone" :class="[INPUT, 'border-[#DCE6E6]']">
        <option v-for="zone in ZONES" :key="zone.value" :value="zone.value">{{ zone.label }}</option>
      </select>
      <p class="mt-1 text-xs text-muted">Menentukan batas hari di grafik dan laporan.</p>
    </div>
    <div class="flex items-start gap-2.5">
      <input id="site-active" v-model="form.is_active" type="checkbox" class="mt-1 h-4 w-4 shrink-0 accent-primary rounded border-[#A9C4C5] text-primary focus:ring-primary" aria-describedby="site-active-note" />
      <div>
        <label for="site-active" class="text-[13px] font-semibold text-ink">Pantau lokasi ini</label>
        <p id="site-active-note" class="text-xs text-muted">Bila dimatikan, lokasi hilang dari halaman Logger dan Command Center, dan logger yang mati tidak memberi alarm. Data yang masuk tetap disimpan.</p>
      </div>
    </div>
    <p v-if="error" class="text-[13px] font-semibold text-breach" role="alert">{{ error }}</p>
    <div class="flex flex-wrap gap-2 border-t border-line pt-4">
      <button type="submit" class="min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" :disabled="saving || !dirty">
        {{ saving ? 'Menyimpan…' : isNew ? 'Tambah lokasi' : 'Simpan perubahan' }}
      </button>
      <button type="button" class="min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" @click="emit('cancel')">Batal</button>
    </div>
  </form>
</template>
