<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { NEXT, addMonths, kindsFor, nextOf, recordErrors, recordForm, recordPayload, targets, usualNext } from '@/Utils/equipment.js';
import { formatDate } from '@/Utils/helpers.js';
import { columnUnit, periodText } from '@/Utils/history.js';

// Work that was done on a sensor or other equipment, and when it is due again.
const props = defineProps({
  site: { type: Object, required: true },      // from buildSites
  target: { type: String, default: '' },        // the thing chosen beforehand
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['save', 'cancel', 'dirty']);

const things = targets(props.site);
const form = reactive(recordForm(props.site, props.target));
const start = JSON.stringify(form);
const dirty = computed(() => JSON.stringify(form) !== start);
const thing = computed(() => things.find((item) => item.key === form.target) ?? null);
const kinds = computed(() => kindsFor(thing.value));
const kind = computed(() => kinds.value.find((item) => item.key === form.type));
const errors = computed(() => recordErrors(form, props.site));
const tried = ref(false);   // errors show once the button was pressed
const shown = (field) => (tried.value ? errors.value[field] : '');
const unit = computed(() => (thing.value?.field ? columnUnit(thing.value.field) : ''));
const next = computed(() => nextOf(form));
const replaced = computed(() => thing.value?.device?.due?.find((due) => due.type === form.type));
const heading = ref(null);

watch(dirty, (value) => emit('dirty', value));
watch(() => [form.target, form.type], () => {
  if (!kind.value) form.type = 'inspection';   // a logger is not calibrated
  form.next = usualNext(thing.value?.device, form.type, props.site.timezone);
});
onMounted(() => heading.value?.focus());

function submit() {
  tried.value = true;
  if (!Object.keys(errors.value).length) emit('save', { target: thing.value, body: recordPayload(form, props.site.timezone) });
}
const nextLabel = (option) => (Number(option.value) && form.date ? `${option.label} (${periodText({ from: addMonths(form.date, Number(option.value)), to: addMonths(form.date, Number(option.value)) })})` : option.label);
const INPUT = 'mt-1 min-h-[40px] w-full rounded-lg border bg-white px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-sm';
const border = (field) => (shown(field) ? 'border-breach' : 'border-[#DCE6E6]');
const LABEL = 'text-[13px] font-semibold text-ink';
</script>

<template>
  <form class="space-y-4" novalidate @submit.prevent="submit">
    <h3 ref="heading" tabindex="-1" class="text-[15px] font-bold text-ink focus-visible:outline-none focus-visible:ring-0">Catat perawatan</h3>
    <div>
      <label for="record-target" :class="LABEL">Alat</label>
      <select id="record-target" v-model="form.target" :class="[INPUT, border('target')]" :aria-invalid="shown('target') ? 'true' : undefined" aria-describedby="record-target-note">
        <option value="" disabled>Pilih alat</option>
        <option v-for="item in things" :key="item.key" :value="item.key">{{ item.label }}</option>
      </select>
      <p v-if="shown('target')" id="record-target-note" class="mt-1 text-xs font-semibold text-breach">{{ shown('target') }}</p>
    </div>
    <fieldset>
      <legend :class="LABEL">Yang dikerjakan</legend>
      <div class="mt-1.5 flex flex-wrap gap-1.5">
        <label
          v-for="item in kinds"
          :key="item.key"
          class="inline-flex min-h-[36px] cursor-pointer items-center rounded-full border px-3.5 text-[13px] font-semibold transition-colors has-[:focus-visible]:outline has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-primary"
          :class="form.type === item.key ? 'border-primary bg-primary-soft text-primary' : 'border-[#DCE6E6] bg-white text-ink hover:border-[#A9C4C5]'"
        ><input v-model="form.type" type="radio" name="record-type" class="sr-only" :value="item.key" />{{ item.label }}</label>
      </div>
    </fieldset>
    <div>
      <label for="record-date" :class="LABEL">Tanggal dikerjakan</label>
      <input id="record-date" v-model="form.date" type="date" :class="[INPUT, border('date')]" :aria-invalid="shown('date') ? 'true' : undefined" aria-describedby="record-date-note" />
      <p v-if="shown('date')" id="record-date-note" class="mt-1 text-xs font-semibold text-breach">{{ shown('date') }}</p>
    </div>
    <div v-if="form.type === 'calibration'">
      <div class="grid grid-cols-2 gap-3">
        <div v-for="[key, label] in [['before', 'Bacaan sebelum'], ['after', 'Bacaan sesudah']]" :key="key">
          <label :for="`record-${key}`" :class="LABEL">{{ label }}<span v-if="unit" class="font-normal text-muted"> ({{ unit }})</span></label>
          <input :id="`record-${key}`" v-model="form[key]" type="text" inputmode="decimal" autocomplete="off" :class="[INPUT, border('reading')]" aria-describedby="record-reading-note" />
        </div>
      </div>
      <p id="record-reading-note" class="mt-1 text-xs" :class="shown('reading') ? 'font-semibold text-breach' : 'text-muted'">{{ shown('reading') || 'Angka yang ditunjukkan sensor. Boleh dikosongkan.' }}</p>
    </div>
    <div>
      <label for="record-notes" :class="LABEL">{{ form.type === 'note' ? 'Catatan' : 'Keterangan' }}</label>
      <textarea id="record-notes" v-model="form.notes" rows="3" :class="[INPUT, 'py-2', border('notes')]" :aria-invalid="shown('notes') ? 'true' : undefined" aria-describedby="record-notes-note"></textarea>
      <p id="record-notes-note" class="mt-1 text-xs" :class="shown('notes') ? 'font-semibold text-breach' : 'text-muted'">{{ shown('notes') || 'Misalnya larutan standar yang dipakai, suku cadang yang diganti, atau nama petugas.' }}</p>
    </div>
    <div v-if="kind?.next">
      <label for="record-next" :class="LABEL">Jadwal berikutnya</label>
      <select id="record-next" v-model="form.next" :class="[INPUT, 'border-[#DCE6E6]']" aria-describedby="record-next-note">
        <option v-for="option in NEXT" :key="option.value" :value="option.value">{{ nextLabel(option) }}</option>
      </select>
      <input v-if="form.next === 'date'" v-model="form.nextDate" type="date" aria-label="Tanggal jadwal berikutnya" :class="[INPUT, border('next')]" :aria-invalid="shown('next') ? 'true' : undefined" aria-describedby="record-next-note" />
      <p v-if="shown('next') || replaced" id="record-next-note" class="mt-1 text-xs" :class="shown('next') ? 'font-semibold text-breach' : 'text-muted'">{{ shown('next') || `${next ? 'Menggantikan' : 'Menghapus'} jadwal ${formatDate(replaced.at, false, site.timezone)}.` }}</p>
    </div>
    <p v-if="error" class="text-[13px] font-semibold text-breach" role="alert">{{ error }}</p>
    <div class="flex flex-wrap gap-2 border-t border-line pt-4">
      <button type="submit" class="min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" :disabled="saving">{{ saving ? 'Menyimpan…' : 'Simpan catatan' }}</button>
      <button type="button" class="min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" @click="emit('cancel')">Batal</button>
    </div>
  </form>
</template>
