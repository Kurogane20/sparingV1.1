<script setup>
// The period in three figures, above the trend line: output of periodFacts().
defineProps({
  facts: { type: Array, default: () => [] }, // { label, value, note }
});
</script>

<template>
  <dl v-if="facts.length" class="flex flex-wrap gap-x-8 gap-y-2" aria-label="Ringkasan periode">
    <div v-for="fact in facts" :key="fact.label" class="min-w-0">
      <dt class="text-xs text-muted">{{ fact.label }}</dt>
      <dd class="flex flex-wrap items-baseline gap-x-2 text-[15px] font-semibold tabular-nums text-ink">
        {{ fact.value }}<span v-if="fact.note" class="text-xs font-normal text-muted">{{ fact.note }}</span>
      </dd>
    </div>
  </dl>
</template>
