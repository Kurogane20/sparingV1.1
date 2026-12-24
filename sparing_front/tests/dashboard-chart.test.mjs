import assert from 'node:assert/strict';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';
import { readFile } from 'node:fs/promises';
import { createRenderer, createSSRApp, h, nextTick, ssrContextKey } from 'vue';
import * as VueRuntime from 'vue';
import { renderToString } from '@vue/server-renderer';
import { createMemoryHistory, createRouter } from 'vue-router';
import { parse, compileScript } from '@vue/compiler-sfc';
import * as dashboardTimeseries from '../resources/js/Utils/dashboardTimeseries.js';
import * as trendChart from '../resources/js/Utils/trendChart.js';
import { localDateISO } from '../resources/js/Utils/dashboardStatus.js';

process.env.BROWSERSLIST_IGNORE_OLD_DATA = 'true';
process.env.VITE_DEBUG = 'false';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

const virtualModules = {
  'vue3-apexcharts': '\0dashboard-test:apexchart',
  '@/Layouts/AppLayout.vue': '\0dashboard-test:layout',
  '@/Components/PageHeader.vue': '\0dashboard-test:page-header',
  '@/Components/SiteMap.vue': '\0dashboard-test:component',
  '@/Components/StatusBadge.vue': '\0dashboard-test:component',
  '@/Components/DataTable.vue': '\0dashboard-test:component',
  '@/Components/Sparkline.vue': '\0dashboard-test:component',
  '@/Composables/useApi': '\0dashboard-test:api',
  '@/Composables/useAuth': '\0dashboard-test:auth',
};

const dashboardStubs = {
  name: 'dashboard-test-stubs',
  enforce: 'pre',
  resolveId(source) {
    if (virtualModules[source]) return virtualModules[source];

    const normalized = source.replaceAll('\\', '/');
    for (const [request, virtualId] of Object.entries(virtualModules)) {
      if (!request.startsWith('@/')) continue;
      const resolvedSuffix = `/resources/js/${request.slice(2)}`;
      if (normalized.endsWith(resolvedSuffix) || normalized.endsWith(`${resolvedSuffix}.js`)) {
        return virtualId;
      }
    }

    return null;
  },
  load(id) {
    if (id === '\0dashboard-test:apexchart') {
      return `
        import { defineComponent, getCurrentInstance, h } from 'vue';

        export default defineComponent({
          name: 'ApexChartProbe',
          props: {
            type: String,
            height: [String, Number],
            options: Object,
            series: Array,
          },
          setup(props) {
            const instance = getCurrentInstance();
            return () => {
              const axes = Array.isArray(props.options?.yaxis)
                ? props.options.yaxis
                : (props.options?.yaxis ? [props.options.yaxis] : []);
              const tooltipArgs = [[0, 0], [0, 1], [1, 0]];
              const tooltips = typeof props.options?.tooltip?.custom === 'function'
                ? tooltipArgs.map(([seriesIndex, dataPointIndex]) => props.options.tooltip.custom({
                  series: (props.series ?? []).map((series) => series.data?.map((point) => point.y) ?? []),
                  seriesIndex,
                  dataPointIndex,
                  w: { config: { series: props.series ?? [] } },
                }))
                : [];
              const labelFormatter = props.options?.xaxis?.labels?.formatter;
              const xLabelSamples = typeof labelFormatter === 'function'
                ? [labelFormatter(undefined, Date.parse('2026-08-25T00:00:00Z'))]
                : [];
              const chartProbe = ['dashboard-ph', 'dashboard-tss', 'dashboard-debit'].includes(props.options?.chart?.id)
                ? encodeURIComponent(JSON.stringify({
                  key: instance.vnode.key == null ? '__missing__' : String(instance.vnode.key),
                  options: props.options,
                  series: props.series ?? [],
                  axes,
                  tooltip: tooltips[0] ?? '',
                  tooltips,
                  xLabelSamples,
                }))
                : undefined;
              return h('div', {
                'data-chart-key': instance.vnode.key == null ? '__missing__' : String(instance.vnode.key),
                'data-chart-type': props.type,
                'data-series-count': props.series?.length ?? 0,
                'data-axis-count': axes.length,
                'data-axis-title': axes[0]?.title?.text ?? '',
                'data-ph-probe': props.options?.chart?.id === 'dashboard-ph' ? chartProbe : undefined,
                'data-tss-probe': props.options?.chart?.id === 'dashboard-tss' ? chartProbe : undefined,
                'data-debit-probe': props.options?.chart?.id === 'dashboard-debit' ? chartProbe : undefined,
              });
            };
          },
        });
      `;
    }

    if (id === '\0dashboard-test:layout') {
      return `
        import { h } from 'vue';
        export default {
          name: 'AppLayoutStub',
          setup(_props, { slots }) {
            return () => h('main', slots.default?.());
          },
        };
      `;
    }

    if (id === '\0dashboard-test:page-header') {
      return `
        import { h } from 'vue';
        export default {
          name: 'PageHeaderStub',
          setup(_props, { slots }) {
            return () => h('header', [slots.default?.(), slots.actions?.()]);
          },
        };
      `;
    }

    if (id === '\0dashboard-test:component') {
      return `
        import { h } from 'vue';
        export default { name: 'ComponentStub', render: () => h('div') };
      `;
    }

    if (id === '\0dashboard-test:api') {
      return `
        export function useApi() {
          const emptyList = async () => [];
          return {
            getLatestData: async (uid) => (globalThis.__dashboardTestLatest ? globalThis.__dashboardTestLatest(uid) : null),
            getData: emptyList,
            getDashboardTimeseries: async () => ({
              meta: { timezone: 'Asia/Jakarta', is_partial: false, partial_reasons: [] },
              series: {
                ph: { label: 'pH', unit: '', points: [] },
                tss: { label: 'TSS', unit: 'mg/L', points: [] },
                debit: { label: 'Debit', unit: 'm³/menit', points: [] },
              },
              statistics: {},
              thresholds: {},
              events: [],
              event_total: 0,
            }),
            getSites: async () => globalThis.__dashboardTestSites ?? [],
            getSensorCondition: async (uid) => (globalThis.__dashboardTestCondition ? globalThis.__dashboardTestCondition(uid) : { note: null, sensors: [] }),
            getCompliance: async () => null,
            getCompleteness: async () => null,
            getAlertCount: async () => ({ count: 0 }),
            getAlerts: emptyList,
            getAlertRules: emptyList,
            getLoggerStatus: emptyList,
            getComplianceDaily: async () => ({ month: '2026-08', days: [] }),
            followupAlert: async () => ({}),
          };
        }
      `;
    }

    if (id === '\0dashboard-test:auth') {
      return `
        import { ref } from 'vue';
        export function useAuth() {
          return {
            filterSitesByUser: (sites) => sites,
            isOperator: ref(globalThis.__dashboardTestRole !== 'viewer'),
          };
        }
      `;
    }

    return null;
  },
};

let vite;
let Dashboard;
let WaterQualityTrendChart;
let WaterQualityTrendChartClient;
let DebitTrendChart;
let DebitTrendChartClient;
let ParameterTrendChart;

test.before(async () => {
  const [{ default: vue }, { createServer }] = await Promise.all([
    import('@vitejs/plugin-vue'),
    import('vite'),
  ]);

  vite = await createServer({
    appType: 'custom',
    configFile: false,
    logLevel: 'silent',
    plugins: [dashboardStubs, vue()],
    resolve: {
      alias: {
        '@': resolve(projectRoot, 'resources/js'),
      },
    },
    root: projectRoot,
    ssr: {
      noExternal: ['vue3-apexcharts'],
    },
    server: {
      middlewareMode: true,
    },
  });

  ([{ default: Dashboard }, { default: WaterQualityTrendChart }, { default: DebitTrendChart }, { default: ParameterTrendChart }] = await Promise.all([
    vite.ssrLoadModule('/resources/js/Pages/Dashboard/Index.vue'),
    vite.ssrLoadModule('/resources/js/Components/Dashboard/WaterQualityTrendChart.vue'),
    vite.ssrLoadModule('/resources/js/Components/Dashboard/DebitTrendChart.vue'),
    vite.ssrLoadModule('/resources/js/Components/Dashboard/ParameterTrendChart.vue'),
  ]));
  [WaterQualityTrendChartClient, DebitTrendChartClient] = await Promise.all([
    compileWaterClient(),
    compileDebitClient(),
  ]);
});

test.after(async () => {
  await vite?.close();
});

const TWO_SITES = [
  { uid: 'site-1', name: 'IPAL Utama', company_name: 'PT Tirta', timezone: 'Asia/Jakarta' },
  { uid: 'site-2', name: 'IPAL Cadangan', company_name: 'PT Tirta', timezone: 'Asia/Jakarta' },
];

async function renderDashboard({
  snapshot = null, state = 'ready', errorMessage = '', focusEvent = null,
  sites = null, sitesStatus = null, loggerStates = null, latestData = null,
  kpis = null, inspect = null, field = null, role = 'operator', query = {},
} = {}) {
  const router = createRouter({ history: createMemoryHistory(), routes: [{ path: '/dashboard', component: { render: () => null } }] });
  await router.push({ path: '/dashboard', query });
  const component = {
    ...Dashboard,
    setup(props, context) {
      globalThis.__dashboardTestRole = role;
      const dashboardState = Dashboard.setup(props, context);
      const siteList = sites ?? [TWO_SITES[0]];

      dashboardState.sites.value = siteList;
      dashboardState.currentSite.value = siteList[0];
      dashboardState.selectedSiteUid.value = siteList[0].uid;
      dashboardState.latestData.value = latestData ?? {
        ts: '2026-08-25T00:05:00Z', ph: 7.2, tss: 19.5, debit: 0,
      };
      if (sitesStatus) dashboardState.sitesStatus.value = sitesStatus;
      if (loggerStates) {
        dashboardState.loggerRows.value = Object.entries(loggerStates).map(([site_uid, state]) => ({ site_uid, state }));
      }
      if (field) dashboardState.selectedField.value = field;
      // onMounted does not run in SSR; render the band as if the first load finished.
      dashboardState.statsLoaded.value = true;

      // These bindings are introduced by the Dashboard integration. Guarding
      // them keeps RED a behavior assertion against the old page instead of a
      // setup exception caused by the intentionally missing feature.
      if (dashboardState.timeseriesSnapshot) dashboardState.timeseriesSnapshot.value = snapshot;
      if (dashboardState.timeseriesState) dashboardState.timeseriesState.value = state;
      if (dashboardState.timeseriesErrorMessage) dashboardState.timeseriesErrorMessage.value = errorMessage;
      if (focusEvent && dashboardState.focusMonitoringEvent) dashboardState.focusMonitoringEvent(focusEvent);
      for (const [name, value] of Object.entries(kpis ?? {})) dashboardState[name].value = value;
      inspect?.(dashboardState, router);

      return dashboardState;
    },
  };

  const app = createSSRApp(component).use(router);
  app.component('router-link', {
    name: 'RouterLinkStub',
    setup(_props, { slots }) {
      return () => h('a', slots.default?.());
    },
  });

  return renderToString(app);
}

function chartProbes(html) {
  return Array.from(html.matchAll(/<div\b([^>]*\bdata-chart-key="[^"]*"[^>]*)>/g), ([, rawAttributes]) => {
    const attributes = Object.fromEntries(
      Array.from(rawAttributes.matchAll(/([\w-]+)="([^"]*)"/g), ([, name, value]) => [name, value]),
    );
    return {
      key: attributes['data-chart-key'],
      type: attributes['data-chart-type'],
      seriesCount: Number(attributes['data-series-count']),
      axisCount: Number(attributes['data-axis-count']),
      axisTitle: attributes['data-axis-title'],
    };
  });
}

function waterTrend(probes) {
  return probes.find((probe) => probe.axisTitle === 'pH');
}

function debitTrend(probes) {
  return probes.find((probe) => probe.axisTitle === 'm³/menit');
}

function eventText(node) {
  return node.children?.map((child) => child.props?.text ?? eventText(child)).join('') ?? '';
}

function makeNode(type, props = {}, children = []) {
  return { type, props: { ...props }, children: Array.isArray(children) ? children : [children], parent: null };
}

const testRenderer = createRenderer({
  patchProp(node, key, _previous, value) { node.props[key] = value; },
  insert(child, parent, anchor) {
    child.parent = parent;
    const index = anchor ? parent.children.indexOf(anchor) : -1;
    if (index >= 0) parent.children.splice(index, 0, child);
    else parent.children.push(child);
  },
  remove(child) { child.parent?.children.splice(child.parent.children.indexOf(child), 1); },
  createElement(type) { return makeNode(type); },
  createText(text) { return makeNode('#text', { text }); },
  createComment(text) { return makeNode('#comment', { text }); },
  setText(node, text) { node.props.text = text; },
  setElementText(node, text) { node.children = [makeNode('#text', { text })]; },
  parentNode(node) { return node.parent; },
  nextSibling(node) { const siblings = node.parent?.children ?? []; return siblings[siblings.indexOf(node) + 1] ?? null; },
  querySelector() { return null; },
  setScopeId() {},
  cloneNode(node) { return makeNode(node.type, node.props, node.children); },
  insertStaticContent(content, parent) { const node = makeNode('#static', { content }); node.parent = parent; parent.children.push(node); return [node, node]; },
});

function allNodes(node, predicate, found = []) {
  if (predicate(node)) found.push(node);
  node.children?.forEach((child) => allNodes(child, predicate, found));
  return found;
}

async function renderWater(snapshot, props = {}) {
  return renderToString(createSSRApp({
    render: () => h(WaterQualityTrendChart, {
      snapshot,
      state: 'ready',
      stale: false,
      focusedEventId: null,
      reducedMotion: false,
      ...props,
    }),
  }));
}

async function renderDebit(snapshot, props = {}) {
  return renderToString(createSSRApp({
    render: () => h(DebitTrendChart, {
      snapshot,
      state: 'ready',
      stale: false,
      focusedEventId: null,
      reducedMotion: false,
      ...props,
    }),
  }));
}

async function mountWater(props = {}) {
  const root = makeNode('root');
  const emitted = [];
  const app = testRenderer.createApp({
    render: () => h(WaterQualityTrendChartClient, {
      snapshot: sampleSnapshot(), state: 'stale', stale: true, focusedEventId: null, reducedMotion: false,
      ...props,
      onRetry: () => emitted.push('retry'),
    }),
  });
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(root);
  await nextTick();
  return { root, emitted, unmount: () => app.unmount() };
}

function importBindings(spec) {
  return spec.split(',').map((entry) => {
    const [name, alias] = entry.trim().split(/\s+as\s+/);
    return alias ? `${name}: ${alias}` : name;
  }).join(', ');
}

async function compileWaterClient() {
  const source = await readFile(resolve(projectRoot, 'resources/js/Components/Dashboard/WaterQualityTrendChart.vue'), 'utf8');
  const { descriptor } = parse(source, { filename: 'WaterQualityTrendChart.vue' });
  let code = compileScript(descriptor, { id: 'water-quality-chart-test', inlineTemplate: true }).content;
  code = code.replace(/import \{([^}]+)\} from ['"]vue['"];?/g, (_match, bindings) => `const { ${importBindings(bindings)} } = VueRuntime;`);
  code = code.replace(/import ApexChart from ['"]vue3-apexcharts['"];?/, 'const ApexChart = ApexChartStub;');
  code = code.replace(/import ChartState from ['"]\.\/ChartState\.vue['"];?/, 'const ChartState = ChartStateStub;');
  code = code.replace(/import ChartSummary from ['"]\.\/ChartSummary\.vue['"];?/, 'const ChartSummary = ChartSummaryStub;');
  code = code.replace(/import TrendFacts from ['"]\.\/TrendFacts\.vue['"];?/, 'const TrendFacts = ChartSummaryStub;');
  code = code.replace(/import \{([^}]*)\} from ['"]@\/Utils\/dashboardTimeseries\.js['"];?/, (_match, bindings) => `const { ${importBindings(bindings)} } = dashboardTimeseries;`);
  code = code.replace(/import \{([^}]*)\} from ['"]@\/Utils\/trendChart\.js['"];?/, (_match, bindings) => `const { ${importBindings(bindings)} } = trendChart;`);
  code = code.replace('export default', 'return');
  const ChartStateStub = {
    props: ['state'],
    emits: ['retry'],
    setup(props, { emit, slots }) {
      return () => h('section', [
        props.state === 'stale' ? h('button', { type: 'button', onClick: () => emit('retry') }, 'Coba Lagi') : null,
        slots.default?.(),
      ]);
    },
  };
  const ChartSummaryStub = { setup() { return () => h('div'); } };
  const ApexChartStub = { setup() { return () => h('div'); } };
  return new Function('VueRuntime', 'dashboardTimeseries', 'trendChart', 'ApexChartStub', 'ChartStateStub', 'ChartSummaryStub', code)(
    VueRuntime, dashboardTimeseries, trendChart, ApexChartStub, ChartStateStub, ChartSummaryStub,
  );
}

async function compileDebitClient() {
  const source = await readFile(resolve(projectRoot, 'resources/js/Components/Dashboard/DebitTrendChart.vue'), 'utf8');
  const { descriptor } = parse(source, { filename: 'DebitTrendChart.vue' });
  let code = compileScript(descriptor, { id: 'debit-chart-test', inlineTemplate: true }).content;
  code = code.replace(/import \{([^}]+)\} from ['"]vue['"];?/g, (_match, bindings) => `const { ${importBindings(bindings)} } = VueRuntime;`);
  code = code.replace(/import ApexChart from ['"]vue3-apexcharts['"];?/, 'const ApexChart = ApexChartStub;');
  code = code.replace(/import ChartState from ['"]\.\/ChartState\.vue['"];?/, 'const ChartState = ChartStateStub;');
  code = code.replace(/import ChartSummary from ['"]\.\/ChartSummary\.vue['"];?/, 'const ChartSummary = ChartSummaryStub;');
  code = code.replace(/import TrendFacts from ['"]\.\/TrendFacts\.vue['"];?/, 'const TrendFacts = ChartSummaryStub;');
  code = code.replace(/import \{([^}]*)\} from ['"]@\/Utils\/dashboardTimeseries\.js['"];?/, (_match, bindings) => `const { ${importBindings(bindings)} } = dashboardTimeseries;`);
  code = code.replace(/import \{([^}]*)\} from ['"]@\/Utils\/trendChart\.js['"];?/, (_match, bindings) => `const { ${importBindings(bindings)} } = trendChart;`);
  code = code.replace('export default', 'return');
  const ChartStateStub = {
    props: ['state'], emits: ['retry'],
    setup(props, { emit, slots }) {
      return () => h('section', [
        props.state === 'stale' ? h('button', { type: 'button', onClick: () => emit('retry') }, 'Coba Lagi') : null,
        slots.default?.(),
      ]);
    },
  };
  const ChartSummaryStub = { setup() { return () => h('div'); } };
  const ApexChartStub = {
    props: ['options', 'series'],
    setup(props) { return () => h('apex-chart', { options: props.options, series: props.series }); },
  };
  return new Function('VueRuntime', 'dashboardTimeseries', 'trendChart', 'ApexChartStub', 'ChartStateStub', 'ChartSummaryStub', code)(
    VueRuntime, dashboardTimeseries, trendChart, ApexChartStub, ChartStateStub, ChartSummaryStub,
  );
}

async function mountDebit(props = {}) {
  const root = makeNode('root');
  const emitted = [];
  const app = testRenderer.createApp({
    render: () => h(DebitTrendChartClient, {
      snapshot: sampleDebitSnapshot(), state: 'ready', stale: false, focusedEventId: null, reducedMotion: false,
      ...props,
      onRetry: () => emitted.push('retry'),
    }),
  });
  app.provide(ssrContextKey, { modules: new Set() });
  app.mount(root);
  await nextTick();
  return { root, emitted, unmount: () => app.unmount() };
}

function chartProbe(html, name) {
  const match = html.match(new RegExp(`data-${name}-probe="([^"]+)"`));
  assert.ok(match, `Expected the compiled ${name} ApexChart probe`);
  return JSON.parse(decodeURIComponent(match[1]));
}

const tooltipText = (html) => html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim();

// pH and TSS are separate single-axis charts.
function waterProbes(html) {
  return { ph: chartProbe(html, 'ph'), tss: chartProbe(html, 'tss') };
}

function debitProbe(html) {
  const match = html.match(/data-debit-probe="([^"]+)"/);
  assert.ok(match, 'Expected the compiled debit ApexChart probe');
  return JSON.parse(decodeURIComponent(match[1]));
}

function sampleSnapshot(overrides = {}) {
  const base = {
    meta: {
      timezone: 'Asia/Jakarta', date_from: '2026-08-24T23:00:00Z', date_to: '2026-08-25T00:10:00Z',
      generated_at: '2026-08-25T00:11:00Z', resolution_seconds: 300, is_partial: false,
    },
    series: {
      ph: { label: 'pH', unit: '', points: [
        { ts: '2026-08-24T23:55:00Z', value: 7.1, min: 7, max: 7.2, count: 3 },
        { ts: '2026-08-25T00:00:00Z', value: null },
        { ts: '2026-08-25T00:05:00Z', value: 7.2 },
      ] },
      tss: { label: 'TSS', unit: 'mg/L', precision: 1, points: [
        { ts: '2026-08-24T23:55:00Z', value: 15.5, min: 14, max: 16, count: 3 },
        { ts: '2026-08-25T00:00:00Z', value: null },
        { ts: '2026-08-25T00:05:00Z', value: 19.5 },
      ] },
    },
    statistics: {
      ph: { current: 7.2, current_ts: '2026-08-25T00:05:00Z', avg: 7.15, min: 7.1, max: 7.2, status: 'normal', status_label: 'Normal', availability_pct: 67 },
      tss: { current: 19.5, current_ts: '2026-08-25T00:05:00Z', avg: 17.5, min: 15.5, max: 19.5, status: 'warning', status_label: 'Peringatan', availability_pct: 67 },
    },
    thresholds: {
      ph: { lower: { value: 6, source: 'Baku mutu' }, upper: { value: 9, source: 'Baku mutu' } },
      tss: { reference: { value: 30, source: 'Baku mutu' } },
    },
    events: [
      { id: 'evt-ph', ts: '2026-08-24T23:55:00Z', field: 'ph', type: 'threshold_warning', label: 'pH perlu diperiksa', context: { current: 7.1, baseline: 7, delta: 0.1, percent: 1.4, interval_seconds: 300, tss: { current: 15.5 }, debit: { value: 0 } } },
      { id: 'evt-tss', ts: '2026-08-25T00:05:00Z', field: 'tss', type: 'rapid_change', label: 'TSS naik', context: { current: 19.5, baseline: 10, delta: 9.5, percent: 95, interval_seconds: 300, tss: { current: 19.5 }, debit: { value: 0 } } },
      { id: 'evt-debit', ts: '2026-08-25T00:05:00Z', field: 'debit', type: 'flow_drop', label: 'Debit turun', context: { debit: { value: 0 } } },
      { id: 'evt-gap', ts: '2026-08-25T00:00:00Z', type: 'data_gap', label: 'Data terputus' },
      { id: 'evt-operation', ts: '2026-08-25T00:00:00Z', type: 'op_status', label: 'Pompa diperiksa', context: { debit: { value: 0 } } },
    ],
  };
  return { ...base, ...overrides, meta: { ...base.meta, ...overrides.meta }, series: { ...base.series, ...overrides.series }, statistics: { ...base.statistics, ...overrides.statistics } };
}

function sampleDebitSnapshot(overrides = {}) {
  const base = sampleSnapshot({
    series: {
      debit: { label: 'Debit', unit: 'm³/menit', precision: 2, points: [
        { ts: '2026-08-24T23:55:00Z', value: 2.5, min: 2.2, max: 2.8, count: 3 },
        { ts: '2026-08-25T00:00:00Z', value: 0 },
        { ts: '2026-08-25T00:05:00Z', value: 120 },
      ] },
    },
    statistics: {
      debit: {
        current: 0, current_ts: '2026-08-25T00:00:00Z', avg: 2.1, min: 0, max: 120,
        status: 'no_flow', status_label: 'No Flow', status_reason: 'Pompa berhenti', status_severity: 'warning',
        flow_state: 'no_flow', current_quality: 'Baik', availability_pct: 100,
      },
    },
    thresholds: { debit: { warning_max: 80, danger_max: 100 } },
    events: [
      { id: 'evt-flow', ts: '2026-08-25T00:00:00Z', field: 'debit', type: 'no_flow', label: 'Tidak ada aliran', context: { debit: { value: 0 } } },
      { id: 'evt-low-tss', ts: '2026-08-25T00:05:00Z', field: 'debit', type: 'low_flow_tss_check', label: 'Periksa TSS', context: { debit: { value: 120 }, tss: { current: 9 } } },
      { id: 'evt-gap', ts: '2026-08-25T00:02:00Z', type: 'data_gap', label: 'Data terputus' },
    ],
  });
  return {
    ...base,
    ...overrides,
    meta: { ...base.meta, ...overrides.meta },
    series: { ...base.series, ...overrides.series },
    statistics: { ...base.statistics, ...overrides.statistics },
    thresholds: { ...base.thresholds, ...overrides.thresholds },
    events: overrides.events ?? base.events,
  };
}

test('Dashboard renders one sheet: status band, parameter strip, one chart and the event list', async () => {
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot({ event_total: 6 }),
    state: 'ready',
    sites: TWO_SITES,
  });

  assert.match(html, /aria-label="Pilih lokasi pemantauan"/);
  assert.match(html, /aria-label="Filter periode pemantauan"/);
  assert.match(html, /aria-label="Status kepatuhan"/);
  assert.match(html, /role="group" aria-label="Parameter saat ini"/);
  for (const label of ['pH', 'TSS', 'Debit']) {
    assert.match(html, new RegExp(`<button[^>]*aria-pressed="(?:true|false)"[^>]*>(?:(?!</button>)[\\s\\S])*${label}`));
  }
  // TSS is picked by default: exactly one chart, drawn compact.
  assert.match(html, /data-tss-probe=/);
  assert.doesNotMatch(html, /data-ph-probe=|data-debit-probe=/);
  assert.doesNotMatch(html, /Tren Kualitas Air Limbah|Debit Air Limbah/);
  assert.match(html, /Catatan kejadian/);
  assert.match(html, /Menampilkan 3 dari 6 event/);
  assert.match(html, /Tidak ada aliran/);
});

test('Dashboard focuses on one site: status chips, extra readings in the strip, no fleet table or map', async () => {
  const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    sites: TWO_SITES,
    sitesStatus: [
      { site: TWO_SITES[0], latest: { ts: recent, ph: 7.2, tss: 19.5 } },
      { site: TWO_SITES[1], latest: { ts: recent, ph: 7.0 } },
    ],
    loggerStates: { 'site-1': 'alive', 'site-2': 'down' },
  });
  assert.match(html, /role="group" aria-label="Pilih lokasi pemantauan"/);
  assert.match(html, /<button[^>]*aria-pressed="true"[^>]*>(?:(?!<\/button>)[\s\S])*IPAL Utama/);
  assert.match(html, /IPAL Cadangan(?:(?!<\/button>)[\s\S])*mati/);
  assert.match(html, /Kelengkapan hari ini/);
  assert.match(html, /Perangkat &amp; data/);
  assert.match(html, />\s*hidup · /);
  assert.doesNotMatch(html, /<select[^>]*Pilih lokasi pemantauan/);
  assert.doesNotMatch(html, /Status Stasiun|Peta Lokasi|\d+ logger mati|Parameter lain/);

  const withCod = await renderDashboard({ snapshot: sampleDebitSnapshot(), latestData: { ts: recent, ph: 7.2, cod: 101.4 } });
  // COD joins the strip as a reading, not as a chart choice.
  assert.match(withCod, /COD/);
  assert.doesNotMatch(withCod, /<button[^>]*>(?:(?!<\/button>)[\s\S])*COD/);
});

test('Dashboard exposes partial monitoring details and initial error retry without hiding other panels', async () => {
  const partialHtml = await renderDashboard({
    snapshot: sampleDebitSnapshot({
      meta: { is_partial: true, partial_reasons: ['missing_intervals'] },
    }),
    state: 'partial',
  });
  assert.match(partialHtml, /Data periode ini tidak lengkap\./);
  assert.match(partialHtml, /Ada bacaan yang hilang, garisnya terputus di bagian itu\./);
  assert.match(partialHtml, /Kondisi sensor/);

  const errorHtml = await renderDashboard({
    snapshot: null,
    state: 'error',
    errorMessage: 'Koneksi pemantauan terputus.',
  });
  assert.match(errorHtml, /Data gagal dimuat/);
  assert.match(errorHtml, /Koneksi pemantauan terputus\./);
  assert.match(errorHtml, /Coba Lagi/);
  assert.match(errorHtml, /Kondisi sensor/);
});

test('Dashboard preserves numeric event IDs when synchronizing event focus', async () => {
  const numericEvent = {
    id: 42,
    ts: '2026-08-25T00:00:00Z',
    field: 'debit',
    type: 'no_flow',
    label: 'Aliran numerik',
    context: { debit: { value: 0 } },
  };
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot({ events: [numericEvent], event_total: 1 }),
    focusEvent: numericEvent,
    field: 'debit',
  });
  const focused = debitProbe(html).options.annotations.points.find((annotation) => annotation.marker?.size === 9);
  assert.equal(focused?.x, Date.parse(numericEvent.ts));
});

test('chart event points carry no text labels and are coloured by severity', async () => {
  const events = [
    { id: 'ph-crit', ts: '2026-08-24T23:55:00Z', field: 'ph', type: 'sensor_error', severity: 'critical', label: 'Kesalahan Sensor', context: { current: 7.1 } },
    { id: 'tss-warn', ts: '2026-08-25T00:05:00Z', field: 'tss', type: 'rapid_change', severity: 'warning', label: 'Kesalahan Sensor', context: { current: 19.5 } },
  ];
  const html = await renderWater(sampleSnapshot({ events }));
  const { ph, tss } = waterProbes(html);
  const phPoints = ph.options.annotations.points.filter((point) => point.id === 'ph-crit');
  const tssPoints = tss.options.annotations.points.filter((point) => point.id === 'tss-warn');
  assert.equal(phPoints.length, 1);
  assert.equal(tssPoints.length, 1);
  assert.ok([...phPoints, ...tssPoints].every((point) => !point.label?.text));
  assert.equal(phPoints[0].marker.fillColor, '#B03030');
  assert.equal(tssPoints[0].marker.fillColor, '#9A6B00');
  // The markers are explained in a legend instead of unlabeled dots.
  const legend = html.match(/aria-label="Keterangan penanda peristiwa"[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.match(legend, /Peristiwa kritis/);
  assert.match(legend, /Peristiwa peringatan/);

  const debitEvents = [{ id: 'debit-crit', ts: '2026-08-25T00:00:00Z', field: 'debit', type: 'flow_drop', severity: 'critical', label: 'Kesalahan Sensor', context: { debit: { value: 0 } } }];
  const debit = debitProbe(await renderDebit(sampleDebitSnapshot({ events: debitEvents })));
  const debitPoints = debit.options.annotations.points.filter((point) => point.id === 'debit-crit' || String(point.id).startsWith('outlier-'));
  assert.ok(debitPoints.some((point) => point.id === 'debit-crit'));
  assert.ok(debitPoints.every((point) => !point.label?.text));
  assert.equal(debitPoints.find((point) => point.id === 'debit-crit').marker.fillColor, '#B03030');
});

test('pH/TSS threshold lines carry no inline labels; a legend below the charts explains them', async () => {
  const thresholds = {
    ph: { warning_min: 6.5, warning_max: 8.5, danger_min: 6, danger_max: 9, source: 'site_alert_rule', regulation: 'Permen LHK 5/2014' },
    tss: { warning_max: 150, danger_max: 200, source: 'site_alert_rule', regulation: 'Permen LHK 5/2014' },
  };
  const html = await renderWater(sampleSnapshot({ thresholds }));
  const { ph, tss } = waterProbes(html);
  assert.equal(ph.options.annotations.yaxis.length, 4);
  assert.equal(tss.options.annotations.yaxis.length, 2);
  assert.ok([...ph.options.annotations.yaxis, ...tss.options.annotations.yaxis].every((annotation) => !annotation.label?.text));
  const legend = html.match(/aria-label="Keterangan garis batas"[\s\S]*?<\/div>/)?.[0] ?? '';
  assert.match(legend, /Peringatan/);
  assert.match(legend, /Bahaya/);
  assert.match(legend, /Permen LHK 5\/2014/);
  assert.equal(legend.match(/Peringatan/g).length, 1, 'one legend entry per threshold kind');
});

test('global event lines on every chart carry no vertical text labels', async () => {
  const { ph, tss } = waterProbes(await renderWater(sampleSnapshot()));
  for (const probe of [ph, tss]) {
    assert.ok(probe.options.annotations.xaxis.length > 0);
    assert.ok(probe.options.annotations.xaxis.every((annotation) => !annotation.label?.text));
  }
  const debit = debitProbe(await renderDebit(sampleDebitSnapshot()));
  assert.ok(debit.options.annotations.xaxis.length > 0);
  assert.ok(debit.options.annotations.xaxis.every((annotation) => !annotation.label?.text));
});

test('WaterQualityTrendChart places the extra slot between the summaries and the chart', async () => {
  const html = await renderToString(createSSRApp({
    render: () => h(WaterQualityTrendChart, {
      snapshot: sampleSnapshot(), state: 'ready', stale: false, focusedEventId: null, reducedMotion: false,
    }, { extra: () => h('div', { 'data-test': 'extra' }, 'COD 113') }),
  }));
  const extra = html.indexOf('data-test="extra"');
  assert.ok(extra > html.indexOf('aria-label="Ringkasan TSS"'));
  assert.ok(extra < html.indexOf('aria-label="Grafik tren pH dan TSS"'));
});

test('WaterQualityTrendChart draws pH and TSS as separate single-axis line charts across data shapes', async () => {
  const shapes = [
    sampleSnapshot({ series: { ph: { points: [] }, tss: { points: [] } } }),
    sampleSnapshot({ series: { ph: { points: [{ ts: '2026-08-25T00:05:00Z', value: 7.2 }] }, tss: { points: [] } } }),
    sampleSnapshot({ series: { ph: { points: [] }, tss: { points: [{ ts: '2026-08-25T00:05:00Z', value: 19.5 }] } } }),
    sampleSnapshot(),
  ];

  for (const snapshot of shapes) {
    const html = await renderWater(snapshot);
    const { ph, tss } = waterProbes(html);
    assert.equal(ph.key, 'water-quality:ph:v2');
    assert.equal(tss.key, 'water-quality:tss:v2');
    assert.deepEqual(ph.series.map((series) => series.name), ['pH']);
    assert.deepEqual(tss.series.map((series) => series.name), ['TSS']);
    for (const probe of [ph, tss]) {
      assert.equal(probe.axes.length, 1);
      // Charts must NOT share an ApexCharts group: updateOptions() on one grouped
      // chart is applied to every chart in the group, so Debit's single m³/menit axis
      // overwrote the water-quality axes in production.
      assert.equal(probe.options.chart.group, undefined);
      assert.equal(probe.options.yaxis.some((axis) => axis.logarithmic === true), false);
      // Evenly spaced ticks between step-aligned bounds land on round local times.
      const { min, max, tickAmount } = probe.options.xaxis;
      if (snapshot.meta.date_from) {
        const step = (max - min) / tickAmount;
        assert.ok(Number.isInteger(tickAmount) && step % (5 * 60 * 1000) === 0, 'round tick step');
        assert.equal((min + 7 * 3600 * 1000) % step, 0, 'first tick on a round WIB time');
      }
      assert.ok(Number.isInteger(probe.axes[0].tickAmount));
    }
    assert.equal(ph.options.chart.id, 'dashboard-ph');
    assert.equal(tss.options.chart.id, 'dashboard-tss');
    assert.equal(ph.axes[0].seriesName, 'pH');
    assert.equal(ph.axes[0].title.text, 'pH');
    assert.ok(ph.axes[0].min >= 0 && ph.axes[0].max <= 14);
    assert.ok(ph.axes[0].min < 6 && ph.axes[0].max > 9, 'pH limits stay visible');
    assert.equal(tss.axes[0].seriesName, 'TSS');
    assert.equal(tss.axes[0].min, 0);
    assert.equal(tss.axes[0].title.text, 'TSS (mg/L)');
    assert.equal(tss.axes[0].opposite, undefined);
    assert.match(html, /data-chart-type="line"/);
    assert.doesNotMatch(html, /data-chart-type="area"/);
  }
});

test('WaterQualityTrendChart renders measurement-time live copy, response annotations, null gaps, and focused events', async () => {
  const snapshot = sampleSnapshot();
  const html = await renderWater(snapshot, { focusedEventId: 'evt-tss' });
  const { ph, tss } = waterProbes(html);
  assert.match(html, /Tren Kualitas Air Limbah/);
  assert.match(html, /25 Agu 2026 • Real-time • Update terakhir 07:05/);
  assert.deepEqual(ph.series[0].data.map((point) => point.y), [7.1, null, 7.2]);
  assert.deepEqual(tss.series[0].data.map((point) => point.y), [15.5, null, 19.5]);
  assert.equal(ph.options.markers.size, 0);
  assert.equal(tss.options.markers.size, 0);
  assert.equal(tss.axes[0].max, 40);
  assert.equal(tss.axes[0].tickAmount, 4);
  assert.equal(ph.options.annotations.yaxis.length, 2);
  assert.equal(tss.options.annotations.yaxis.length, 1);
  assert.ok([...ph.options.annotations.yaxis, ...tss.options.annotations.yaxis].every((annotation) => annotation.yAxisIndex === 0));
  for (const probe of [ph, tss]) {
    for (const id of ['evt-debit', 'evt-gap', 'evt-operation']) {
      assert.equal(probe.options.annotations.points.some((point) => point.id === id), false);
    }
  }
  assert.deepEqual(ph.options.annotations.points.filter((point) => point.id === 'evt-ph').map((point) => [point.seriesIndex, point.yAxisIndex]), [[0, 0]]);
  assert.equal(ph.options.annotations.points.some((point) => point.id === 'evt-tss'), false);
  assert.deepEqual(tss.options.annotations.points.filter((point) => point.id === 'evt-tss').map((point) => [point.seriesIndex, point.yAxisIndex]), [[0, 0]]);
  assert.deepEqual(ph.options.annotations.points.filter((point) => point.id.startsWith('current-')).map((point) => point.id), ['current-ph']);
  assert.deepEqual(tss.options.annotations.points.filter((point) => point.id.startsWith('current-')).map((point) => point.id), ['current-tss']);
  const gap = ph.options.annotations.xaxis.find((annotation) => annotation.id === 'evt-gap');
  assert.ok(gap, 'Expected an x-axis gap annotation without a fabricated y coordinate');
  assert.equal(gap.y, undefined);
  assert.equal(ph.options.annotations.xaxis.find((annotation) => annotation.id === 'evt-operation').y, undefined);
  const focusedGap = waterProbes(await renderWater(snapshot, { focusedEventId: 'evt-gap' }))
    .tss.options.annotations.xaxis.find((annotation) => annotation.id === 'evt-gap');
  assert.equal(focusedGap.borderColor, '#0f766e');
  assert.ok([...ph.options.annotations.points, ...tss.options.annotations.points]
    .filter((point) => point.id.startsWith('current-')).every((point) => point.label === undefined));
  assert.equal(tss.options.annotations.points.find((point) => point.id === 'evt-tss').marker.size, 9);
  assert.equal(tooltipText(ph.tooltip), '25 Agu 2026, 06:55–07:00 WIB 7,10 Rata-rata 3 bacaan (7,00–7,20) Dalam baku mutu (6–9)');
  assert.equal(tooltipText(tss.tooltip), '25 Agu 2026, 06:55–07:00 WIB 15,5 mg/L Rata-rata 3 bacaan (14,0–16,0) Dalam baku mutu (maks. 30)');
});

test('WaterQualityTrendChart formats x-axis labels in the response timezone', async () => {
  const { ph, tss } = waterProbes(await renderWater(sampleSnapshot({
    meta: { timezone: 'Pacific/Auckland' },
  })));

  assert.deepEqual(ph.xLabelSamples, ['12:00']);
  assert.deepEqual(tss.xLabelSamples, ['12:00']);
});

test('WaterQualityTrendChart uses truthful historical copy, escaped missing-value tooltip, responsive options, and reduced motion', async () => {
  const snapshot = sampleSnapshot({
    meta: { date_from: '2026-08-23T00:00:00Z', date_to: '2026-08-24T00:00:00Z', generated_at: '2026-08-25T00:11:00Z', resolution_seconds: 3600 },
    series: { ph: { points: [{ ts: '2026-08-24T00:00:00Z', value: null }] }, tss: { points: [{ ts: '2026-08-24T00:00:00Z', value: null }] } },
    statistics: { ph: { current: null, current_ts: null, status: 'no_data', status_label: 'Tidak Ada Data', availability_pct: 0 }, tss: { current: null, current_ts: null, status: 'no_data', status_label: 'Tidak Ada Data', availability_pct: 0 } },
  });
  const html = await renderWater(snapshot, { reducedMotion: true });
  const { ph, tss } = waterProbes(html);
  assert.doesNotMatch(html, /Real-time/);
  assert.match(html, /Resolusi 1 jam/);
  assert.equal(tooltipText(ph.tooltip), '24 Agu 2026, 07:00 WIB Tidak ada bacaan');
  assert.equal(tooltipText(tss.tooltip), '24 Agu 2026, 07:00 WIB Tidak ada bacaan');
  for (const probe of [ph, tss]) {
    assert.equal(probe.options.chart.animations.enabled, false);
    assert.equal(Array.isArray(probe.options.responsive), true);
  }
  assert.match(html, /aria-label="Grafik tren pH dan TSS"/);
  assert.match(html, /Ringkasan aksesibilitas/);
  assert.match(html, /Tidak Ada Data/);
});

test('WaterQualityTrendChart tooltips read the hovered point of their own chart and use the response TSS unit', async () => {
  const snapshot = sampleSnapshot({
    series: {
      ph: { points: [
        { ts: '2026-08-24T23:55:00Z', value: 7.1 },
        { ts: '2026-08-25T00:05:00Z', value: 7.3 },
      ] },
      tss: { unit: 'g/L', precision: 1, points: [
        { ts: '2026-08-25T00:05:00Z', value: 20.4 },
      ] },
    },
  });
  const { ph, tss } = waterProbes(await renderWater(snapshot));
  assert.match(tooltipText(ph.tooltips[1]), /WIB 7,30 Dalam baku mutu/);
  assert.doesNotMatch(ph.tooltips[1], /15[.,]5/);
  assert.match(tooltipText(tss.tooltips[0]), /WIB 20,4 g\/L /);
  assert.equal(tss.axes[0].title.text, 'TSS (g/L)');
});

test('WaterQualityTrendChart renders exact metadata and truthful fallback subtitles', async () => {
  const liveWithoutMeasurement = await renderWater(sampleSnapshot({
    statistics: { ph: { current: null, current_ts: null }, tss: { current: null, current_ts: null } },
  }));
  assert.match(liveWithoutMeasurement, /Real-time • Waktu pembacaan belum tersedia/);

  const historical = await renderWater(sampleSnapshot({
    meta: { date_from: '2026-08-23T00:00:00Z', date_to: '2026-08-24T00:00:00Z', generated_at: '2026-08-25T00:11:00Z', resolution_seconds: 90 },
  }));
  assert.match(historical, /Periode 23 Agu 2026 – 24 Agu 2026 • Resolusi 90 detik/);
});

test('WaterQualityTrendChart forwards retry from its composed stale ChartState', async () => {
  const view = await mountWater();
  const retry = allNodes(view.root, (node) => node.type === 'button' && eventText(node).includes('Coba Lagi'))[0];
  assert.ok(retry, 'Expected the stale ChartState retry action');
  retry.props.onClick();
  assert.deepEqual(view.emitted, ['retry']);
  view.unmount();
});

test('DebitTrendChart keeps one Debit series and one linear axis across empty, zero, null, ordinary, and spike data', async () => {
  const shapes = [
    sampleDebitSnapshot({ series: { debit: { unit: 'm³/jam', points: [] } } }),
    sampleDebitSnapshot({ series: { debit: { unit: 'm³/jam', points: [{ ts: '2026-08-25T00:00:00Z', value: 0 }] } } }),
    sampleDebitSnapshot({ series: { debit: { unit: 'm³/jam', points: [{ ts: '2026-08-25T00:00:00Z', value: null }] } } }),
    sampleDebitSnapshot({ series: { debit: { unit: 'm³/jam', points: [{ ts: '2026-08-25T00:00:00Z', value: 2.5 }, { ts: '2026-08-25T00:05:00Z', value: 500 }] } } }),
  ];
  for (const snapshot of shapes) {
    const probe = debitProbe(await renderDebit(snapshot));
    assert.equal(probe.key, 'debit:flow:v1');
    assert.deepEqual(probe.series.map((series) => series.name), ['Debit']);
    assert.equal(probe.axes.length, 1);
    assert.equal(probe.axes[0].seriesName, 'Debit');
    assert.equal(probe.axes[0].min, 0);
    assert.equal(probe.options.chart.id, 'dashboard-debit');
    assert.equal(probe.options.chart.group, undefined); // see WaterQualityTrendChart axis test
    assert.equal(probe.options.yaxis.some((axis) => Object.hasOwn(axis, 'logarithmic')), false);
    assert.doesNotMatch(JSON.stringify(probe), /Temperature/);
  }
});

test('DebitTrendChart renders response-based flow summary, live and historical timestamps, escaped tooltip, events, and accessible retry', async () => {
  const snapshot = sampleDebitSnapshot({
    series: { debit: { unit: 'm³/jam', points: [{ ts: '2026-08-24T23:55:00Z', value: 0, min: 0, max: 0, count: 3 }] } },
    statistics: { debit: { current: 0, current_ts: '2026-08-24T23:55:00Z', status: 'no_flow', status_label: 'No Flow', status_reason: 'Pompa berhenti', status_severity: 'warning', flow_state: 'no_flow', current_quality: 'Baik', availability_pct: 100 } },
  });
  const html = await renderDebit(snapshot, { focusedEventId: 'evt-flow', state: 'stale', stale: true, reducedMotion: true });
  const probe = debitProbe(html);
  assert.match(html, /Debit Air Limbah/);
  assert.match(html, /Monitoring laju aliran real-time/);
  assert.match(html, /25 Agu 2026 • Update terakhir 06:55/);
  assert.match(html, /0,00 m³\/jam/);
  assert.match(html, /No Flow/);
  assert.match(html, /Tidak ada aliran/);
  assert.match(html, /Grafik tren debit air limbah/);
  assert.match(html, /Coba Lagi/);
  assert.match(tooltipText(probe.tooltip), /06:55–07:00 WIB 0,00 m³\/jam Rata-rata 3 bacaan/);
  assert.doesNotMatch(tooltipText(probe.tooltip), /No Flow/, 'the latest status says nothing about an earlier reading');
  assert.deepEqual(probe.options.annotations.points.filter((point) => point.id === 'evt-flow').map((point) => [point.seriesIndex, point.yAxisIndex, point.y]), [[0, 0, 0]]);
  assert.deepEqual(probe.options.annotations.points.filter((point) => point.id === 'evt-low-tss').map((point) => [point.seriesIndex, point.yAxisIndex, point.y]), [[0, 0, 120]]);
  assert.equal(probe.options.annotations.points.find((point) => point.id === 'evt-flow').marker.size, 9);
  assert.equal(probe.options.annotations.xaxis.find((point) => point.id === 'evt-gap').y, undefined);
  assert.deepEqual(probe.options.annotations.points.filter((point) => point.id === 'current-debit').map((point) => [point.seriesIndex, point.yAxisIndex, point.y]), [[0, 0, 0]]);
  assert.equal(probe.options.chart.animations.enabled, false);

  const historical = debitProbe(await renderDebit(sampleDebitSnapshot({
    meta: { date_from: '2026-08-23T00:00:00Z', date_to: '2026-08-24T00:00:00Z', generated_at: '2026-08-25T00:11:00Z', resolution_seconds: 3600 },
  }))).options;
  assert.equal(historical.chart.group, undefined);
  assert.doesNotMatch(await renderDebit(sampleDebitSnapshot({ meta: { date_from: '2026-08-23T00:00:00Z', date_to: '2026-08-24T00:00:00Z', generated_at: '2026-08-25T00:11:00Z', resolution_seconds: 3600 } })), /real-time/);
});

test('DebitTrendChart formats x-axis labels in the response timezone', async () => {
  const probe = debitProbe(await renderDebit(sampleDebitSnapshot({
    meta: { timezone: 'Pacific/Auckland' },
  })));

  assert.deepEqual(probe.xLabelSamples, ['12:00']);
});

test('DebitTrendChart toggles only the visible scale and truthfully omits generic alert thresholds as flow references', async () => {
  const steady = Array.from({ length: 20 }, (_, index) => ({ ts: `2026-08-24T23:${String(30 + index).padStart(2, '0')}:00Z`, value: 2 + (index % 3) * 0.2 }));
  const spiky = sampleDebitSnapshot({ series: { debit: { unit: 'm³/menit', points: [...steady, { ts: '2026-08-25T00:05:00Z', value: 120 }] } } });
  const view = await mountDebit({ snapshot: spiky });
  const chart = allNodes(view.root, (node) => node.type === 'apex-chart')[0];
  const beforeSeries = chart.props.series;
  const beforeMax = chart.props.options.yaxis[0].max;
  assert.ok(chart.props.options.annotations.yaxis.every((annotation) => !/Aliran (rendah|terhenti)/i.test(annotation.label?.text ?? '')));
  assert.ok(chart.props.options.annotations.points.some((point) => point.id.startsWith('outlier-')));
  const normal = allNodes(view.root, (node) => node.type === 'button' && eventText(node).includes('Skala normal'))[0];
  const full = allNodes(view.root, (node) => node.type === 'button' && eventText(node).includes('Skala penuh'))[0];
  assert.equal(normal.props['aria-pressed'], 'true');
  assert.equal(full.props['aria-pressed'], 'false');
  full.props.onClick();
  await nextTick();
  assert.equal(full.props['aria-pressed'], 'true');
  assert.equal(chart.props.options.yaxis[0].max >= 120, true);
  assert.equal(chart.props.options.annotations.points.some((point) => point.id.startsWith('outlier-')), false);
  assert.deepEqual(chart.props.series, beforeSeries);
  assert.ok(chart.props.options.yaxis[0].max >= beforeMax);
  view.unmount();

  const normalHtml = await renderDebit(spiky);
  assert.match(normalHtml, /1 nilai di luar skala normal/);
  const operational = debitProbe(await renderDebit(sampleDebitSnapshot({
    thresholds: { debit: { operational_flow: { no_flow: 0.1, low_flow: 1 } } },
  })));
  assert.deepEqual(operational.options.annotations.yaxis.map((annotation) => annotation.label.text), ['Batas tanpa aliran', 'Batas aliran rendah']);
});

test('DebitTrendChart counts only values clipped at the visible normal-scale ceiling', async () => {
  const point = (value) => ({ ts: `2026-08-25T00:${String(value).padStart(2, '0')}:00Z`, value });
  const headroomOnly = sampleDebitSnapshot({
    series: { debit: { unit: 'm³/menit', points: Array.from({ length: 20 }, (_, value) => point(value)) } },
  });
  const headroomHtml = await renderDebit(headroomOnly);
  const headroomProbe = debitProbe(headroomHtml);
  assert.equal(headroomProbe.options.annotations.points.filter((annotation) => annotation.id.startsWith('outlier-')).length, 0);
  assert.doesNotMatch(headroomHtml, /nilai di luar skala normal/);

  const clipped = sampleDebitSnapshot({
    series: { debit: { unit: 'm³/menit', points: [...Array.from({ length: 20 }, (_, value) => point(value)), { ts: '2026-08-25T01:00:00Z', value: 200 }] } },
  });
  const clippedHtml = await renderDebit(clipped);
  const clippedProbe = debitProbe(clippedHtml);
  assert.equal(clippedProbe.options.annotations.points.filter((annotation) => annotation.id.startsWith('outlier-')).length, 1);
  assert.match(clippedHtml, /1 nilai di luar skala normal/);
});

test('DebitTrendChart keeps global data, logger, operation, and fieldless sensor events on the x axis', async () => {
  const events = [
    { id: 'gap-with-field', ts: '2026-08-25T00:00:00Z', field: 'debit', type: 'data_gap', label: 'Gap', context: { current: 7 } },
    { id: 'logger', ts: '2026-08-25T00:01:00Z', type: 'logger_offline', label: 'Logger mati', context: { current: 7 } },
    { id: 'operation', ts: '2026-08-25T00:02:00Z', type: 'op_status', label: 'Pompa dicek', context: { current: 7 } },
    { id: 'sensor-fail', ts: '2026-08-25T00:03:00Z', type: 'sensor_fail', label: 'Sensor gagal', context: { current: 7 } },
    { id: 'sensor-recover', ts: '2026-08-25T00:04:00Z', type: 'sensor_recover', label: 'Sensor pulih', context: { current: 7 } },
  ];
  const probe = debitProbe(await renderDebit(sampleDebitSnapshot({ events })));
  assert.deepEqual(probe.options.annotations.points.filter((annotation) => events.some((event) => event.id === annotation.id)), []);
  assert.deepEqual(probe.options.annotations.xaxis.map((annotation) => annotation.id), events.map((event) => event.id));
  assert.equal(probe.options.annotations.xaxis.every((annotation) => annotation.y === undefined), true);
});

test('DebitTrendChart uses distinct flow event shapes and names the events of the hovered moment', async () => {
  const events = [
    { id: 'drop', ts: '2026-08-24T23:55:00Z', field: 'debit', type: 'flow_drop', label: 'Turun', context: { debit: { value: 2.5 } } },
    { id: 'none', ts: '2026-08-25T00:00:00Z', field: 'debit', type: 'no_flow', label: 'Tidak ada', context: { debit: { value: 0 } } },
    { id: 'restored', ts: '2026-08-25T00:05:00Z', field: 'debit', type: 'flow_restored', label: 'Pulih', context: { debit: { value: 2.5 } } },
    { id: 'tss-check', ts: '2026-08-24T23:55:00Z', field: 'debit', type: 'low_flow_tss_check', label: 'TSS <periksa>', context: { interval_seconds: 300, debit: { value: 2.5 }, tss: { baseline: 10, current: 4, delta: -6, percent: -60 } } },
  ];
  const probe = debitProbe(await renderDebit(sampleDebitSnapshot({ events })));
  const shapes = Object.fromEntries(probe.options.annotations.points.filter((annotation) => events.some((event) => event.id === annotation.id)).map((annotation) => [annotation.id, annotation.marker.shape]));
  assert.deepEqual(shapes, { drop: 'triangle', none: 'square', restored: 'diamond', 'tss-check': 'star' });
  assert.match(probe.tooltip, /TSS &lt;periksa&gt;/);
});

test('DebitTrendChart renders focused Debit rapid-change events as exact point annotations with their own shape', async () => {
  const rapid = {
    id: 'rapid-debit', ts: '2026-08-24T23:55:00Z', field: 'debit', type: 'rapid_change', label: 'Debit <cepat>',
    context: { baseline: 12, current: 9, delta: -3, percent: -25, points: 5, debit: { value: 9, flow_state: 'low_flow', baseline: 12, current: 8, delta: -4, percent: -33 }, interval_seconds: 300, tss: { baseline: 10, current: 4, delta: -6, percent: -60 } },
  };
  const probe = debitProbe(await renderDebit(sampleDebitSnapshot({ events: [rapid] }), { focusedEventId: rapid.id }));
  const annotation = probe.options.annotations.points.find((point) => point.id === rapid.id);
  assert.deepEqual([annotation.x, annotation.y, annotation.seriesIndex, annotation.yAxisIndex], [Date.parse(rapid.ts), 9, 0, 0]);
  assert.equal(annotation.marker.shape, 'plus');
  assert.equal(annotation.marker.size, 9);
  assert.equal(annotation.marker.fillColor, '#0f766e');
  assert.match(probe.tooltip, /Debit &lt;cepat&gt;: dari 12 menjadi 9/);
});

test('Dashboard status band reads today and the month from compliance-daily', async () => {
  const today = localDateISO('Asia/Jakarta');
  const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    latestData: { ts: recent, ph: 7.2, tss: 19.5, debit: 0 },
    kpis: {
      alertRulesByField: { tss: { field: 'tss', danger_min: null, danger_max: 200, is_active: true } },
      complianceDays: [{ date: today, status: 'ok' }],
    },
  });
  assert.match(html, /Patuh hari ini/);
  assert.match(html, /1 dari 1 hari patuh/);
});

test('Dashboard turns the band to a breach and offers operators a follow-up', async () => {
  const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const options = {
    snapshot: sampleDebitSnapshot(),
    latestData: { ts: recent, ph: 7.2, tss: 212, debit: 0 },
    kpis: {
      alertRulesByField: { tss: { field: 'tss', danger_min: null, danger_max: 200, is_active: true } },
      activeAlerts: [{ id: 7, field: 'tss', category: 'compliance', triggered_at: recent, followup_note: null }],
    },
  };
  const operator = await renderDashboard(options);
  assert.match(operator, /TSS melewati baku mutu/);
  assert.match(operator, /Catat tindak lanjut/);
  const viewer = await renderDashboard({ ...options, role: 'viewer' });
  assert.match(viewer, /TSS melewati baku mutu/);
  assert.doesNotMatch(viewer, /Catat tindak lanjut/);
});

test('a failed status request hides the band instead of letting it say something false', async () => {
  const html = await renderDashboard({ snapshot: sampleDebitSnapshot(), kpis: { rulesError: true } });
  assert.match(html, /Status kepatuhan belum bisa dimuat/);
  assert.doesNotMatch(html, /Baku mutu belum diatur/);
  assert.doesNotMatch(html, /aria-label="Status kepatuhan"/);
});

test('a viewer (client) does not get the devices & data layer', async () => {
  const html = await renderDashboard({ snapshot: sampleDebitSnapshot(), role: 'viewer' });
  assert.match(html, /aria-label="Status kepatuhan"/);
  assert.doesNotMatch(html, /Perangkat &amp; data/);
  assert.doesNotMatch(html, /Kondisi sensor/);
});

test('completeness card shows the share of data due so far and where the day stands', async () => {
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    kpis: {
      completenessKpi: { actual: 496, expected: 513, expected_total: 720, pct: 96.7, as_of: '2026-10-17T10:04:00Z' },
    },
  });
  assert.match(html, /96,7%/);
  assert.match(html, /s\.d\. 17:04/);
  const text = html.replace(/<!--[\s\S]*?-->|<[^>]+>/g, '').replace(/\s+/g, ' ');
  assert.match(text, /496 masuk\s*17 hilang\s*207 belum waktunya/);
  assert.match(html, /aria-label="Hari ini: 496 bacaan masuk, 17 hilang, 207 belum waktunya"/);
});

test('completeness card tells waiting, late and missing readings apart', async () => {
  const card = async (kpi) => (await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    kpis: { completenessKpi: { expected_total: 720, as_of: '2026-12-24T02:07:00Z', ...kpi } },
  })).replace(/<!--[\s\S]*?-->|<[^>]+>/g, '').replace(/\s+/g, ' ');

  const healthy = await card({ actual: 251, expected: 251, missing: 0, late: 0, waiting: 23, pct: 100 });
  assert.match(healthy, /100% s\.d\. 09:07/);
  assert.match(healthy, /251 masuk\s*0 hilang\s*23 menunggu kiriman\s*446 belum waktunya/);

  const silent = await card({ actual: 151, expected: 280, missing: 6, late: 123, waiting: 0, pct: 53.9 });
  assert.match(silent, /151 masuk\s*6 hilang\s*123 belum diterima\s*440 belum waktunya/);

  const calibrated = await card({ actual: 244, expected: 274, missing: 0, late: 0, waiting: 0, marked: 30, pct: 89.1 });
  assert.match(calibrated, /244 masuk\s*0 hilang\s*30 kalibrasi\/berhenti\s*446 belum waktunya/);
  assert.doesNotMatch(healthy + silent, /kalibrasi/);

  // Just after midnight nothing is due yet: no percentage, and certainly not 0%.
  const midnight = await card({ actual: 0, expected: 0, missing: 0, late: 0, waiting: 5, pct: null });
  assert.match(midnight, /Kelengkapan hari ini\s*—/);
  assert.match(midnight, /0 masuk\s*0 hilang\s*5 menunggu kiriman\s*715 belum waktunya/);
});

test('compact water chart draws only the requested field, without card, heading or summaries, and shades beyond the danger limit', async () => {
  const thresholds = { tss: { warning_max: 15, danger_max: 18, source: 'site_alert_rule' } };
  const html = await renderWater(sampleSnapshot({ thresholds }), { compact: true, fields: ['tss'] });
  assert.doesNotMatch(html, /data-ph-probe=/);
  assert.doesNotMatch(html, /Tren Kualitas Air Limbah/);
  assert.doesNotMatch(html, /aria-label="Ringkasan TSS"/);
  assert.doesNotMatch(html, /class="sensor-card/);
  assert.match(html, /aria-label="Grafik tren TSS"/);
  assert.match(html, /data-chart-type="area"/);
  const tss = chartProbe(html, 'tss');
  assert.deepEqual(tss.options.colors, ['#0E7C86']);
  const bands = tss.options.annotations.yaxis.filter((annotation) => annotation.y2 !== undefined);
  assert.equal(bands.length, 1);
  assert.equal(bands[0].y, 18);
  assert.equal(bands[0].y2, tss.axes[0].max);
  assert.equal(bands[0].fillColor, '#F2C2AE');
});

test('compact pH chart shades below the lower and above the upper limit', async () => {
  const html = await renderWater(sampleSnapshot(), { compact: true, fields: ['ph'] });
  assert.doesNotMatch(html, /data-tss-probe=/);
  const ph = chartProbe(html, 'ph');
  const bands = ph.options.annotations.yaxis.filter((annotation) => annotation.y2 !== undefined);
  assert.equal(bands.length, 2);
  assert.ok(bands.some((band) => band.y === 9 && band.y2 === ph.axes[0].max));
  assert.ok(bands.some((band) => band.y2 === 6 && band.y === ph.axes[0].min));
  assert.ok(ph.options.annotations.yaxis.findIndex((a) => a.y2 === undefined) > ph.options.annotations.yaxis.findLastIndex((a) => a.y2 !== undefined));
});

test('the full water chart keeps threshold lines only (no shaded bands)', async () => {
  const thresholds = { tss: { warning_max: 15, danger_max: 18 } };
  const { ph, tss } = waterProbes(await renderWater(sampleSnapshot({ thresholds })));
  assert.ok([...ph.options.annotations.yaxis, ...tss.options.annotations.yaxis].every((annotation) => annotation.y2 === undefined));
});

test('compact debit chart drops its card heading and summary but keeps scale and flow state', async () => {
  const html = await renderDebit(sampleDebitSnapshot(), { compact: true });
  assert.doesNotMatch(html, /Debit Air Limbah/);
  assert.doesNotMatch(html, /aria-label="Ringkasan Debit"/);
  assert.doesNotMatch(html, /class="sensor-card/);
  assert.match(html, /aria-label="Pilihan skala grafik debit"/);
  assert.match(html, /Status aliran:/);
  assert.match(html, /data-debit-probe=/);
});

test('compact charts name every limit at its own line, beside the plot and inside it on a phone', async () => {
  const thresholds = { ph: { warning_min: 6.5, warning_max: 8.5, danger_min: 6, danger_max: 9, regulation: 'Permen LHK 5/2014' } };
  const html = await renderWater(sampleSnapshot({ thresholds }), { compact: true, fields: ['ph'] });
  const { options } = chartProbe(html, 'ph');
  const named = (annotations) => annotations.yaxis.filter((line) => line.label).map((line) => [line.y, line.label.text, line.label.textAnchor]);
  assert.deepEqual(named(options.annotations), [
    [9, 'Baku mutu 9', 'start'], [8.5, 'Peringatan 8,5', 'start'], [6.5, 'Peringatan 6,5', 'start'], [6, 'Baku mutu 6', 'start'],
  ]);
  const phone = chartProbe(await renderWater(sampleSnapshot({ thresholds }), { compact: true, phone: true, fields: ['ph'] }), 'ph').options;
  assert.deepEqual(named(phone.annotations).map(([, , anchor]) => anchor), ['end', 'end', 'end', 'end']);
  assert.ok(options.grid.padding.right > 90 && phone.grid.padding.right < 20);
  // The lines speak for themselves, so no legend repeats them; the rule they come from stays.
  assert.doesNotMatch(html, /Keterangan garis batas|Area arsir/);
  assert.match(html, /Acuan: Permen LHK 5\/2014/);
  assert.equal(options.xaxis.tooltip.enabled, false, 'the box at the pointer already names the time');
  assert.equal(options.yaxis[0].title.text, '');
});

test('compact charts sum up the period and say what is still on its way', async () => {
  const live = { generated_at: '2026-08-25T00:41:00Z', date_to: '2026-08-25T00:40:00Z' };
  const html = await renderWater(sampleSnapshot({ meta: live }), { compact: true, fields: ['ph'] });
  assert.match(html, /aria-label="Ringkasan periode"/);
  assert.match(html.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' '), /Terendah 7,10 .*Rata-rata 7,15 .*Tertinggi 7,20/);
  assert.match(html, /Bacaan sesudah 07:05 menunggu kiriman logger berikutnya/);
  const shade = chartProbe(html, 'ph').options.annotations.xaxis.find((annotation) => annotation.id === 'pending');
  assert.deepEqual([shade.x, shade.x2], [Date.parse('2026-08-25T00:10:00Z'), Date.parse('2026-08-25T00:40:00Z')]);
  const debit = await renderDebit(sampleDebitSnapshot({ meta: live }), { compact: true });
  assert.match(debit, /aria-label="Ringkasan periode"/);
  assert.match(debit, /menunggu kiriman logger berikutnya/);
});

test('compact debit offers a second scale only when a spike is cut off, and no unknown flow status', async () => {
  const calm = sampleDebitSnapshot({
    series: { debit: { unit: 'm³/menit', points: [{ ts: '2026-08-24T23:55:00Z', value: 2.5 }, { ts: '2026-08-25T00:00:00Z', value: 2.4 }] } },
    statistics: { debit: { current: 2.4, current_ts: '2026-08-25T00:00:00Z', status: 'normal' } },
  });
  const html = await renderDebit(calm, { compact: true });
  assert.doesNotMatch(html, /Pilihan skala grafik debit|Status aliran:/);
});

test('compact debit is the only chart on screen, so it carries the partial-data notice', async () => {
  const partial = sampleDebitSnapshot({ meta: { is_partial: true, partial_reasons: ['missing_intervals'] } });
  const compact = await renderDebit(partial, { compact: true, state: 'partial' });
  assert.match(compact, /Data periode ini tidak lengkap\./);
  assert.match(compact, /data-chart-type="area"/);
  const full = await renderDebit(partial, { state: 'partial' });
  assert.doesNotMatch(full, /Data periode ini/);
});

test('ParameterTrendChart shows one compact chart for the picked parameter', async () => {
  const renderField = (field) => renderToString(createSSRApp({
    render: () => h(ParameterTrendChart, { field, snapshot: sampleDebitSnapshot(), state: 'ready' }),
  }));
  const tss = await renderField('tss');
  assert.match(tss, /data-tss-probe=/);
  assert.doesNotMatch(tss, /data-ph-probe=|data-debit-probe=/);
  assert.doesNotMatch(tss, /Tren Kualitas Air Limbah/);

  const ph = await renderField('ph');
  assert.match(ph, /data-ph-probe=/);
  assert.doesNotMatch(ph, /data-tss-probe=/);

  const debit = await renderField('debit');
  assert.match(debit, /data-debit-probe=/);
  assert.doesNotMatch(debit, /data-tss-probe=/);
  assert.doesNotMatch(debit, /Debit Air Limbah/);
});

test('a slow reply for the previous site never lands on the newly selected one', async () => {
  let release;
  globalThis.__dashboardTestLatest = (uid) => (uid === 'site-1'
    ? new Promise((resolve) => { release = () => resolve({ ts: '2026-08-25T00:05:00Z', ph: 7, tss: 999, debit: 0 }); })
    : Promise.resolve({ ts: '2026-08-25T00:05:00Z', ph: 7, tss: 20, debit: 0 }));
  try {
    let state;
    await renderDashboard({ sites: TWO_SITES, snapshot: sampleDebitSnapshot(), inspect: (s) => { state = s; } });
    const pending = state.loadLatestData();           // requested for site-1
    state.selectSite('site-2');                       // user moves on before it returns
    await new Promise((resolve) => setTimeout(resolve, 0)); // site-2's reply lands first
    release();                                        // the stale site-1 reply arrives last
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(state.selectedSiteUid.value, 'site-2');
    assert.notEqual(state.latestData.value?.tss, 999);
  } finally {
    delete globalThis.__dashboardTestLatest;
  }
});

test('a link from another page opens its own site, and the address follows the one picked', async () => {
  globalThis.__dashboardTestSites = TWO_SITES;
  try {
    let state;
    let router;
    const open = async (query) => {
      await renderDashboard({ snapshot: sampleDebitSnapshot(), query, inspect: (s, r) => { state = s; router = r; } });
      await state.loadSites();
      return [state.selectedSiteUid.value, state.currentSite.value.name];
    };
    assert.deepEqual(await open({}), ['site-1', 'IPAL Utama']);
    assert.deepEqual(await open({ site: 'gone' }), ['site-1', 'IPAL Utama']);
    assert.deepEqual(await open({ site: 'site-2' }), ['site-2', 'IPAL Cadangan']);
    state.selectSite('site-1');
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.deepEqual(router.currentRoute.value.query, { site: 'site-1' });
  } finally {
    delete globalThis.__dashboardTestSites;
  }
});

test('the sensors of the previous site are never shown for the newly selected one', async () => {
  let release;
  globalThis.__dashboardTestCondition = (uid) => (uid === 'site-1'
    ? new Promise((resolve) => { release = () => resolve({ note: 'site-1', sensors: [] }); })
    : Promise.reject(new Error('unreachable')));
  try {
    let state;
    await renderDashboard({ sites: TWO_SITES, snapshot: sampleDebitSnapshot(), inspect: (s) => { state = s; } });
    const pending = state.loadSensorCondition();
    state.selectSite('site-2');
    release();
    await pending;
    await new Promise((resolve) => setTimeout(resolve, 0));
    assert.equal(state.sensorCondition.value, null);
    assert.equal(state.sensorConditionFailed.value, true);
  } finally {
    delete globalThis.__dashboardTestCondition;
  }
});

test('a site without rules shows no month compliance figure', async () => {
  const today = localDateISO('Asia/Jakarta');
  const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    latestData: { ts: recent, ph: 7.2, tss: 19.5, debit: 0 },
    kpis: { alertRulesByField: {}, complianceDays: [{ date: today, status: 'ok' }] },
  });
  assert.match(html, /Baku mutu belum diatur/);
  assert.doesNotMatch(html, /hari patuh/);
  // Visible text only: the encoded chart options contain "100%5D".
  assert.doesNotMatch(html, />\s*100%/);
});

test('pH, TSS and Debit cards draw the points of the chosen period, gaps included', async () => {
  let items = [];
  await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    inspect: (state) => { items = state.parameterItems.value; },
  });
  const spark = (field) => items.find((item) => item.field === field)?.spark;
  assert.deepEqual(spark('ph'), [7.1, null, 7.2]);
  assert.deepEqual(spark('tss'), [15.5, null, 19.5]);
  assert.deepEqual(spark('debit'), [2.5, 0, 120]);
});

test('the strip neither judges a calibration row nor calls unknown limits "tanpa baku mutu"', async () => {
  const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const rules = { tss: { field: 'tss', danger_min: null, danger_max: 200, is_active: true } };
  const calibration = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    latestData: { ts: recent, ph: 7.2, tss: 450, debit: 0, op_status: 'calibration' },
    kpis: { alertRulesByField: rules },
  });
  const strip = calibration.slice(calibration.indexOf('aria-label="Parameter saat ini"'));
  assert.doesNotMatch(strip.slice(0, strip.indexOf('</div></div>')), /melewati baku mutu/);
  assert.match(calibration, /bukan pengukuran/);
  const unknown = await renderDashboard({ snapshot: sampleDebitSnapshot(), kpis: { rulesError: true } });
  assert.match(unknown, /batas belum dimuat/);
  assert.doesNotMatch(unknown, /tanpa baku mutu/);
});

test('before the first load finishes the band area is a skeleton, not "Belum ada lokasi"', async () => {
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    inspect: (s) => { s.statsLoaded.value = false; s.currentSite.value = null; },
  });
  assert.match(html, /aria-label="Memuat status kepatuhan"/);
  assert.doesNotMatch(html, /Belum ada lokasi/);
});

test('an unknown site timezone does not take the page down', async () => {
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    sites: [{ ...TWO_SITES[0], timezone: 'Mars/Olympus' }],
  });
  assert.match(html, /aria-label="Status kepatuhan"/);
});

test('the band leaves out ruled fields the site never reports', async () => {
  const recent = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    latestData: { ts: recent, ph: 7.2, tss: 19.5, debit: 0, nh3n: 0, noise: null, pm25: null },
    kpis: {
      alertRulesByField: {
        ph: { field: 'ph', danger_min: 6, danger_max: 9, is_active: true },
        tss: { field: 'tss', danger_min: null, danger_max: 200, is_active: true },
        nh3n: { field: 'nh3n', danger_min: null, danger_max: 10, is_active: true },
        noise: { field: 'noise', danger_min: null, danger_max: 70, is_active: true },
        pm25: { field: 'pm25', danger_min: null, danger_max: 65, is_active: true },
      },
    },
  });
  const band = html.slice(html.indexOf('aria-label="Status kepatuhan"'), html.indexOf('aria-label="Parameter saat ini"'));
  assert.ok(band.length > 0);
  assert.doesNotMatch(band, /noise|pm25/);
  assert.doesNotMatch(band, /NH₃-N/);   // stuck at 0: an unfitted sensor is not vouched for
});

test('a stopped site does not paint its last, old reading as a breach', async () => {
  const html = await renderDashboard({
    snapshot: sampleDebitSnapshot(),
    latestData: { ts: '2026-09-01T03:00:00Z', ph: 5.97, tss: 20, debit: 0.3 },
    kpis: { alertRulesByField: { ph: { field: 'ph', danger_min: 6, danger_max: 9, is_active: true } } },
  });
  assert.match(html, /Data terhenti/);
  const strip = html.slice(html.indexOf('aria-label="Parameter saat ini"'), html.indexOf('id="dashboard-parameter-chart"'));
  assert.ok(strip.length > 0);
  assert.doesNotMatch(strip, /text-breach/);
  assert.match(strip, /5,97/);
});
