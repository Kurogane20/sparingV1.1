<script setup>
import { nextTick, onMounted, onUnmounted, ref, watch } from 'vue';
import { hasPoint } from '@/Utils/sites.js';

// The sites on an OpenStreetMap map, one pin each; a pin picks its site. Sites
// without a usable coordinate are left out: the page says which.
const props = defineProps({
  sites: { type: Array, default: () => [] },
  label: { type: String, default: 'Peta lokasi' },
});
const emit = defineEmits(['select']);

const element = ref(null);
let leaflet = null;
let map = null;
let pins = null;

const PIN = '<span style="display:block;width:26px;height:26px;border-radius:50% 50% 50% 0;transform:rotate(-45deg);background:#0E7C86;border:3px solid #fff;box-shadow:0 2px 6px rgba(16,39,45,.35)"></span>';

function draw() {
  if (!map) return;
  pins.clearLayers();
  const sites = props.sites.filter(hasPoint);
  for (const site of sites) {
    const icon = leaflet.divIcon({ className: '', html: PIN, iconSize: [26, 26], iconAnchor: [13, 32], tooltipAnchor: [0, -30] });
    const name = document.createElement('span');   // text, not markup: names are typed by people
    name.textContent = site.name;
    leaflet.marker([site.lat, site.lon], { icon, title: site.name, riseOnHover: true })
      .bindTooltip(name, { direction: 'top' })
      .on('click', () => emit('select', site.uid))
      .addTo(pins);
  }
  if (sites.length) map.fitBounds(sites.map((site) => [site.lat, site.lon]), { padding: [36, 36], maxZoom: 12 });
  else map.setView([-2.5, 118], 4);
}

onMounted(async () => {
  const [module] = await Promise.all([import('leaflet'), import('leaflet/dist/leaflet.css')]);
  await nextTick();
  if (!element.value) return;   // left the page meanwhile
  leaflet = module.default ?? module;
  // The wheel scrolls the page, not the map; the + and − buttons zoom.
  map = leaflet.map(element.value, { scrollWheelZoom: false });
  leaflet.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; <a href="https://openstreetmap.org/copyright">OpenStreetMap</a>', maxZoom: 19,
  }).addTo(map);
  pins = leaflet.layerGroup().addTo(map);
  draw();
});
onUnmounted(() => {
  map?.remove();
  map = null;
});
// Only when a pin changes: a redraw puts back the view someone zoomed.
watch(() => JSON.stringify(props.sites.map(({ uid, name, lat, lon }) => [uid, name, lat, lon])), draw);
</script>

<template>
  <!-- `isolate`: Leaflet's own layers must stay below the menus and panels. -->
  <div ref="element" class="isolate h-full w-full bg-[#EEF4F4]" role="region" :aria-label="label"></div>
</template>
