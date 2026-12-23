<script setup>
import { computed, ref } from 'vue';
import SidePanel from '@/Components/SidePanel.vue';
import {
  alarmKind, alarmMeta, alarmSentence, alarmStatusText, alarmTimeOptions, alarmTitle, kindLabel,
  levelLabel, limitSentence,
} from '@/Utils/alarms.js';
import { localTimeText } from '@/Utils/loggerDiagnosis.js';

// One alarm: what happened, when, who has it, and (operators, admins) the note
// that moves it on. Closing needs a note, here and on the server.
const props = defineProps({
  alarm: { type: Object, required: true },
  rule: { type: Object, default: null },        // the site's current rule for this field
  canOperate: { type: Boolean, default: false },
  draft: { type: String, default: '' },
  saving: { type: Boolean, default: false },
  now: { type: Number, default: () => Date.now() },
});
const emit = defineEmits(['close', 'update:draft', 'followup', 'resolve']);

const shell = ref(null);
defineExpose({ focusHeading: () => shell.value?.focusHeading() });

const title = computed(() => alarmTitle(props.alarm));
const meta = computed(() => alarmMeta(props.alarm));
const open = computed(() => props.alarm.status !== 'resolved');
const working = computed(() => props.alarm.status === 'acknowledged');
const time = (value) => localTimeText(value, alarmTimeOptions(props.alarm, props.now));
// The header already says how long, and the level while the alarm is open.
const facts = computed(() => [
  open.value ? null : ['Tingkat', levelLabel(props.alarm)],
  ['Jenis', kindLabel(props.alarm)],
  ['Mulai', time(props.alarm.triggered_at)],
  open.value ? null : ['Selesai', time(props.alarm.resolved_at)],
  props.alarm.device_uid ? ['Perangkat', props.alarm.device_uid] : null,
].filter(Boolean));
// An alarm that ended on its own also carries `followup_at`; only a person's
// follow-up is one (a name, or an acknowledgement from before names were kept).
const handled = computed(() => [
  props.alarm.followup_by_name || props.alarm.acknowledged_at
    ? ['Ditindaklanjuti', time(props.alarm.followup_at ?? props.alarm.acknowledged_at)] : null,
  props.alarm.followup_by_name ? ['Oleh', props.alarm.followup_by_name] : null,
].filter(Boolean));
const note = computed(() => props.alarm.followup_note?.trim() ?? '');
const text = computed(() => props.draft.trim());
</script>

<template>
  <SidePanel
    ref="shell"
    :title="title"
    :subtitle="alarm.site_name"
    :status="alarmStatusText(alarm, now)"
    :status-class="meta.text"
    :label="`Rincian alarm ${title}, ${alarm.site_name}`"
    :close-label="`Tutup rincian ${title}`"
    back="Alarm"
    :body-attrs="{ id: 'alarm-detail' }"
    @close="emit('close')"
  >
    <div class="space-y-4 text-[13px]">
      <div v-if="alarmSentence(alarm) || limitSentence(alarm, rule)" class="rounded-lg border px-3.5 py-2.5 text-ink" :class="meta.box">
        <p v-if="alarmSentence(alarm)">{{ alarmSentence(alarm) }}</p>
        <p v-if="limitSentence(alarm, rule)">{{ limitSentence(alarm, rule) }}</p>
      </div>

      <dl class="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
        <template v-for="[name, value] in facts" :key="name">
          <dt class="text-muted">{{ name }}</dt>
          <dd class="min-w-0 break-words text-right font-semibold text-ink">{{ value }}</dd>
        </template>
      </dl>
      <router-link
        v-if="alarmKind(alarm) === 'device' && alarm.site_uid"
        :to="{ path: '/loggers', query: { logger: alarm.site_uid } }"
        class="inline-block font-semibold text-primary hover:underline"
      >Lihat diagnosis logger lokasi ini</router-link>

      <section class="border-t border-line pt-4">
        <h3 class="mb-1.5 text-[12.5px] font-semibold text-muted">Tindak lanjut</h3>
        <dl v-if="handled.length" class="mb-2 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <template v-for="[name, value] in handled" :key="name">
            <dt class="text-muted">{{ name }}</dt>
            <dd class="min-w-0 break-words text-right font-semibold text-ink">{{ value }}</dd>
          </template>
        </dl>
        <form v-if="open && canOperate" @submit.prevent>
          <label for="alarm-note" class="mb-1 block font-semibold text-ink">Catatan</label>
          <textarea
            id="alarm-note"
            rows="4"
            class="w-full rounded-lg border border-[#C4D1D3] p-2.5 text-base text-ink focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary sm:text-[13px]"
            aria-describedby="alarm-note-hint"
            :value="draft"
            :disabled="saving"
            @input="emit('update:draft', $event.target.value)"
          ></textarea>
          <p id="alarm-note-hint" class="mt-1 text-xs text-muted">Tulis penyebab dan tindakan. Wajib diisi untuk menyelesaikan alarm.</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <button
              type="button"
              class="min-h-[40px] rounded-lg border border-[#DCE6E6] bg-white px-3 font-semibold text-ink hover:border-[#A9C4C5] hover:bg-[#F7FAFA] disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              :disabled="saving || (working && !text)"
              @click="emit('followup', text)"
            >{{ working ? 'Simpan catatan' : 'Mulai tindak lanjut' }}</button>
            <button
              type="button"
              class="min-h-[40px] rounded-lg bg-primary px-3 font-semibold text-white hover:bg-primary-dark disabled:opacity-50 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              :disabled="saving || !text"
              @click="emit('resolve', text)"
            >Selesaikan alarm</button>
          </div>
        </form>
        <p v-else-if="note" class="whitespace-pre-wrap break-words rounded-lg border border-line bg-[#F3F7F7] px-3.5 py-2.5 text-ink">{{ note }}</p>
        <p v-else class="text-muted">{{ open && !handled.length ? 'Belum ada yang menindaklanjuti.' : 'Tidak ada catatan.' }}</p>
      </section>
    </div>
  </SidePanel>
</template>
