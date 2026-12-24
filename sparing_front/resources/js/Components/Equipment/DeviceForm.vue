<script setup>
import { computed, onMounted, reactive, ref, watch } from 'vue';
import { SENSOR_FIELDS, deviceErrors, deviceForm, devicePayload, thingLabel } from '@/Utils/equipment.js';
import { FIELD_LABELS } from '@/Utils/dashboardStatus.js';

// The data of a sensor, the logger or other equipment: a new one, or changes to one that exists.
const props = defineProps({
  site: { type: Object, required: true },         // from buildSites
  device: { type: Object, default: null },         // null: not registered yet
  field: { type: String, default: '' },            // the sensor to register; '' lets them choose
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
  canDelete: { type: Boolean, default: false },
});
const emit = defineEmits(['save', 'cancel', 'dirty', 'retire', 'delete']);

// Sensors the site does not have yet, for "Tambah alat lain".
const free = SENSOR_FIELDS.filter((field) => !props.site.sensors.some((sensor) => sensor.field === field));
const chooses = !props.device && !props.field;
const form = reactive(deviceForm(props.device, props.field || (props.site.sensors.length ? 'other' : free[0])));
const start = JSON.stringify(form);
const dirty = computed(() => JSON.stringify(form) !== start);
const errors = computed(() => deviceErrors(form));
const tried = ref(false);   // errors show once the button was pressed
const shown = (field) => (tried.value ? errors.value[field] : '');
const isLogger = computed(() => Boolean(props.device?.sends_data));
const title = computed(() => {
  if (chooses) return 'Tambah alat lain';
  return `Data ${props.field ? `sensor ${FIELD_LABELS[props.field]}` : props.device.field ? `sensor ${thingLabel(props.device)}` : isLogger.value ? 'logger' : props.device.name}`;
});
const heading = ref(null);
watch(dirty, (value) => emit('dirty', value));
onMounted(() => heading.value?.focus());

const FIELDS = computed(() => [
  ...(form.kind === 'other' ? [{ key: 'name', label: 'Nama alat', hint: isLogger.value ? '' : 'Misalnya panel surya, UPS, atau pompa sampel.' }] : []),
  { key: 'model', label: 'Merk dan tipe' },
  { key: 'serial_no', label: isLogger.value ? 'ID logger' : 'Nomor seri', disabled: isLogger.value, hint: isLogger.value ? 'Dipakai logger saat mengirim data, jadi tidak bisa diubah.' : '' },
  ...(form.kind === 'other' ? [] : [{ key: 'modbus_addr', label: 'Alamat Modbus', mode: 'numeric', hint: 'Hanya catatan. Alamat yang dipakai diatur di Pengaturan logger.' }]),
]);
function submit() {
  tried.value = true;
  if (!Object.keys(errors.value).length) emit('save', devicePayload(form, props.device));
}
const INPUT = 'mt-1 min-h-[40px] w-full rounded-lg border bg-white px-3 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:bg-[#F2F6F6] disabled:text-muted sm:text-sm';
const PLAIN = 'min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary';
</script>

<template>
  <form class="space-y-4" novalidate @submit.prevent="submit">
    <h3 ref="heading" tabindex="-1" class="text-[15px] font-bold text-ink focus-visible:outline-none focus-visible:ring-0">{{ title }}</h3>
    <div v-if="chooses">
      <label for="device-kind" class="text-[13px] font-semibold text-ink">Jenis alat</label>
      <select id="device-kind" v-model="form.kind" :class="[INPUT, 'border-[#DCE6E6]']">
        <option v-for="field in free" :key="field" :value="field">Sensor {{ FIELD_LABELS[field] }}</option>
        <option value="other">Alat lain</option>
      </select>
    </div>
    <div v-for="field in FIELDS" :key="field.key">
      <label :for="`device-${field.key}`" class="text-[13px] font-semibold text-ink">{{ field.label }}</label>
      <input
        :id="`device-${field.key}`"
        v-model="form[field.key]"
        type="text"
        autocomplete="off"
        maxlength="128"
        :inputmode="field.mode"
        :disabled="field.disabled"
        :class="[INPUT, shown(field.key) ? 'border-breach' : 'border-[#DCE6E6]']"
        :aria-invalid="shown(field.key) ? 'true' : undefined"
        :aria-describedby="shown(field.key) || field.hint ? `device-${field.key}-note` : undefined"
      />
      <p v-if="shown(field.key) || field.hint" :id="`device-${field.key}-note`" class="mt-1 text-xs" :class="shown(field.key) ? 'font-semibold text-breach' : 'text-muted'">{{ shown(field.key) || field.hint }}</p>
    </div>
    <p v-if="error" class="text-[13px] font-semibold text-breach" role="alert">{{ error }}</p>
    <div class="flex flex-wrap gap-2 border-t border-line pt-4">
      <button type="submit" class="min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" :disabled="saving || !dirty">{{ saving ? 'Menyimpan…' : 'Simpan data alat' }}</button>
      <button type="button" :class="PLAIN" @click="emit('cancel')">Batal</button>
    </div>
    <div v-if="device && !isLogger" class="border-t border-line pt-4">
      <div class="flex flex-wrap gap-2">
        <button type="button" :class="PLAIN" @click="emit('retire')">Sudah diganti atau dilepas</button>
        <button v-if="canDelete && !device.records" type="button" class="min-h-[40px] rounded-lg border border-[#E6C9BC] bg-white px-4 text-[13px] font-semibold text-breach hover:bg-breach-soft focus-visible:outline focus-visible:outline-2 focus-visible:outline-breach" @click="emit('delete')">Hapus</button>
      </div>
      <p class="mt-2 text-xs text-muted">Catatan perawatannya tetap tersimpan{{ device.field ? ', dan sensor penggantinya bisa dicatat sebagai alat baru' : '' }}.</p>
    </div>
  </form>
</template>
