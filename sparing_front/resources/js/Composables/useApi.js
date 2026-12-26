import axios from 'axios';
import { ref } from 'vue';
import { createTokenRefresher, refreshRequestBody } from '../Utils/tokenRefresh.js';

const debugEnabled = import.meta.env?.VITE_DEBUG === 'true'
  || (import.meta.env?.DEV && import.meta.env?.VITE_DEBUG !== 'false');
const logger = {
  log: (...args) => {
    if (debugEnabled) console.log(...args);
  },
  warn: (...args) => {
    if (debugEnabled) console.warn(...args);
  },
  error: (...args) => {
    if (debugEnabled) console.error(...args);
  },
};

// Base API configuration
const API_BASE_URL = import.meta.env?.VITE_API_URL || 'http://localhost:8000';

// Create axios instance with default config
const apiClient = axios.create({
  baseURL: API_BASE_URL,
  headers: {
    'Content-Type': 'application/json',
  },
});

// Request interceptor to attach JWT token
apiClient.interceptors.request.use(
  (config) => {
    const token = localStorage.getItem('access_token');
    if (token) {
      config.headers.Authorization = `Bearer ${token}`;
    }
    return config;
  },
  (error) => {
    return Promise.reject(error);
  }
);

// One shared refresh for all concurrent 401s (see Utils/tokenRefresh.js).
const refreshAccessToken = createTokenRefresher({
  // Resolved per call: the module is also imported where localStorage is absent (tests).
  storage: {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
  },
  postRefresh: async (refreshToken) => (
    await axios.post(`${API_BASE_URL}/auth/refresh`, refreshRequestBody(refreshToken))
  ).data,
});

// A 401 from these is an answer, not an expired session.
const NO_REFRESH_PATHS = ['/auth/login', '/auth/refresh'];

// Response interceptor to handle errors globally
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const original = error.config;
    const isAuthCall = NO_REFRESH_PATHS.some((path) => original?.url?.includes(path));
    if (error.response?.status === 401 && original && !isAuthCall && !original._retried) {
      original._retried = true;
      try {
        const accessToken = await refreshAccessToken();
        original.headers.Authorization = `Bearer ${accessToken}`;
        return apiClient.request(original);
      } catch (refreshError) {
        // The session really ended (refresh token expired or revoked).
        localStorage.removeItem('access_token');
        localStorage.removeItem('refresh_token');
        window.location.href = '/login?reason=ended';
      }
    } else if (error.response?.status === 403) {
      // Forbidden - user doesn't have access to this resource
      logger.warn('Access denied (403):', error.config.url);
      logger.warn('User may not have permission to access this site/device');
      // Let the error propagate so individual components can handle it
    }
    return Promise.reject(error);
  }
);

export function useApi() {
  const loading = ref(false);
  const error = ref(null);

  // Generic API request wrapper
  const request = async (method, url, data = null, config = {}) => {
    loading.value = true;
    error.value = null;

    try {
      const response = await apiClient({
        method,
        url,
        data,
        ...config,
      });
      return response.data;
    } catch (err) {
      error.value = err.response?.data?.detail || 'An error occurred';
      throw err;
    } finally {
      loading.value = false;
    }
  };

  // Authentication endpoints
  const login = (credentials) => request('POST', '/auth/login', credentials);
  const logout = () => request('POST', '/auth/logout');
  const refreshToken = (token) => request('POST', '/auth/refresh', refreshRequestBody(token));
  const getMe = () => request('GET', '/auth/me');
  const updateProfile = (data) => request('PATCH', '/auth/profile', data);
  const changePassword = (data) => request('POST', '/auth/change-password', data);

  // Health check endpoints
  const healthCheck = () => request('GET', '/healthz');
  const readinessCheck = () => request('GET', '/readyz');

  // Sites endpoints
  const getSites = (params = {}) => request('GET', '/sites', null, { params });
  const getSite = (uid) => request('GET', `/sites/${uid}`);
  const getSensorCondition = (uid) => request('GET', `/sites/${uid}/sensor-condition`);
  const createSite = (data) => request('POST', '/sites', data);
  const updateSite = (uid, data) => request('PATCH', `/sites/${uid}`, data);
  const deleteSite = (uid) => request('DELETE', `/sites/${uid}`);
  const getSiteStats = (uid) => request('GET', `/sites/${uid}/stats/last-seen`);

  // Devices endpoints
  const getDevices = (params = {}) => request('GET', '/devices', null, { params });
  const createDevice = (data) => request('POST', '/devices', data);
  const updateDevice = (id, data) => request('PATCH', `/devices/${id}`, data);
  const deleteDevice = (id) => request('DELETE', `/devices/${id}`);

  // Data ingestion endpoints
  const ingestData = (data, idempotencyKey = null) => {
    const config = idempotencyKey ? { headers: { 'Idempotency-Key': idempotencyKey } } : {};
    return request('POST', '/ingest/state', data, config);
  };
  const bulkIngest = (data) => request('POST', '/ingest/bulk', data);

  // Data retrieval endpoints
  const getData = (params = {}) => request('GET', '/data', null, { params });
  const getLatestData = (siteUid) => request('GET', '/data/last', null, { params: { site_uid: siteUid } });
  const getDashboardTimeseries = (siteUid, params = {}, signal = undefined) =>
    request('GET', '/analytics/timeseries', null, {
      params: { site_uid: siteUid, ...params },
      signal,
    });

  // Admin endpoints
  const getUsers = () => request('GET', '/admin/users');
  const createUser = (data) => request('POST', '/admin/users', data);
  const updateUser = (userId, data) => request('PATCH', `/admin/users/${userId}`, data);
  const deleteUser = (userId) => request('DELETE', `/admin/users/${userId}`);

  // Alert rules endpoints
  const getAlertRules = (siteUid) => request('GET', '/alert-rules', null, { params: { site_uid: siteUid } });
  const createAlertRule = (siteUid, data) => request('POST', '/alert-rules', data, { params: { site_uid: siteUid } });
  const updateAlertRule = (ruleId, data) => request('PATCH', `/alert-rules/${ruleId}`, data);
  const deleteAlertRule = (ruleId) => request('DELETE', `/alert-rules/${ruleId}`);

  // Alerts endpoints
  const getAlerts = (params = {}) => request('GET', '/alerts', null, { params });
  const getAlert = (alertId) => request('GET', `/alerts/${alertId}`);
  const getAlertCount = (status = 'active', siteUid = null) => request('GET', '/alerts/count', null, { params: { status, ...(siteUid ? { site_uid: siteUid } : {}) } });
  const followupAlert = (alertId, note) => request('PATCH', `/alerts/${alertId}/followup`, { note: note ?? null });
  const resolveAlert = (alertId, note) => request('PATCH', `/alerts/${alertId}/resolve`, { note });

  // Site device-key endpoints (admin only)
  const getSiteDeviceKey = (siteUid) => request('GET', `/sites/${siteUid}/device-key`);
  const rotateSiteSecret = (siteUid) => request('POST', `/sites/${siteUid}/rotate-secret`);

  // Maintenance records
  const getSiteMaintenance = (siteUid) => request('GET', '/devices/maintenance', null, { params: { site_uid: siteUid } });
  const addMaintenanceLog = (deviceId, data) => request('POST', `/devices/${deviceId}/maintenance`, data);
  const deleteMaintenanceLog = (deviceId, logId) => request('DELETE', `/devices/${deviceId}/maintenance/${logId}`);

  // Reports
  const generateReport = (params) => request('GET', '/reports/generate', null, { params });

  // Stats (v2 dashboard/analytics)
  const getCompliance = (days = 30, siteUid = null) => request('GET', '/stats/compliance', null, { params: { days, ...(siteUid ? { site_uid: siteUid } : {}) } });
  const getCompleteness = (hours = 24, siteUid = null, dateFrom = null) => request('GET', '/stats/completeness', null, { params: { hours, ...(siteUid ? { site_uid: siteUid } : {}), ...(dateFrom ? { date_from: dateFrom } : {}) } });
  const getComplianceDaily = (month, siteUid = null) => request('GET', '/stats/compliance-daily', null, { params: { month, ...(siteUid ? { site_uid: siteUid } : {}) } });
  const getOverview = () => request('GET', '/overview');
  const getPeriodAnalysis = (siteUid, params) => request('GET', '/analytics/period', null, { params: { site_uid: siteUid, ...params } });

  // Logger monitoring
  const getLoggerStatus = () => request('GET', '/logger/status');
  const getLoggerEvents = (params = {}) => request('GET', '/logger/events', null, { params });
  const getLoggerDiagnosis = () => request('GET', '/logger/diagnosis');
  const getLoggerIncidents = (params = {}) => request('GET', '/logger/incidents', null, { params });
  const getLoggerRejections = () => request('GET', '/logger/rejections');
  const getKlhkDeliveries = (params = {}) => request('GET', '/logger/klhk', null, { params });

  return {
    loading,
    error,
    request,
    // Auth
    login,
    logout,
    refreshToken,
    getMe,
    updateProfile,
    changePassword,
    // Health
    healthCheck,
    readinessCheck,
    // Sites
    getSites,
    getSite,
    getSensorCondition,
    createSite,
    updateSite,
    deleteSite,
    getSiteStats,
    // Devices
    getDevices,
    createDevice,
    updateDevice,
    deleteDevice,
    // Data
    ingestData,
    bulkIngest,
    getData,
    getLatestData,
    getDashboardTimeseries,
    // Admin
    getUsers,
    createUser,
    updateUser,
    deleteUser,
    // Alert Rules
    getAlertRules,
    createAlertRule,
    updateAlertRule,
    deleteAlertRule,
    // Alerts
    getAlerts,
    getAlert,
    getAlertCount,
    followupAlert,
    resolveAlert,
    // Site Device Key
    getSiteDeviceKey,
    rotateSiteSecret,
    // Maintenance records
    getSiteMaintenance,
    addMaintenanceLog,
    deleteMaintenanceLog,
    // Reports
    generateReport,
    // Stats
    getCompliance,
    getCompleteness,
    getComplianceDaily,
    getOverview,
    getPeriodAnalysis,
    // Logger
    getLoggerStatus,
    getLoggerEvents,
    getLoggerDiagnosis,
    getLoggerIncidents,
    getLoggerRejections,
    getKlhkDeliveries,
  };
}
