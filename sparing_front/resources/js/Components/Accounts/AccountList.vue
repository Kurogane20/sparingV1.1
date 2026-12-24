<script setup>
import { computed } from 'vue';
import { accessText, groupAccounts, rowDomId } from '@/Utils/accounts.js';

// The accounts in groups per role, with the sites they see. A row opens the panel.
const props = defineProps({
  accounts: { type: Array, required: true },    // from buildAccounts
  search: { type: String, default: '' },
  selected: { type: String, default: null },
  me: { type: Number, default: null },
});
defineEmits(['select']);
const groups = computed(() => groupAccounts(props.accounts, props.search));
</script>

<template>
  <div>
    <section v-for="group in groups" :key="group.key" class="border-t border-line first:border-t-0">
      <h3 class="px-4 pb-1 pt-3 text-[12.5px] text-muted sm:px-5">{{ group.label }} ({{ group.items.length }})</h3>
      <ul class="pb-1">
        <li v-for="account in group.items" :key="account.uid">
          <button
            :id="rowDomId(account.uid)"
            type="button"
            class="flex w-full items-center gap-3 px-4 py-2.5 text-left transition-colors focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
            :class="selected === account.uid ? 'bg-primary-soft' : 'hover:bg-[#F7FAFA]'"
            :aria-current="selected === account.uid ? 'true' : undefined"
            @click="$emit('select', account.uid)"
          >
            <span class="min-w-0 flex-1 sm:flex sm:items-center sm:justify-between sm:gap-4 lg:block xl:flex">
              <span class="block min-w-0">
                <span class="block break-words text-[14.5px] font-bold" :class="account.is_active ? 'text-ink' : 'text-muted'">{{ account.name }}<span v-if="account.id === me" class="font-normal text-muted"> (Anda)</span></span>
                <span class="block break-all text-[13px] text-muted">{{ account.email }}</span>
              </span>
              <span class="mt-0.5 block text-[13px] sm:mt-0 sm:max-w-[50%] sm:text-right lg:mt-0.5 lg:max-w-none lg:text-left xl:mt-0 xl:max-w-[50%] xl:text-right" :class="accessText(account).tone === 'late' ? 'font-semibold text-breach' : 'text-ink'">{{ accessText(account).text }}</span>
            </span>
            <i class="fas fa-chevron-right shrink-0 text-xs text-muted" aria-hidden="true"></i>
          </button>
        </li>
      </ul>
    </section>
    <p v-if="!groups.length" class="px-5 py-10 text-center text-[13px] text-muted">Tidak ada akun yang cocok dengan “{{ search.trim() }}”.</p>
  </div>
</template>
