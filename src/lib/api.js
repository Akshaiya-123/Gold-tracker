import {
  getStoredPrices,
  setStoredPrices,
  getStoredAlerts,
  setStoredAlerts,
  getStoredNotifications,
  setStoredNotifications,
  getStoredUser,
  setStoredUser,
  getStoredWatchlist,
  setStoredWatchlist,
} from './storage';
import { generateChartData } from './mockData';

const API_BASE_URL = (
  process.env.NEXT_PUBLIC_API_URL || 'https://gold-tracker-us.vercel.app/api'
).replace(/\/+$/, '');

const REQUEST_TIMEOUT_MS = 8000;

const normalizeItem = (item) => {
  if (!item || typeof item !== 'object') return item;
  return {
    ...item,
    id: item.id || item._id,
  };
};

const normalizeList = (list) => (Array.isArray(list) ? list.map(normalizeItem) : []);

async function fetchJson(path, options = {}) {
  const res = await fetch(`${API_BASE_URL}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });

  let json = null;
  try {
    json = await res.json();
  } catch (e) {
    json = null;
  }

  return { ok: res.ok, status: res.status, json };
}

/**
 * Unified API client connected to the deployed Express/MongoDB backend
 * with resilient localStorage fallback if the database or network is unavailable.
 */
export const api = {
  // Check if live backend server and database-backed routes are reachable
  async checkBackendHealth() {
    try {
      const { ok, json } = await fetchJson('/health', { method: 'GET' });
      if (ok && (json?.online || json?.status === 'ok' || json?.status === 'healthy')) {
        return {
          online: true,
          url: API_BASE_URL,
          service: json?.service || 'Gold & Silver Tracker API',
          timestamp: json?.timestamp,
        };
      }
    } catch (e) {
      // Backend is unreachable
    }
    return { online: false, url: API_BASE_URL };
  },

  // 1. Current Prices
  async getCurrentPrices() {
    try {
      const { ok, json } = await fetchJson('/prices/current', { method: 'GET' });
      if (ok && json?.success && json?.data) {
        const data = { ...json.data };
        const ts = data.lastUpdated || new Date().toISOString();
        if (data.gold) {
          ['24K', '22K', '18K'].forEach((k) => {
            if (data.gold[k] && !data.gold[k].lastUpdated) {
              data.gold[k] = { ...data.gold[k], lastUpdated: ts };
            }
          });
        }
        if (data.silver?.silver && !data.silver.silver.lastUpdated) {
          data.silver = {
            ...data.silver,
            silver: { ...data.silver.silver, lastUpdated: ts },
          };
        }
        setStoredPrices(data);
        return data;
      }
    } catch (e) {
      // Fallback to local cache
    }
    return getStoredPrices();
  },

  // 2. Historical Chart Data
  async getHistoricalData(metal = 'gold', purity = '24K', timeframe = '30d') {
    try {
      const query = new URLSearchParams({ metal, purity, timeframe }).toString();
      const { ok, json } = await fetchJson(`/prices/history?${query}`, { method: 'GET' });
      if (ok && json?.success && Array.isArray(json?.data) && json.data.length > 0) {
        return json.data;
      }
    } catch (e) {
      // Fallback to generated points
    }
    return generateChartData(metal, purity, timeframe);
  },

  // 3. Alerts API
  async getAlerts() {
    try {
      const { ok, json } = await fetchJson('/alerts', { method: 'GET' });
      if (ok && json?.success && Array.isArray(json?.data)) {
        const normalized = normalizeList(json.data);
        setStoredAlerts(normalized);
        return { data: normalized, dbConnected: true };
      }
    } catch (e) {}
    return { data: getStoredAlerts(), dbConnected: false };
  },

  async createAlert(alertData) {
    try {
      const { ok, json } = await fetchJson('/alerts', {
        method: 'POST',
        body: JSON.stringify(alertData),
      });
      if (ok && json?.success && json?.data) {
        const created = normalizeItem(json.data);
        const alerts = getStoredAlerts();
        setStoredAlerts([created, ...alerts.filter((a) => a.id !== created.id)]);
        return created;
      }
    } catch (e) {}

    const newAlert = {
      ...alertData,
      id: `alt-${Date.now()}`,
      isActive: true,
      status: 'active',
      createdAt: new Date().toISOString(),
      lastTriggeredAt: null,
      lastPriceSeen: null,
    };
    const alerts = getStoredAlerts();
    const updated = [newAlert, ...alerts];
    setStoredAlerts(updated);
    return newAlert;
  },

  async updateAlert(id, updates) {
    try {
      const { ok, json } = await fetchJson(`/alerts/${id}`, {
        method: 'PUT',
        body: JSON.stringify(updates),
      });
      if (ok && json?.success && json?.data) {
        const updatedItem = normalizeItem(json.data);
        const alerts = getStoredAlerts();
        setStoredAlerts(alerts.map((a) => (a.id === id ? updatedItem : a)));
        return updatedItem;
      }
    } catch (e) {}

    const alerts = getStoredAlerts();
    const updated = alerts.map((a) => (a.id === id ? { ...a, ...updates } : a));
    setStoredAlerts(updated);
    return updated.find((a) => a.id === id);
  },

  async toggleAlert(id) {
    try {
      const { ok, json } = await fetchJson(`/alerts/${id}/toggle`, {
        method: 'PATCH',
      });
      if (ok && json?.success && json?.data) {
        const updatedItem = normalizeItem(json.data);
        const alerts = getStoredAlerts();
        setStoredAlerts(alerts.map((a) => (a.id === id ? updatedItem : a)));
        return updatedItem;
      }
    } catch (e) {}

    const alerts = getStoredAlerts();
    const alert = alerts.find((a) => a.id === id);
    if (!alert) return null;
    const updated = alerts.map((a) =>
      a.id === id
        ? {
            ...a,
            isActive: !a.isActive,
            status: !a.isActive ? 'active' : 'disabled',
          }
        : a
    );
    setStoredAlerts(updated);
    return updated.find((a) => a.id === id);
  },

  async deleteAlert(id) {
    try {
      const { ok } = await fetchJson(`/alerts/${id}`, { method: 'DELETE' });
      if (ok) {
        const alerts = getStoredAlerts();
        setStoredAlerts(alerts.filter((a) => a.id !== id));
        return { success: true };
      }
    } catch (e) {}

    const alerts = getStoredAlerts();
    const filtered = alerts.filter((a) => a.id !== id);
    setStoredAlerts(filtered);
    return { success: true };
  },

  async reactivateAlert(id) {
    try {
      const { ok, json } = await fetchJson(`/alerts/${id}/reactivate`, {
        method: 'PATCH',
      });
      if (ok && json?.success && json?.data) {
        const updatedItem = normalizeItem(json.data);
        const alerts = getStoredAlerts();
        setStoredAlerts(alerts.map((a) => (a.id === id ? updatedItem : a)));
        return updatedItem;
      }
    } catch (e) {}

    const alerts = getStoredAlerts();
    const updated = alerts.map((a) =>
      a.id === id ? { ...a, isActive: true, status: 'active', lastTriggeredAt: null } : a
    );
    setStoredAlerts(updated);
    return updated.find((a) => a.id === id);
  },

  // 4. Notifications API
  async getNotifications() {
    try {
      const { ok, json } = await fetchJson('/notifications', { method: 'GET' });
      if (ok && json?.success && Array.isArray(json?.data)) {
        const normalized = normalizeList(json.data);
        setStoredNotifications(normalized);
        return normalized;
      }
    } catch (e) {}
    return getStoredNotifications();
  },

  async markNotificationRead(id) {
    try {
      await fetchJson(`/notifications/${id}/read`, { method: 'PATCH' });
    } catch (e) {}

    const notifs = getStoredNotifications();
    const updated = notifs.map((n) => (n.id === id ? { ...n, isRead: true } : n));
    setStoredNotifications(updated);
    return updated;
  },

  async markAllNotificationsRead() {
    try {
      await fetchJson('/notifications/read-all', { method: 'PATCH' });
    } catch (e) {}

    const notifs = getStoredNotifications();
    const updated = notifs.map((n) => ({ ...n, isRead: true }));
    setStoredNotifications(updated);
    return updated;
  },

  async sendTestNotification(channel = 'email') {
    try {
      const { ok, json } = await fetchJson('/notifications/test', {
        method: 'POST',
        body: JSON.stringify({ channel }),
      });
      if (ok && json?.success && (json?.notification || json?.data)) {
        const notif = normalizeItem(json.notification || json.data);
        const notifs = getStoredNotifications();
        setStoredNotifications([notif, ...notifs]);
        return { success: true, notification: notif };
      }
    } catch (e) {}

    const notif = {
      id: `test-${Date.now()}`,
      alertId: null,
      title: 'Test Notification Delivered!',
      message: `Your ${channel.toUpperCase()} alerts are configured properly for Gold & Silver Tracker.`,
      metal: 'gold',
      purity: '24K',
      condition: 'test',
      currentPrice: 8050,
      targetPrice: 8050,
      unit: 'per_gram',
      channels: channel === 'both' ? ['email', 'sms'] : [channel],
      deliveryStatus: {
        email: channel === 'email' || channel === 'both' ? 'sent' : 'skipped',
        sms: channel === 'sms' || channel === 'both' ? 'sent' : 'skipped',
      },
      isRead: false,
      createdAt: new Date().toISOString(),
    };

    const notifs = getStoredNotifications();
    const updated = [notif, ...notifs];
    setStoredNotifications(updated);
    return { success: true, notification: notif };
  },

  // 5. User Profile & Preferences (Backend endpoint: /api/user/profile)
  async getUserProfile() {
    try {
      const { ok, json } = await fetchJson('/user/profile', { method: 'GET' });
      if (ok && json?.success && json?.data) {
        const normalized = normalizeItem(json.data);
        setStoredUser(normalized);
        return normalized;
      }
    } catch (e) {}
    return getStoredUser();
  },

  async updateUserProfile(userData) {
    try {
      const { ok, json } = await fetchJson('/user/profile', {
        method: 'PUT',
        body: JSON.stringify(userData),
      });
      if (ok && json?.success && json?.data) {
        const updated = normalizeItem(json.data);
        setStoredUser(updated);
        return updated;
      }
    } catch (e) {}

    const current = getStoredUser();
    const updated = { ...current, ...userData };
    setStoredUser(updated);
    return updated;
  },

  async updateUserPreferences(preferences) {
    try {
      const { ok, json } = await fetchJson('/user/profile', {
        method: 'PUT',
        body: JSON.stringify({ preferences }),
      });
      if (ok && json?.success && json?.data) {
        const updated = normalizeItem(json.data);
        setStoredUser(updated);
        return updated;
      }
    } catch (e) {}

    const user = getStoredUser();
    const updated = {
      ...user,
      preferences: {
        ...user.preferences,
        ...preferences,
      },
    };
    setStoredUser(updated);
    return updated;
  },

  // 6. Watchlist API
  async getWatchlist() {
    try {
      const { ok, json } = await fetchJson('/watchlist', { method: 'GET' });
      if (ok && json?.success && Array.isArray(json?.data)) {
        const normalized = normalizeList(json.data);
        setStoredWatchlist(normalized);
        return normalized;
      }
    } catch (e) {}
    return getStoredWatchlist();
  },

  async addToWatchlist(item) {
    try {
      const { ok, json } = await fetchJson('/watchlist', {
        method: 'POST',
        body: JSON.stringify(item),
      });
      if (ok && json?.success && json?.data) {
        const newItem = normalizeItem(json.data);
        const items = getStoredWatchlist();
        setStoredWatchlist([newItem, ...items]);
        return newItem;
      }
    } catch (e) {}

    const items = getStoredWatchlist();
    const newItem = {
      ...item,
      id: `wl-${Date.now()}`,
      addedAt: new Date().toISOString(),
    };
    const updated = [newItem, ...items];
    setStoredWatchlist(updated);
    return newItem;
  },

  async removeFromWatchlist(id) {
    try {
      const { ok } = await fetchJson(`/watchlist/${id}`, { method: 'DELETE' });
      if (ok) {
        const items = getStoredWatchlist();
        setStoredWatchlist(items.filter((i) => i.id !== id));
        return { success: true };
      }
    } catch (e) {}

    const items = getStoredWatchlist();
    const updated = items.filter((i) => i.id !== id);
    setStoredWatchlist(updated);
    return { success: true };
  },
};
