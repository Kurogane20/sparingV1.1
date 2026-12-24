<script setup>
// The tabs in the header of a side panel. The panel's body is `${name}-tabpanel`.
defineProps({
  name: { type: String, required: true },
  tabs: { type: Array, required: true },    // [{key, label}]
  tab: { type: String, required: true },
  label: { type: String, required: true },
});
defineEmits(['update:tab']);
</script>

<template>
  <div class="mt-2 flex gap-1 overflow-x-auto" role="tablist" :aria-label="label">
    <button
      v-for="item in tabs"
      :id="`${name}-tab-${item.key}`"
      :key="item.key"
      type="button"
      role="tab"
      class="min-h-[40px] shrink-0 border-b-2 px-3 text-[13px] font-semibold"
      :class="tab === item.key ? 'border-primary text-primary' : 'border-transparent text-muted hover:text-ink'"
      :aria-selected="tab === item.key ? 'true' : 'false'"
      :aria-controls="`${name}-tabpanel`"
      @click="$emit('update:tab', item.key)"
    >{{ item.label }}</button>
  </div>
</template>
