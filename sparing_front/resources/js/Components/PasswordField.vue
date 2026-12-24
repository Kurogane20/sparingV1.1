<script setup>
import { computed, ref } from 'vue';

// A password with a button to read what was typed, so nobody has to type it twice.
const text = defineModel({ type: String, required: true });
const props = defineProps({
  id: { type: String, required: true },
  label: { type: String, required: true },
  autocomplete: { type: String, default: 'new-password' },
  hint: { type: String, default: '' },
  error: { type: String, default: '' },
});
const seen = ref(false);
const note = computed(() => props.error || props.hint);
defineExpose({ show: () => { seen.value = true; } });
</script>

<template>
  <div>
    <label :for="id" class="text-[13px] font-semibold text-ink">{{ label }}</label>
    <div class="relative mt-1">
      <input
        :id="id"
        v-model="text"
        :type="seen ? 'text' : 'password'"
        :autocomplete="autocomplete"
        autocapitalize="off"
        spellcheck="false"
        maxlength="128"
        class="min-h-[40px] w-full rounded-lg border bg-white pl-3 pr-28 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-sm"
        :class="error ? 'border-breach' : 'border-[#DCE6E6]'"
        :aria-invalid="error ? 'true' : undefined"
        :aria-describedby="note ? `${id}-note` : undefined"
      />
      <button
        type="button"
        class="absolute inset-y-0 right-0 px-3 text-[13px] font-semibold text-primary hover:underline"
        :aria-label="`${seen ? 'Sembunyikan' : 'Tampilkan'} ${label.toLowerCase()}`"
        @click="seen = !seen"
      >{{ seen ? 'Sembunyikan' : 'Tampilkan' }}</button>
    </div>
    <p v-if="note" :id="`${id}-note`" class="mt-1 text-xs" :class="error ? 'font-semibold text-breach' : 'text-muted'">{{ note }}</p>
  </div>
</template>
