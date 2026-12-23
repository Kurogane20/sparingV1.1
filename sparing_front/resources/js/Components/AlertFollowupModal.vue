<template>
  <div
    v-if="open"
    class="fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4"
    @click.self="$emit('close')"
    @keydown.esc.stop="$emit('close')"
  >
    <div class="w-full max-w-md rounded-xl border border-[#DCE6E6] bg-white p-5" role="dialog" aria-modal="true" aria-labelledby="followup-title">
      <h3 id="followup-title" class="text-[15px] font-bold text-ink">Mulai tindak lanjut</h3>
      <p v-if="alert" class="mb-3 mt-0.5 text-[13px] text-muted">{{ summary }}</p>
      <label for="followup-note" class="mb-1 block text-[13px] font-semibold text-ink">Catatan (boleh kosong)</label>
      <textarea
        id="followup-note"
        ref="field"
        v-model="note"
        rows="4"
        class="w-full rounded-lg border border-[#C4D1D3] p-2.5 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px]"
      ></textarea>
      <div class="mt-4 flex justify-end gap-2 text-[13px]">
        <button type="button" class="min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-3 font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA]" @click="$emit('close')">Batal</button>
        <button type="button" class="min-h-[40px] rounded-lg bg-primary px-3 font-semibold text-white hover:bg-primary-dark" @click="$emit('submit', { note: note.trim() })">Mulai tindak lanjut</button>
      </div>
    </div>
  </div>
</template>

<script setup>
import { computed, nextTick, ref, watch } from 'vue';
import { alarmSentence, alarmTitle } from '@/Utils/alarms.js';

// The dashboard's short form: take on the alarm of the breach on screen. Closing
// an alarm happens on the Alarm page.
const props = defineProps({ open: Boolean, alert: { type: Object, default: null } });
defineEmits(['close', 'submit']);
const note = ref('');
const field = ref(null);
const summary = computed(() => [`${alarmTitle(props.alert)}.`, alarmSentence(props.alert)].filter(Boolean).join(' '));
watch(() => props.open, (isOpen) => {
  if (!isOpen) return;
  note.value = '';
  nextTick(() => field.value?.focus());
});
</script>
