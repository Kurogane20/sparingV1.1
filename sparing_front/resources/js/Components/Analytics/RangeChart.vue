<script>
let made = 0; // clip paths need an id of their own per chart
</script>

<script setup>
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { axisTicks, countText, withUnit } from '@/Utils/analytics.js';
import { limitText } from '@/Utils/history.js';

// The average per hour or day as a line, on a band from the lowest to the highest
// reading; the part of the band outside the limit is coloured. A step without data
// leaves a hole. The pointer, a tap or the arrow keys read out one step.
const props = defineProps({
  cells: { type: Array, required: true },     // periodCells() or dayPattern()
  field: { type: String, required: true },
  rule: { type: Object, default: () => ({}) }, // {danger_min, danger_max}
  label: { type: String, required: true },
  height: { type: Number, default: 260 },
});

const clip = `range-chart-${made += 1}`;
const box = ref(null);
const width = ref(720);
let observer;
onMounted(() => {
  if (typeof ResizeObserver === 'undefined') return;
  observer = new ResizeObserver(([entry]) => { width.value = Math.max(220, Math.round(entry.contentRect.width)); });
  observer.observe(box.value);
});
onBeforeUnmount(() => observer?.disconnect());

const TOP = 10;
const BOTTOM = 24;
const RIGHT = 10;
const plain = new Intl.NumberFormat('id-ID', { maximumFractionDigits: 2 });
const limits = computed(() => [props.rule?.danger_min, props.rule?.danger_max].filter((limit) => typeof limit === 'number'));
const filled = computed(() => props.cells.filter((cell) => cell.count));

/** Round steps around the readings, and around a limit unless it would flatten them. */
const scale = computed(() => {
  if (!filled.value.length) return { min: 0, max: 1, ticks: [0, 1] };
  let min = Math.min(...filled.value.map((cell) => cell.min));
  let max = Math.max(...filled.value.map((cell) => cell.max));
  const reach = Math.max(max - min, Math.abs(max) * 0.1, 0.1) * 3;
  for (const limit of limits.value) {
    if (limit > max && limit - max <= reach) max = limit;
    if (limit < min && min - limit <= reach) min = limit;
  }
  const span = Math.max(max - min, Math.abs(max) * 0.02, 0.01);
  const rough = span / 4;
  const power = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((times) => times * power).find((size) => size >= rough);
  const low = Math.floor(min / step - 0.05) * step;
  const first = min >= 0 ? Math.max(0, low) : low;
  const ticks = [first];
  // Two at least: a sensor stuck on one value still needs a height to stand on.
  while (ticks.length < 2 || ticks.at(-1) < max) ticks.push(Number((first + ticks.length * step).toFixed(6)));
  return { min: first, max: ticks.at(-1), ticks };
});
const left = computed(() => 12 + Math.max(...scale.value.ticks.map((tick) => plain.format(tick).length)) * 6.6);
const slot = computed(() => (width.value - left.value - RIGHT) / Math.max(1, props.cells.length));
const x = (i) => left.value + (i + 0.5) * slot.value;
const y = (value) => TOP + (1 - (value - scale.value.min) / (scale.value.max - scale.value.min)) * (props.height - TOP - BOTTOM);
const at = (i, value) => `${x(i).toFixed(1)},${y(value).toFixed(1)}`;

/** Neighbouring steps with data; a lone one gets its own mark. */
const runs = computed(() => {
  const list = [];
  props.cells.forEach((cell, i) => {
    if (!cell.count) return;
    const last = list.at(-1);
    if (last && last.at(-1).i === i - 1) last.push({ ...cell, i });
    else list.push([{ ...cell, i }]);
  });
  return list;
});
const bands = computed(() => runs.value.map((run) => {
  if (run.length > 1) return `M${run.map((cell) => at(cell.i, cell.max)).join('L')}L${[...run].reverse().map((cell) => at(cell.i, cell.min)).join('L')}Z`;
  const half = Math.min(slot.value * 0.3, 6);
  const [cell] = run;
  return `M${x(cell.i) - half},${y(cell.max)}H${x(cell.i) + half}V${y(cell.min)}H${x(cell.i) - half}Z`;
}).join(''));
const lines = computed(() => runs.value.filter((run) => run.length > 1).map((run) => `M${run.map((cell) => at(cell.i, cell.avg)).join('L')}`).join(''));
const lone = computed(() => runs.value.filter((run) => run.length === 1).map(([cell]) => cell));

const inChart = (limit) => limit >= scale.value.min && limit <= scale.value.max;
const drawnLimits = computed(() => limits.value.filter(inChart));
const outside = computed(() => {
  const zones = [];
  const { danger_min: min, danger_max: max } = props.rule ?? {};
  if (typeof max === 'number' && max < scale.value.max) zones.push({ y: 0, height: Math.max(0, y(max)) });
  if (typeof min === 'number' && min > scale.value.min) zones.push({ y: y(min), height: props.height - y(min) });
  return zones;
});
const anyOutside = computed(() => props.cells.some((cell) => cell.breach));
const limitWords = computed(() => {
  const words = limitText(props.rule);
  if (!words) return '';
  return `${words[0].toUpperCase()}${words.slice(1)}${drawnLimits.value.length ? '' : ', jauh dari nilai yang tercatat'}`;
});

const ticks = computed(() => {
  const all = axisTicks(props.cells);
  const every = Math.max(1, Math.ceil((all.length * 58) / (width.value - left.value)));
  // The last label would run off the edge.
  return all.filter((tick, i) => i % every === 0 && x(tick.at) < width.value - 16);
});

// ── Reading one step ────────────────────────────────────────────────
const active = ref(null);
watch(() => props.cells, () => { active.value = null; });
const readable = (i) => props.cells[i] && !props.cells[i].future;
function point(event) {
  const i = Math.floor((event.clientX - box.value.getBoundingClientRect().left - left.value) / slot.value);
  const near = Math.min(Math.max(i, 0), props.cells.length - 1);
  active.value = readable(near) ? near : null;
}
function move(step) {
  const from = active.value ?? (step > 0 ? -1 : props.cells.length);
  let next = from + step;
  while (props.cells[next] && !readable(next)) next += step;
  if (readable(next)) active.value = next;
}
const shown = computed(() => (active.value === null ? null : props.cells[active.value]));
const tipStyle = computed(() => {
  const px = x(active.value);
  return px < width.value / 2 ? { left: `${px + 12}px` } : { right: `${width.value - px + 12}px` };
});
</script>

<template>
  <div>
    <p class="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted">
      <span class="inline-flex items-center gap-1.5"><span class="h-0.5 w-4 rounded bg-primary" aria-hidden="true"></span>Rata-rata</span>
      <span class="inline-flex items-center gap-1.5"><span class="h-2.5 w-4 rounded-[2px] bg-[#CFE4E6]" aria-hidden="true"></span>Terendah sampai tertinggi</span>
      <span v-if="anyOutside" class="inline-flex items-center gap-1.5"><span class="h-2.5 w-4 rounded-[2px] bg-[#D9835F]" aria-hidden="true"></span>Di luar baku mutu</span>
      <span v-if="limitWords" class="inline-flex items-center gap-1.5"><span class="w-4 border-t-2 border-dashed border-breach" aria-hidden="true"></span>{{ limitWords }}</span>
    </p>
    <div
      ref="box"
      class="relative mt-2 touch-pan-y rounded focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      tabindex="0"
      role="group"
      :aria-label="`${label}. Panah kiri dan kanan membacakan nilainya.`"
      @pointermove="point"
      @pointerdown="point"
      @pointerleave="active = null"
      @keydown.left.prevent="move(-1)"
      @keydown.right.prevent="move(1)"
      @keydown.esc="active = null"
      @blur="active = null"
    >
      <svg :viewBox="`0 0 ${width} ${height}`" class="block w-full" :height="height" aria-hidden="true">
        <defs>
          <clipPath :id="clip"><rect v-for="zone in outside" :key="zone.y" x="0" :y="zone.y" :width="width" :height="zone.height" /></clipPath>
        </defs>
        <g v-for="tick in scale.ticks" :key="tick">
          <line :x1="left" :x2="width - RIGHT" :y1="y(tick)" :y2="y(tick)" stroke="#E8EFEF" />
          <text :x="left - 8" :y="y(tick) + 4" text-anchor="end" font-size="11" fill="#5A7378">{{ plain.format(tick) }}</text>
        </g>
        <text v-for="tick in ticks" :key="tick.at" :x="x(tick.at)" :y="height - 6" text-anchor="middle" font-size="11" fill="#5A7378">{{ tick.text }}</text>
        <path :d="bands" fill="#CFE4E6" />
        <path v-if="outside.length" :d="bands" fill="#D9835F" :clip-path="`url(#${clip})`" />
        <line v-for="limit in drawnLimits" :key="limit" :x1="left" :x2="width - RIGHT" :y1="y(limit)" :y2="y(limit)" stroke="#B4532E" stroke-width="1.5" stroke-dasharray="5 4" />
        <path :d="lines" fill="none" stroke="#0E7C86" stroke-width="2" stroke-linejoin="round" stroke-linecap="round" />
        <circle v-for="cell in lone" :key="cell.i" :cx="x(cell.i)" :cy="y(cell.avg)" r="4" fill="#0E7C86" stroke="#fff" stroke-width="2" />
        <template v-if="shown">
          <line :x1="x(active)" :x2="x(active)" :y1="TOP" :y2="height - BOTTOM" stroke="#8FA8AB" />
          <circle v-if="shown.count" :cx="x(active)" :cy="y(shown.avg)" r="5" fill="#0E7C86" stroke="#fff" stroke-width="2" />
        </template>
      </svg>
      <div
        class="pointer-events-none absolute top-1 w-max max-w-[60%] rounded-lg border border-[#DCE6E6] bg-white px-3 py-2 text-xs text-muted shadow-sm"
        :class="shown ? '' : 'invisible'"
        :style="shown ? tipStyle : { left: 0 }"
        aria-live="polite"
      >
        <template v-if="shown">
          <span class="block">{{ shown.label }}{{ shown.running ? ', belum selesai' : '' }}</span>
          <template v-if="shown.count">
            <b class="block text-[15px] font-bold text-ink tabular-nums">{{ withUnit(shown.avg, field) }}</b>
            <span class="block tabular-nums">Terendah {{ withUnit(shown.min, field) }}</span>
            <span class="block tabular-nums">Tertinggi {{ withUnit(shown.max, field) }}</span>
            <span class="block tabular-nums" :class="shown.breach ? 'font-semibold text-breach' : ''">{{ shown.breach ? `${countText(shown.breach)} dari ${countText(shown.count)} bacaan di luar baku mutu` : `${countText(shown.count)} bacaan` }}</span>
          </template>
          <span v-else class="block font-semibold text-ink">Tidak ada data</span>
        </template>
      </div>
    </div>
  </div>
</template>
