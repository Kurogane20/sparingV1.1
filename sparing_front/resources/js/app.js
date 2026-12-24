import { createApp } from 'vue';
import { createRouter, createWebHistory } from 'vue-router';
import App from './App.vue';
import { useAuth } from './Composables/useAuth';
import { expireIdleSession } from './Utils/idleSession.js';
import '../css/app.css';

// Import pages
import Login from './Pages/Auth/Login.vue';
import Dashboard from './Pages/Dashboard/Index.vue';
import Overview from './Pages/Overview/Index.vue';
import Alarms from './Pages/Alarms/Index.vue';
import Loggers from './Pages/Loggers/Index.vue';
import Analytics from './Pages/Analytics/Index.vue';
import History from './Pages/History/Index.vue';
import Sites from './Pages/Sites/Index.vue';
import Devices from './Pages/Devices/Index.vue';
import Users from './Pages/Users/Index.vue';
import Settings from './Pages/Settings/Index.vue';
import Reports from './Pages/Reports/Index.vue';
import NotFound from './Pages/Errors/NotFound.vue';

// Create router
const router = createRouter({
  history: createWebHistory(),
  routes: [
    {
      path: '/',
      redirect: '/login',
    },
    {
      path: '/login',
      name: 'login',
      component: Login,
      meta: { requiresAuth: false },
    },
    {
      path: '/overview',
      name: 'overview',
      component: Overview,
      meta: { requiresAuth: true, requiresAdmin: true },
    },
    {
      path: '/dashboard',
      name: 'dashboard',
      component: Dashboard,
      meta: { requiresAuth: true },
    },
    {
      path: '/alarms',
      name: 'alarms',
      component: Alarms,
      meta: { requiresAuth: true },
    },
    {
      path: '/loggers',
      name: 'loggers',
      component: Loggers,
      meta: { requiresAuth: true },
    },
    {
      path: '/analytics',
      name: 'analytics',
      component: Analytics,
      meta: { requiresAuth: true },
    },
    {
      path: '/history',
      name: 'history',
      component: History,
      meta: { requiresAuth: true },
    },
    {
      path: '/reports',
      name: 'reports',
      component: Reports,
      meta: { requiresAuth: true },
    },
    {
      path: '/sites',
      name: 'sites',
      component: Sites,
      meta: { requiresAuth: true },
    },
    {
      path: '/devices',
      name: 'devices',
      component: Devices,
      meta: { requiresAuth: true },
    },
    {
      path: '/users',
      name: 'users',
      component: Users,
      meta: { requiresAuth: true, requiresAdmin: true },
    },
    {
      path: '/settings',
      name: 'settings',
      component: Settings,
      meta: { requiresAuth: true },
    },
    {
      path: '/:pathMatch(.*)*',
      name: 'not-found',
      component: NotFound,
    },
  ],
});

// Asked once per page load, before the first page: a role or site given or taken
// away meanwhile counts from here on. A slow server does not hold the page up.
let account = null;
const accountReady = () => {
  account ??= Promise.race([useAuth().refreshUser(), new Promise((resolve) => { setTimeout(resolve, 3000); })]);
  return account;
};

// Navigation guard for authentication
router.beforeEach(async (to, from, next) => {
  // A session left idle past the timeout (tab closed, reopened later) ends
  // before any page shows data. Open pages are watched by IdleLogout.
  if (expireIdleSession(localStorage, Date.now())) {
    next({ path: '/login', query: { reason: 'idle' } });
    return;
  }

  const token = localStorage.getItem('access_token');
  const requiresAuth = to.meta.requiresAuth;
  if (requiresAuth && token) await accountReady();

  if (requiresAuth && !token) {
    // Redirect to login if not authenticated
    next('/login');
  } else if (to.path === '/login' && token) {
    // Redirect to dashboard if already logged in
    next('/dashboard');
  } else if (to.meta.requiresAdmin) {
    // Admin-only routes (e.g. Command Center, Users): non-admins bounce home.
    next(useAuth().isAdmin.value ? undefined : '/dashboard');
  } else {
    next();
  }
});

// Create and mount app
const app = createApp(App);

app.use(router);
app.mount('#app');
