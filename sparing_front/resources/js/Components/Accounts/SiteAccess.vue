<script setup>
import { computed } from 'vue';
import { accessBySite } from '@/Utils/accounts.js';

// The same access the other way round: who can open a site. Shown while no account is open.
const props = defineProps({
  sites: { type: Array, required: true },
  accounts: { type: Array, required: true },    // from buildAccounts
});
defineEmits(['select']);
const rows = computed(() => accessBySite(props.sites, props.accounts));
</script>

<template>
  <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white lg:sticky lg:top-0" aria-label="Akses per lokasi">
    <div class="border-b border-line px-4 py-3 sm:px-5">
      <h3 class="text-[15px] font-bold text-ink">Akses per lokasi</h3>
      <p class="text-[13px] text-muted">Akun yang bisa melihat tiap lokasi, selain admin.</p>
    </div>
    <dl class="divide-y divide-line">
      <div v-for="site in rows" :key="site.uid" class="gap-4 px-4 py-2.5 text-[13px] sm:grid sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] sm:px-5">
        <dt class="font-semibold" :class="site.is_active ? 'text-ink' : 'text-muted'">{{ site.name }}</dt>
        <dd v-if="site.accounts.length" class="break-words">
          <template v-for="(account, i) in site.accounts" :key="account.uid"><button type="button" class="font-semibold text-primary hover:underline" @click="$emit('select', account.uid)">{{ account.name }}</button>{{ i < site.accounts.length - 1 ? ', ' : '' }}</template>
        </dd>
        <dd v-else class="text-muted">Hanya admin</dd>
      </div>
    </dl>
    <p v-if="!rows.length" class="px-4 py-5 text-[13px] text-muted sm:px-5">Belum ada lokasi.</p>
  </section>
</template>
