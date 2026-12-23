<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';

// Which parameters the table shows. A tick applies at once; the last one stays.
const props = defineProps({
  choices: { type: Array, default: () => [] }, // columnChoices(): { field, label, shown, note }
  modelValue: { type: Array, default: () => [] }, // the fields shown now
});
const emit = defineEmits(['update:modelValue']);

const root = ref(null);
const open = ref(false);
const isShown = (field) => props.modelValue.includes(field);
const standard = computed(() => props.choices.filter((choice) => choice.shown).map((choice) => choice.field));
const changed = computed(() => standard.value.join() !== props.modelValue.join());

function toggle(field) {
  const next = props.choices.map((choice) => choice.field)
    .filter((item) => (item === field ? !isShown(item) : isShown(item)));
  // The standard set needs no mention in the URL.
  if (next.length) emit('update:modelValue', next.join() === standard.value.join() ? [] : next);
}
const onOutside = (event) => { if (!root.value?.contains(event.target)) open.value = false; };
function onEscape() {
  open.value = false;
  root.value?.querySelector('button')?.focus();
}
onMounted(() => document.addEventListener('pointerdown', onOutside));
onUnmounted(() => document.removeEventListener('pointerdown', onOutside));
</script>

<template>
  <div ref="root" class="relative" @keydown.esc.stop="onEscape">
    <button
      type="button"
      class="flex min-h-[36px] w-full items-center justify-between gap-2 rounded-lg border border-[#DCE6E6] bg-white px-2.5 text-[13px] text-ink hover:border-[#A9C4C5] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary disabled:opacity-50 lg:w-auto"
      :aria-expanded="open ? 'true' : 'false'"
      :disabled="!choices.length"
      @click="open = !open"
    >
      <span>Kolom <span class="tabular-nums text-muted">{{ choices.length ? `${modelValue.length} dari ${choices.length}` : '' }}</span></span>
      <i class="fas fa-chevron-down text-[10px] text-muted" aria-hidden="true"></i>
    </button>
    <div v-if="open" class="absolute right-0 z-20 mt-1 w-56 rounded-lg border border-[#DCE6E6] bg-white p-1.5 shadow-card-md" role="group" aria-label="Kolom yang ditampilkan">
      <label
        v-for="choice in choices"
        :key="choice.field"
        class="flex min-h-[36px] cursor-pointer items-center gap-2.5 rounded-md px-2 text-[13px] text-ink hover:bg-[#F2F8F8]"
      >
        <input
          type="checkbox"
          class="h-4 w-4 accent-primary"
          :checked="isShown(choice.field)"
          :disabled="isShown(choice.field) && modelValue.length === 1"
          @change="toggle(choice.field)"
        >
        <span>{{ choice.label }}</span>
        <span v-if="choice.note" class="ml-auto text-xs text-muted">{{ choice.note }}</span>
      </label>
      <button
        v-if="changed"
        type="button"
        class="min-h-[36px] px-2 text-[13px] font-semibold text-primary hover:underline"
        @click="emit('update:modelValue', [])"
      >Kembali ke kolom biasa</button>
    </div>
  </div>
</template>
