<script setup>
import { computed } from 'vue';
import CompletenessBar from '@/Components/Dashboard/CompletenessBar.vue';
import ReadingCell from '@/Components/Overview/ReadingCell.vue';
import { FIELD_LABELS } from '@/Utils/dashboardStatus.js';
import { clockText, goneFor, lastData, lostText, pctText, shownFields, unitOf } from '@/Utils/overview.js';

// One row per site, worst first. The name opens the site's dashboard, a reason the page that says more.
// Below xl a row is a card: the parameters would not fit next to each other.
const props = defineProps({
  groups: { type: Array, required: true },   // siteGroups()
  now: { type: Number, default: () => Date.now() },
});

const fields = computed(() => shownFields(props.groups));
const watched = computed(() => props.groups.some((group) => group.key !== 'gone'));
const columns = computed(() => ({ '--cols': `minmax(11rem,1.5fr) repeat(${fields.value.length},minmax(5.25rem,1fr)) minmax(7.5rem,1fr) 7rem` }));
const FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary';
</script>

<template>
  <section class="overflow-hidden rounded-xl border border-[#DCE6E6] bg-white" aria-label="Kondisi tiap lokasi" :style="columns">
    <div v-if="watched" class="hidden gap-4 px-5 py-2.5 text-xs text-muted xl:grid xl:[grid-template-columns:var(--cols)]" aria-hidden="true">
      <span>Lokasi</span>
      <span v-for="field in fields" :key="field"><b class="font-semibold text-ink">{{ FIELD_LABELS[field] }}</b>{{ unitOf(field) ? ` ${unitOf(field)}` : '' }}</span>
      <span>Kelengkapan hari ini</span>
      <span>Data terakhir</span>
    </div>
    <section v-for="group in groups" :key="group.key" class="border-t border-line first:border-t-0" :aria-label="`${group.label} (${group.rows.length})`">
      <h4 class="flex items-center gap-2 bg-[#F7FAFA] px-5 py-2 text-[12.5px] font-semibold" :class="group.text">
        <span class="h-2 w-2 rounded-full" :class="group.dot" aria-hidden="true"></span>{{ group.label }} ({{ group.rows.length }})
      </h4>
      <ul>
        <li v-for="row in group.rows" :key="row.uid" class="relative border-t border-line px-5 py-3.5 transition-colors hover:bg-[#F7FAFA]">
          <div v-if="group.key === 'gone'" class="grid gap-x-4 gap-y-1 sm:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)_5.5rem] sm:items-baseline">
            <router-link :to="{ path: '/loggers', query: { logger: row.uid } }" class="min-w-0 rounded-sm text-[14px] font-bold text-ink after:absolute after:inset-0" :class="FOCUS">{{ row.name }}</router-link>
            <span class="min-w-0 text-[13px] text-muted">{{ row.last_data_at ? `Data terakhir ${clockText(row.last_data_at, row.timezone, now)}` : 'Belum pernah mengirim data' }}</span>
            <span class="text-[13px] font-semibold tabular-nums text-ink sm:text-right">{{ goneFor(row, now) }}</span>
          </div>
          <template v-else>
            <div class="grid grid-cols-[minmax(0,1fr)_auto] gap-x-4 gap-y-3 xl:[grid-template-columns:var(--cols)]">
              <div class="order-1 min-w-0 xl:order-none">
                <router-link :to="{ path: '/dashboard', query: { site: row.uid } }" class="block rounded-sm text-[14.5px] font-bold leading-snug text-ink after:absolute after:inset-0" :class="FOCUS">{{ row.name }}</router-link>
                <span class="block text-xs leading-snug text-muted">{{ row.company_name }}</span>
              </div>
              <div class="order-3 col-span-2 grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-5 xl:order-none xl:contents">
                <ReadingCell v-for="field in fields" :key="field" :field="field" :sensor="row.fields[field] ?? null" />
              </div>
              <div class="order-4 col-span-2 min-w-0 xl:order-none xl:col-span-1">
                <span class="text-xs text-muted xl:sr-only">Kelengkapan hari ini </span>
                <span class="text-[14px] font-bold tabular-nums text-ink xl:block xl:leading-[1.45rem]">{{ pctText(row.today?.pct) }}</span>
                <CompletenessBar class="mt-1.5 max-w-[9rem]" :segments="row.segments" :legend="false" />
                <span v-if="lostText(row.today)" class="mt-1 block text-[11.5px] leading-snug text-muted">{{ lostText(row.today) }}</span>
              </div>
              <div class="order-2 text-right xl:order-none xl:text-left">
                <span class="sr-only">Data terakhir </span>
                <span class="block text-[13px] font-semibold tabular-nums xl:leading-[1.45rem]" :class="row.sending ? 'text-ink' : 'text-breach'">{{ lastData(row, now).clock }}</span>
                <span class="block text-xs text-muted">{{ lastData(row, now).ago }}</span>
              </div>
            </div>
            <ul v-if="row.reasons.length" class="mt-2.5 flex flex-wrap gap-x-5 gap-y-1.5">
              <li v-for="reason in row.reasons" :key="reason.text" class="relative z-10 min-w-0">
                <router-link
                  :to="reason.to"
                  class="inline-flex items-baseline gap-2 rounded-sm text-[13px] font-medium underline decoration-1 underline-offset-4 transition-colors"
                  :class="[FOCUS, reason.level === 'act' ? 'text-breach decoration-[#E3B7A5] hover:decoration-breach' : 'text-[#7A5200] decoration-[#E4D2A9] hover:decoration-[#8A5A00]']"
                >{{ reason.text }}</router-link>
              </li>
            </ul>
          </template>
        </li>
      </ul>
      <p v-if="group.key === 'gone'" class="border-t border-line px-5 py-3 text-xs text-muted">
        Lokasi yang memang tidak dipantau lagi bisa dinonaktifkan di halaman
        <router-link to="/sites" class="rounded-sm font-semibold text-primary hover:underline" :class="FOCUS">Lokasi</router-link>, supaya tidak tampil di sini.
      </p>
    </section>
  </section>
</template>
