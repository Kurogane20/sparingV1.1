<template>
  <div ref="root" class="relative" @keydown.esc.stop="shut">
    <button
      ref="bell"
      type="button"
      class="relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors hover:bg-[#EEF4F4] focus-visible:outline focus-visible:outline-2 focus-visible:outline-primary"
      :aria-label="activeCount ? `Alarm, ${activeCount} belum ditindaklanjuti` : 'Alarm'"
      :aria-expanded="open ? 'true' : 'false'"
      @click="toggle"
    >
      <i class="fas fa-bell text-sm text-muted" aria-hidden="true"></i>
      <span
        v-if="activeCount > 0"
        class="absolute -right-0.5 -top-0.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-danger px-1 text-[10px] font-bold leading-none text-white"
        aria-hidden="true"
      >{{ activeCount > 99 ? '99+' : activeCount }}</span>
    </button>

    <Transition name="dropdown">
      <div v-if="open" class="absolute right-0 top-full z-50 mt-2 w-80 max-w-[calc(100vw-2rem)] overflow-hidden rounded-xl border border-[#DCE6E6] bg-white text-ink shadow-lg">
        <p class="border-b border-line px-4 py-3 text-sm font-bold">Belum ditindaklanjuti<span v-if="activeCount" class="ml-1.5 font-normal tabular-nums text-muted">{{ activeCount }}</span></p>

        <p v-if="loading && !alerts.length" class="px-4 py-6 text-center text-[13px] text-muted">Memuat alarm…</p>
        <p v-else-if="failed" class="px-4 py-6 text-center text-[13px] text-muted">Alarm belum bisa dimuat.</p>
        <p v-else-if="!alerts.length" class="px-4 py-6 text-center text-[13px] text-muted">Tidak ada alarm yang menunggu tindak lanjut.</p>
        <div v-else class="max-h-96 overflow-y-auto">
          <section v-for="group in groups" :key="group.site" :aria-label="group.site">
            <h4 class="truncate bg-[#F7FAFA] px-4 py-1.5 text-[12.5px] font-semibold text-muted">{{ group.site }}</h4>
            <router-link
              v-for="alert in group.items"
              :key="alert.id"
              :to="{ path: '/alarms', query: { alarm: alert.id } }"
              class="flex items-start gap-2.5 border-t border-line px-4 py-2.5 hover:bg-[#F7FAFA] focus-visible:outline focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-primary"
              @click="open = false"
            >
              <span class="mt-1.5 h-2 w-2 shrink-0 rounded-full" :class="alarmMeta(alert).dot" aria-hidden="true"></span>
              <span class="min-w-0">
                <span class="block text-[13px] font-semibold leading-snug">{{ alarmTitle(alert) }}</span>
                <span class="block text-xs font-semibold" :class="alarmMeta(alert).text">{{ alarmStatusText(alert) }}</span>
              </span>
            </router-link>
          </section>
        </div>

        <router-link to="/alarms" class="block border-t border-line px-4 py-2.5 text-center text-[13px] font-semibold text-primary hover:underline" @click="open = false">Buka halaman Alarm</router-link>
      </div>
    </Transition>
  </div>
</template>

<script setup>
import { computed, onMounted, onUnmounted, ref } from 'vue';
import { useApi } from '@/Composables/useApi';
import { alarmMeta, alarmStatusText, alarmTitle, onAlarmsChanged } from '@/Utils/alarms.js';

// The bell in the top bar: the newest alarms nobody has followed up, by site.
// Each opens on the Alarm page, where the follow-up is recorded with a name.
const { getAlertCount, getAlerts } = useApi();

const open = ref(false);
const loading = ref(false);
const failed = ref(false);
const activeCount = ref(0);
const alerts = ref([]);
const root = ref(null);
const bell = ref(null);

const groups = computed(() => {
  const bySite = new Map();
  for (const alert of alerts.value) {
    const site = alert.site_name || 'Lainnya';
    if (!bySite.has(site)) bySite.set(site, []);
    bySite.get(site).push(alert);
  }
  return Array.from(bySite, ([site, items]) => ({ site, items }));
});

async function fetchCount() {
  try {
    const answer = await getAlertCount('active');
    activeCount.value = answer?.count ?? 0;
  } catch {
    // silent: the badge keeps its last known value
  }
}

async function fetchAlerts() {
  loading.value = true;
  try {
    const answer = await getAlerts({ status: 'active', limit: 20 });
    alerts.value = Array.isArray(answer) ? answer : [];
    failed.value = false;
  } catch {
    alerts.value = [];
    failed.value = true;
  } finally {
    loading.value = false;
  }
}

function toggle() {
  open.value = !open.value;
  if (open.value) {
    fetchAlerts();
    fetchCount(); // the list holds 20 at most; the number is counted by the server
  }
}

function shut() {
  if (!open.value) return;
  open.value = false;
  bell.value?.focus();
}

function onOutsideClick(event) {
  if (root.value && !root.value.contains(event.target)) open.value = false;
}

let pollInterval;
let unsubscribe;
onMounted(() => {
  fetchCount();
  pollInterval = setInterval(fetchCount, 30000);
  unsubscribe = onAlarmsChanged(fetchCount);
  document.addEventListener('click', onOutsideClick);
});
onUnmounted(() => {
  clearInterval(pollInterval);
  unsubscribe?.();
  document.removeEventListener('click', onOutsideClick);
});
</script>

<style scoped>
.dropdown-enter-active { transition: all 0.15s ease-out; }
.dropdown-leave-active { transition: all 0.1s ease-in; }
.dropdown-enter-from   { opacity: 0; transform: translateY(-6px) scale(0.97); }
.dropdown-leave-to     { opacity: 0; transform: translateY(-4px) scale(0.97); }
</style>
