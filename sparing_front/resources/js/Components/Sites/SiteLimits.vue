<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import { useApi } from '@/Composables/useApi';
import { useToast } from '@/Composables/useToast';
import { allDefault, limitChanges, limitError, limitRows, limitWords } from '@/Utils/sites.js';
import logger from '@/Utils/logger';

// The limits of one site: a table to read, and to fill in for those who may.
const props = defineProps({
  site: { type: Object, required: true },
  canEdit: { type: Boolean, default: false },
});
const emit = defineEmits(['dirty']);
const { getAlertRules, createAlertRule, updateAlertRule } = useApi();
const toast = useToast();

const rules = ref(null);
const rows = ref([]);
const failed = ref(false);
const saving = ref(false);
const saveError = ref('');
const air = ref(false);

const errors = computed(() => Object.fromEntries(rows.value.map((row) => [row.field, limitError(row)]).filter(([, error]) => error)));
const changes = computed(() => limitChanges(rows.value));
const visible = computed(() => rows.value.filter((row) => !row.air || air.value));
const hidden = computed(() => rows.value.filter((row) => row.air).map((row) => row.label));
watch(() => changes.value.length > 0, (value) => emit('dirty', value));

function reset() {
  rows.value = limitRows(rules.value);
  saveError.value = '';
}
async function load() {
  failed.value = false;
  try {
    const list = await getAlertRules(props.site.uid);
    rules.value = Array.isArray(list) ? list : [];
    reset();
  } catch (e) {
    logger.error('Failed to load the site limits:', e);
    failed.value = true;
  }
}
async function save() {
  if (saving.value || Object.keys(errors.value).length) return;
  saving.value = true;
  saveError.value = '';
  try {
    for (const { field, id, body } of changes.value) {
      if (id) await updateAlertRule(id, body);
      else await createAlertRule(props.site.uid, { field, ...body });
    }
    await load();
    toast.success('Baku mutu disimpan.');
  } catch (e) {
    // What was typed stays, so saving again finishes the rest.
    logger.error('Failed to save the site limits:', e);
    saveError.value = 'Baku mutu belum tersimpan semua. Coba simpan lagi.';
  } finally {
    saving.value = false;
  }
}
onMounted(load);

const GROUPS = [
  { kind: 'danger', label: 'Baku mutu', spoken: 'baku mutu' },
  { kind: 'warning', label: 'Peringatan dini', spoken: 'peringatan dini' },
];
const ends = (row, kind) => [
  ...(row.lower ? [{ key: `${kind}_min`, spoken: 'paling rendah' }] : []), { key: `${kind}_max`, spoken: 'paling tinggi' },
];
</script>

<template>
  <div v-if="failed" class="text-[13px] text-muted">
    Baku mutu belum bisa dimuat.
    <button type="button" class="font-semibold text-primary hover:underline" @click="load">Coba lagi</button>
  </div>
  <div v-else-if="!rules" class="h-56 animate-pulse rounded-lg bg-[#E3ECEC] motion-reduce:animate-none" aria-label="Memuat baku mutu"></div>
  <form v-else novalidate @submit.prevent="save">
    <p v-if="allDefault(rules)" class="mb-3 rounded-lg bg-[#FBF3E0] px-3 py-2.5 text-[13px] text-ink">
      Semua angka ini masih bawaan aplikasi. Cocokkan dengan izin lingkungan atau aturan yang berlaku untuk lokasi ini.
    </p>
    <table class="w-full table-fixed text-[13px]">
      <thead>
        <tr class="text-left align-bottom text-xs text-muted">
          <th scope="col" class="w-[5.25rem] pb-2 font-semibold">Parameter</th>
          <th v-for="group in GROUPS" :key="group.kind" scope="col" class="pb-2 pl-3 font-semibold">{{ group.label }}</th>
        </tr>
      </thead>
      <tbody v-for="row in visible" :key="row.field" class="border-t border-line">
        <tr>
          <th scope="row" class="py-2 text-left align-middle font-bold text-ink">
            {{ row.label }}
            <span v-if="row.unit" class="block text-xs font-normal text-muted">{{ row.unit }}</span>
          </th>
          <td v-for="group in GROUPS" :key="group.kind" class="py-2 pl-3 align-middle">
            <span v-if="!canEdit" class="tabular-nums" :class="limitWords(row, group.kind) === 'belum diatur' ? 'text-muted' : 'text-ink'">{{ limitWords(row, group.kind) }}</span>
            <span v-else class="flex items-center gap-1.5">
              <template v-for="(end, i) in ends(row, group.kind)" :key="end.key">
                <span v-if="i" class="text-muted" aria-hidden="true">–</span>
                <input
                  v-model="row.values[end.key]"
                  type="text"
                  inputmode="decimal"
                  autocomplete="off"
                  class="min-h-[40px] w-full min-w-0 rounded-lg border bg-white px-2 text-base tabular-nums text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:min-h-[36px] sm:text-sm"
                  :class="errors[row.field] ? 'border-breach' : 'border-[#DCE6E6]'"
                  :aria-label="`${row.label}, ${group.spoken} ${end.spoken}`"
                  :aria-invalid="errors[row.field] ? 'true' : undefined"
                />
              </template>
            </span>
          </td>
        </tr>
        <tr v-if="errors[row.field]">
          <td colspan="3" class="pb-2 text-xs font-semibold text-breach" role="alert">{{ errors[row.field] }}</td>
        </tr>
      </tbody>
    </table>
    <button v-if="hidden.length && !air" type="button" class="mt-2 text-[13px] font-semibold text-primary hover:underline" @click="air = true">Tampilkan juga {{ hidden.join(', ') }}</button>

    <p class="mt-3 border-t border-line pt-3 text-xs text-muted">
      Bacaan di luar baku mutu memberi alarm dan dihitung sebagai pelanggaran. Peringatan dini memberi tahu lebih awal, sebelum batasnya terlewati. Kolom yang kosong berarti tanpa batas.
      <template v-if="canEdit"> Perubahan langsung berlaku untuk alarm berikutnya dan untuk semua laporan, termasuk bulan yang sudah lewat.</template>
    </p>
    <template v-if="canEdit">
      <p v-if="saveError" class="mt-3 text-[13px] font-semibold text-breach" role="alert">{{ saveError }}</p>
      <div class="mt-4 flex flex-wrap gap-2">
        <button type="submit" class="min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" :disabled="saving || !changes.length || Object.keys(errors).length > 0">
          {{ saving ? 'Menyimpan…' : 'Simpan baku mutu' }}
        </button>
        <button v-if="changes.length && !saving" type="button" class="min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" @click="reset">Batalkan perubahan</button>
      </div>
    </template>
  </form>
</template>
