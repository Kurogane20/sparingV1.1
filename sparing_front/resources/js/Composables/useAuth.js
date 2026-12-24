import { computed, ref } from 'vue';
import { useApi } from './useApi';
import logger from '../Utils/logger';
import { recordActivity } from '../Utils/idleSession.js';

// The signed-in account, shared by the whole app and kept in localStorage between
// page loads: {id, email, name, role, sites, alarm_email}. `sites` holds the uids
// assigned to an operator or viewer; an admin sees every site and has none.
const user = ref(null);

function keepUser(values) {
  user.value = { ...user.value, ...values };
  localStorage.setItem('user', JSON.stringify(user.value));
}
function keepTokens({ access_token, refresh_token }) {
  localStorage.setItem('access_token', access_token);
  localStorage.setItem('refresh_token', refresh_token);
}
function clearSession() {
  for (const key of ['access_token', 'refresh_token', 'user']) localStorage.removeItem(key);
}

export function useAuth() {
  const { login: apiLogin, logout: apiLogout, getMe } = useApi();

  const stored = localStorage.getItem('user');
  if (stored) user.value = JSON.parse(stored);

  const loadUser = async () => {
    const { site_uids: sites = [], ...me } = await getMe();
    keepUser({ ...me, sites });
  };

  const login = async (credentials) => {
    keepTokens(await apiLogin(credentials));
    // The idle clock starts at login; a stamp left by the previous session
    // would end this one on the next page load.
    recordActivity(localStorage, Date.now());
    try {
      await loadUser();
    } catch (error) {
      clearSession();   // half signed in helps nobody
      throw error;
    }
  };

  /** Role, sites and name can change while someone is signed in, so each page load asks again. */
  const refreshUser = async () => {
    try {
      await loadUser();
    } catch (error) {
      logger.warn('Account not refreshed, using what was stored:', error.message);
    }
  };

  // reason (e.g. 'idle') is explained on the login page.
  const logout = async (reason = null) => {
    // Another tab may have logged out already; without a token there is nothing to revoke.
    if (localStorage.getItem('access_token')) {
      try {
        await apiLogout();
      } catch (error) {
        logger.warn('Logout API call failed (user is still logged out locally):', error.message);
      }
    }
    clearSession();
    // A full page load clears all module-level state, so nothing of this
    // account is left when another one signs in.
    window.location.href = reason ? `/login?reason=${reason}` : '/login';
  };

  const isAdmin = computed(() => user.value?.role === 'admin');
  const isOperator = computed(() => isAdmin.value || user.value?.role === 'operator');
  const isViewer = computed(() => user.value?.role === 'viewer');

  /** The sites this account may see. The server leaves out the others too. */
  const filterSitesByUser = (sites) => (
    isAdmin.value ? sites : sites.filter((site) => (user.value?.sites ?? []).includes(site.uid)));

  return { user, isAdmin, isOperator, isViewer, filterSitesByUser, login, logout, refreshUser, keepUser, keepTokens };
}
