<script setup>
import { computed, ref } from 'vue';

// Silences and episodes: what and when at the left, why or how much at the right.
// A long list shows its first rows until asked for the rest.
const props = defineProps({
  rows: { type: Array, required: true }, // [{key, title, detail, text, note, strong}]
  shown: { type: Number, default: 6 },
  noun: { type: String, required: true }, // "jeda", "kejadian"
});
const all = ref(false);
const visible = computed(() => (all.value ? props.rows : props.rows.slice(0, props.shown)));
</script>

<template>
  <ul class="divide-y divide-line text-[13px]">
    <li v-for="row in visible" :key="row.key" class="grid gap-x-6 gap-y-0.5 px-4 py-3 sm:grid-cols-2 sm:px-5">
      <div class="min-w-0">
        <p class="font-semibold text-ink">{{ row.title }}</p>
        <p class="text-muted">{{ row.detail }}</p>
      </div>
      <div class="min-w-0">
        <p :class="row.strong ? 'font-semibold text-breach' : 'text-ink'">{{ row.text }}</p>
        <p v-if="row.note" class="break-words text-muted">{{ row.note }}</p>
      </div>
    </li>
  </ul>
  <button
    v-if="rows.length > shown"
    type="button"
    class="w-full border-t border-line px-4 py-2.5 text-left text-[13px] font-semibold text-primary hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
    :aria-expanded="all ? 'true' : 'false'"
    @click="all = !all"
  >{{ all ? 'Ringkas lagi' : `Lihat semua ${rows.length} ${noun}` }}</button>
</template>
