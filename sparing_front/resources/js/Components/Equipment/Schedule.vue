<script setup>
import { computed } from 'vue';
import { dueTone, dueWhen, schedule } from '@/Utils/equipment.js';

// What has to be done at which site, the overdue first. Shown while no site is open.
const props = defineProps({
  sites: { type: Array, required: true },    // from buildSites
  canEdit: { type: Boolean, default: false },
});
defineEmits(['select']);

const groups = computed(() => schedule(props.sites));
const without = computed(() => props.sites.filter((site) => site.is_active && !site.due.length));
const TONE = { late: 'font-semibold text-breach', soon: 'font-semibold text-ink', later: 'text-muted' };
</script>

<template>
  <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white lg:sticky lg:top-0" aria-label="Jadwal perawatan">
    <h3 class="border-b border-line px-4 py-3 text-[15px] font-bold text-ink sm:px-5">Jadwal perawatan</h3>
    <div v-if="!groups.length" class="px-4 py-5 text-[13px] text-ink sm:px-5">
      <p class="font-semibold">Belum ada perawatan yang dijadwalkan.</p>
      <p v-if="canEdit" class="mt-1 max-w-prose text-muted">Pilih lokasi, lalu catat kalibrasi atau pembersihan terakhir tiap sensor beserta jadwal berikutnya. Semua jadwal akan tampil di sini, yang lewat paling atas.</p>
    </div>
    <template v-else>
      <div v-for="group in groups" :key="group.key" class="border-t border-line first-of-type:border-t-0">
        <h4 class="px-4 pb-1 pt-3 text-[12.5px] text-muted sm:px-5">{{ group.label }}</h4>
        <ul class="pb-2">
          <li v-for="item in group.items" :key="`${item.device.id}-${item.type}`">
            <button
              type="button"
              class="flex w-full items-baseline justify-between gap-3 px-4 py-2 text-left text-[13px] hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary sm:px-5"
              @click="$emit('select', item.site.uid)"
            >
              <span class="min-w-0"><span class="font-semibold text-ink">{{ item.text }}</span> <span class="text-muted">{{ item.site.name }}</span></span>
              <span class="shrink-0" :class="TONE[dueTone(item)]">{{ dueWhen(item) }}</span>
            </button>
          </li>
        </ul>
      </div>
      <p v-if="without.length" class="border-t border-line px-4 py-2.5 text-[13px] text-muted sm:px-5">
        Belum punya jadwal:
        <template v-for="(site, i) in without" :key="site.uid"><button type="button" class="font-semibold text-primary hover:underline" @click="$emit('select', site.uid)">{{ site.name }}</button>{{ i < without.length - 1 ? ', ' : '.' }}</template>
      </p>
    </template>
  </section>
</template>
