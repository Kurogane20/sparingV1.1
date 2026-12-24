<script setup>
import { computed, onMounted, ref, watch } from 'vue';
import PasswordField from '@/Components/PasswordField.vue';
import { PASSWORD_RULE, makePassword, passwordError } from '@/Utils/accounts.js';

// An admin sets a new password for someone who lost theirs.
defineProps({
  account: { type: Object, required: true },
  saving: { type: Boolean, default: false },
  error: { type: String, default: '' },
});
const emit = defineEmits(['save', 'cancel', 'dirty']);

const text = ref('');
const tried = ref(false);
const wrong = computed(() => (tried.value ? passwordError(text.value) : ''));
const heading = ref(null);
const field = ref(null);
watch(() => Boolean(text.value), (value) => emit('dirty', value));
onMounted(() => heading.value?.focus());

function invent() {
  text.value = makePassword();
  field.value.show();
}
function submit() {
  tried.value = true;
  if (!passwordError(text.value)) emit('save', text.value);
}
</script>

<template>
  <form class="space-y-4" novalidate autocomplete="off" @submit.prevent="submit">
    <div>
      <h3 ref="heading" tabindex="-1" class="text-[15px] font-bold text-ink focus-visible:outline-none focus-visible:ring-0">Ganti password</h3>
      <p class="mt-0.5 text-[13px] text-muted">Password lama langsung tidak berlaku, dan {{ account.name }} harus masuk lagi di semua perangkat.</p>
    </div>
    <div>
      <PasswordField id="reset-password" ref="field" v-model="text" label="Password baru" :hint="PASSWORD_RULE" :error="wrong" />
      <button type="button" class="mt-1 min-h-[32px] text-[13px] font-semibold text-primary hover:underline" @click="invent">Buatkan password</button>
    </div>
    <p v-if="error" class="text-[13px] font-semibold text-breach" role="alert">{{ error }}</p>
    <div class="flex flex-wrap gap-2 border-t border-line pt-4">
      <button type="submit" class="min-h-[40px] rounded-lg bg-primary px-4 text-[13px] font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary" :disabled="saving || !text">{{ saving ? 'Menyimpan…' : 'Ganti password' }}</button>
      <button type="button" class="min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-4 text-[13px] font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary" @click="emit('cancel')">Batal</button>
    </div>
  </form>
</template>
