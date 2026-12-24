<script setup>
import { isSilent, rowDomId, sentText } from '@/Utils/sites.js';

// One row per site; a row is a button that opens the panel.
defineProps({
  sites: { type: Array, required: true },
  selected: { type: String, default: null },
  now: { type: Number, default: () => Date.now() },
});
defineEmits(['select']);
</script>

<template>
  <ul>
    <li v-for="site in sites" :key="site.uid" class="border-t border-line first:border-t-0">
      <button
        :id="rowDomId(site.uid)"
        type="button"
        class="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
        :class="selected === site.uid ? 'bg-primary-soft' : 'hover:bg-[#F7FAFA]'"
        :aria-current="selected === site.uid ? 'true' : undefined"
        @click="$emit('select', site.uid)"
      >
        <span class="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-4 lg:block xl:flex">
          <span class="block min-w-0">
            <span class="block text-[14.5px] font-bold" :class="site.is_active ? 'text-ink' : 'text-muted'">{{ site.name }}</span>
            <span class="block text-[13px] text-muted">{{ site.company_name }}</span>
          </span>
          <span class="mt-0.5 block shrink-0 text-[13px] sm:mt-0 lg:mt-0.5 xl:mt-0" :class="isSilent(site, now) ? 'font-semibold text-breach' : 'text-muted'">{{ site.is_active ? '' : 'Tidak dipantau. ' }}{{ sentText(site, now) }}</span>
        </span>
        <i class="fas fa-chevron-right shrink-0 text-xs text-muted" aria-hidden="true"></i>
      </button>
    </li>
  </ul>
</template>
