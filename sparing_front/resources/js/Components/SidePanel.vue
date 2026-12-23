<script setup>
import { ref } from 'vue';

// The detail panel beside a list (Logger, Alarm): a header with a close button,
// optional tabs, and a body that scrolls on its own. From lg up a sticky column;
// below lg a full-screen sheet with a way back.
defineProps({
  title: { type: String, required: true },
  subtitle: { type: String, default: '' },
  status: { type: String, default: '' },
  statusClass: { type: String, default: '' },
  label: { type: String, required: true },      // the panel's spoken name
  closeLabel: { type: String, required: true },
  back: { type: String, required: true },       // where the phone's back button leads
  bodyAttrs: { type: Object, default: () => ({}) },
});
defineEmits(['close']);

const heading = ref(null);
defineExpose({ focusHeading: () => heading.value?.focus() });
</script>

<template>
  <aside
    class="fixed inset-0 z-40 flex flex-col bg-white lg:sticky lg:inset-auto lg:top-0 lg:z-auto lg:max-h-[calc(100dvh-9rem)] lg:rounded-xl lg:border lg:border-[#DCE6E6]"
    :aria-label="label"
  >
    <header class="border-b border-line px-4 pt-3 md:px-5" :class="$slots.tabs ? '' : 'pb-3'">
      <button
        type="button"
        class="mb-1 inline-flex min-h-[44px] items-center gap-1.5 text-[13px] font-semibold text-primary lg:hidden"
        @click="$emit('close')"
      >
        <i class="fas fa-arrow-left" aria-hidden="true"></i>{{ back }}
      </button>
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <!-- A site name may be cut (the list has it in full); an alarm's title may not. -->
          <h2 ref="heading" tabindex="-1" class="text-[17px] font-bold text-ink focus-visible:ring-0 focus-visible:ring-offset-0" :class="subtitle ? 'leading-snug' : 'truncate'">{{ title }}</h2>
          <p v-if="subtitle" class="text-[13px] text-ink">{{ subtitle }}</p>
          <p v-if="status" class="text-xs font-semibold" :class="statusClass">{{ status }}</p>
        </div>
        <button
          type="button"
          class="hidden h-8 w-8 shrink-0 items-center justify-center rounded-md text-muted hover:bg-[#EEF4F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary lg:inline-flex"
          :aria-label="closeLabel"
          @click="$emit('close')"
        >
          <i class="fas fa-times" aria-hidden="true"></i>
        </button>
      </div>
      <slot name="tabs" />
    </header>
    <div v-bind="bodyAttrs" class="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-4 md:px-5">
      <slot />
    </div>
  </aside>
</template>
