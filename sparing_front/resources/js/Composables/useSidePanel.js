import { computed, nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { onBeforeRouteLeave, useRoute, useRouter } from 'vue-router';
import { useConfirm } from './useConfirm';

/**
 * A list with a panel beside it (Lokasi, Perangkat, Pengguna). The open item and tab
 * live in the URL (?site=&tab=), a form with unsaved changes asks before it closes,
 * Esc closes the panel, and the focus follows what opens and closes.
 *   items      a ref; each item has a uid
 *   param      the name of the item in the URL
 *   tabs       a ref; the first tab is the default and stays out of the URL
 *   endForms   closes the page's own forms
 *   extra      names something open that belongs to no item, such as a form for a new one
 *   rowId      uid → the DOM id of its row
 */
export function useSidePanel({ items, param = 'site', tabs = ref([{ key: '' }]), endForms, extra = () => '', rowId }) {
  const { confirm, state: question } = useConfirm();
  const route = useRoute();
  const router = useRouter();
  const panel = ref(null);
  const dirty = ref(false);     // the open form holds something not saved yet

  const query = (key) => (typeof route.query[key] === 'string' ? route.query[key] : '');
  const selected = computed(() => items.value.find((item) => item.uid === query(param)) ?? null);
  const tab = computed(() => (tabs.value.find((item) => item.key === query('tab')) ?? tabs.value[0]).key);

  function leave() {
    dirty.value = false;
    endForms();
  }
  /** False when someone wants to keep typing. */
  async function mayLeave() {
    if (dirty.value && !await confirm('Perubahan belum disimpan. Tutup tanpa menyimpan?')) return false;
    leave();
    return true;
  }
  const show = (uid, name) => router.replace({
    query: { ...(uid ? { [param]: uid } : {}), ...(uid && name && name !== tabs.value[0].key ? { tab: name } : {}) },
  });
  async function select(uid, name = tab.value) {
    if ((uid !== selected.value?.uid || name !== tab.value || extra()) && await mayLeave()) await show(uid, name);
  }
  async function setTab(name) {
    if (name !== tab.value && await mayLeave()) await show(selected.value.uid, name);
  }
  async function close() {
    const uid = selected.value?.uid;
    if (!await mayLeave()) return;
    await show('');
    nextTick(() => uid && document.getElementById(rowId(uid))?.focus());
  }

  const open = () => extra() || selected.value?.uid;
  const onKey = (event) => {
    // With the confirm dialog open, Esc is not meant for the panel behind it.
    if (event.key === 'Escape' && !question.value.visible && open()) close();
  };
  watch(open, (now, before) => {
    if (now && now !== before) nextTick(() => panel.value?.focusHeading());
  });
  onBeforeRouteLeave(mayLeave);
  onMounted(() => window.addEventListener('keydown', onKey));
  onUnmounted(() => window.removeEventListener('keydown', onKey));

  return { panel, dirty, selected, tab, leave, mayLeave, show, select, setTab, close };
}
