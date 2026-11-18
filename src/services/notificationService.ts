/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SolonCaseRecord, SolonQuery } from '../solonService.ts';

export interface SyncableCaseItem {
  id: string;
  courtOfficeOC: string;
  courtName: string;
  query: SolonQuery;
  records: SolonCaseRecord[];
  lastCheckedAt: string;
  notify?: boolean;
}

export interface ServerPushStatus {
  supported: boolean;
  subscribed: boolean;
  permission: NotificationPermission | 'unsupported';
  dbConnected: boolean;
  storageMode: 'postgres' | 'file' | 'unknown';
}

export interface BackgroundCaseUpdate {
  id: string;
  caseId: string;
  timestamp: string;
  courtName: string;
  gak: string;
  oldSummary: string;
  newSummary: string;
  records: SolonCaseRecord[];
}

const DEVICE_ID_KEY = 'solon_device_id';

function getOrCreateDeviceId(): string {
  if (typeof window === 'undefined') return '';
  try {
    let id = localStorage.getItem(DEVICE_ID_KEY);
    if (!id) {
      id =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `dev-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
      localStorage.setItem(DEVICE_ID_KEY, id);
    }
    return id;
  } catch {
    return `dev-${Date.now()}`;
  }
}

function urlBase64ToUint8Array(base64String: string): Uint8Array {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const rawData = window.atob(base64);
  const outputArray = new Uint8Array(rawData.length);
  for (let i = 0; i < rawData.length; ++i) {
    outputArray[i] = rawData.charCodeAt(i);
  }
  return outputArray;
}

// Audio chime using Web Audio API (offline, zero external asset dependency)
function playNotificationChime() {
  try {
    const AudioContextClass = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContextClass) return;
    const ctx = new AudioContextClass();

    const now = ctx.currentTime;

    const osc1 = ctx.createOscillator();
    const gain1 = ctx.createGain();
    osc1.type = 'sine';
    osc1.frequency.setValueAtTime(659.25, now); // E5
    gain1.gain.setValueAtTime(0.12, now);
    gain1.gain.exponentialRampToValueAtTime(0.001, now + 0.35);
    osc1.connect(gain1);
    gain1.connect(ctx.destination);
    osc1.start(now);
    osc1.stop(now + 0.35);

    const osc2 = ctx.createOscillator();
    const gain2 = ctx.createGain();
    osc2.type = 'sine';
    osc2.frequency.setValueAtTime(880.0, now + 0.12); // A5
    gain2.gain.setValueAtTime(0.15, now + 0.12);
    gain2.gain.exponentialRampToValueAtTime(0.001, now + 0.55);
    osc2.connect(gain2);
    gain2.connect(ctx.destination);
    osc2.start(now + 0.12);
    osc2.stop(now + 0.55);
  } catch {
    // Audio context may require user interaction first
  }
}

async function fetchVapidInfo(): Promise<{
  publicKey: string;
  dbConnected: boolean;
  storageMode: 'postgres' | 'file';
} | null> {
  try {
    const res = await fetch('/api/push/vapid-public-key');
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

export const notificationService = {
  getDeviceId(): string {
    return getOrCreateDeviceId();
  },

  isSupported(): boolean {
    return typeof window !== 'undefined' && 'Notification' in window;
  },

  isPushSupported(): boolean {
    return (
      typeof window !== 'undefined' &&
      'Notification' in window &&
      'serviceWorker' in navigator &&
      'PushManager' in window
    );
  },

  getPermission(): NotificationPermission | 'unsupported' {
    if (!this.isSupported()) return 'unsupported';
    return Notification.permission;
  },

  async requestPermission(): Promise<boolean> {
    if (!this.isSupported()) return false;
    try {
      const permission = await Notification.requestPermission();
      return permission === 'granted';
    } catch (e) {
      console.error('Error requesting notification permission:', e);
      return false;
    }
  },

  async getExistingPushSubscription(): Promise<PushSubscription | null> {
    if (!this.isPushSupported()) return null;
    try {
      const reg = await navigator.serviceWorker.ready;
      return await reg.pushManager.getSubscription();
    } catch {
      return null;
    }
  },

  async getPushStatus(): Promise<ServerPushStatus> {
    const permission = this.getPermission();
    const supported = this.isPushSupported();
    const [existingSub, vapidInfo] = await Promise.all([
      this.getExistingPushSubscription(),
      fetchVapidInfo(),
    ]);

    return {
      supported,
      subscribed: Boolean(existingSub),
      permission,
      dbConnected: Boolean(vapidInfo?.dbConnected),
      storageMode: vapidInfo?.storageMode || 'unknown',
    };
  },

  async subscribeToPush(): Promise<PushSubscription | null> {
    if (!this.isPushSupported()) return null;

    if (Notification.permission !== 'granted') {
      const granted = await this.requestPermission();
      if (!granted) return null;
    }

    try {
      const reg = await navigator.serviceWorker.ready;
      const existing = await reg.pushManager.getSubscription();
      const vapidInfo = await fetchVapidInfo();
      if (!vapidInfo?.publicKey) {
        return existing;
      }

      const appServerKey = urlBase64ToUint8Array(vapidInfo.publicKey);

      if (existing) {
        const existingKeyBuf = existing.options?.applicationServerKey;
        if (existingKeyBuf) {
          const existingBytes = new Uint8Array(existingKeyBuf);
          const keysMatch =
            existingBytes.length === appServerKey.length &&
            existingBytes.every((b, idx) => b === appServerKey[idx]);
          if (keysMatch) {
            return existing;
          }
          // Server VAPID keys changed (e.g., fresh DB or new env keys) — rotate subscription
          await existing.unsubscribe().catch(() => {});
        } else {
          return existing;
        }
      }

      return await reg.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: appServerKey as unknown as BufferSource,
      });
    } catch (err) {
      console.error('Failed to subscribe to Web Push:', err);
      return null;
    }
  },

  async syncWithServer(options: {
    enabled: boolean;
    intervalMinutes: number;
    savedCases: SyncableCaseItem[];
    forceSubscribe?: boolean;
  }): Promise<{ ok: boolean; syncedCount: number; subscribed: boolean; storageMode?: string }> {
    const deviceId = getOrCreateDeviceId();
    if (!deviceId) return { ok: false, syncedCount: 0, subscribed: false };

    let sub: PushSubscription | null = null;
    if (options.forceSubscribe) {
      sub = await this.subscribeToPush();
    } else if (this.getPermission() === 'granted') {
      sub = await this.getExistingPushSubscription();
      if (!sub && options.enabled) {
        sub = await this.subscribeToPush();
      }
    }

    try {
      // Only send non-personal case identifiers needed for checking Solon progress (never send user notes)
      const casesPayload = (options.savedCases || []).map((item) => ({
        caseId: item.id,
        courtOfficeOC: item.courtOfficeOC,
        courtName: item.courtName,
        searchType: item.query.searchType,
        number: item.query.number,
        year: item.query.year,
        records: item.records || [],
        lastCheckedAt: item.lastCheckedAt,
        notify: item.notify !== false,
      }));

      const res = await fetch('/api/push/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          deviceId,
          subscription: sub ? sub.toJSON() : null,
          enabled: options.enabled,
          intervalMinutes: options.intervalMinutes,
          cases: casesPayload,
        }),
      });

      if (!res.ok) {
        return { ok: false, syncedCount: 0, subscribed: Boolean(sub) };
      }

      const data = await res.json();
      return {
        ok: Boolean(data.ok),
        syncedCount: Number(data.syncedCount) || 0,
        subscribed: Boolean(sub),
        storageMode: data.storageMode,
      };
    } catch (err) {
      console.error('Failed to sync push config with server:', err);
      return { ok: false, syncedCount: 0, subscribed: Boolean(sub) };
    }
  },

  async fetchPendingUpdates(): Promise<BackgroundCaseUpdate[]> {
    const deviceId = getOrCreateDeviceId();
    if (!deviceId) return [];
    try {
      const res = await fetch(`/api/push/updates?deviceId=${encodeURIComponent(deviceId)}`);
      if (!res.ok) return [];
      const data = await res.json();
      return Array.isArray(data.updates) ? data.updates : [];
    } catch {
      return [];
    }
  },

  async notifyCaseChange(options: {
    courtName: string;
    gak: string;
    newDecision: string;
    oldDecision?: string;
    caseId: string;
  }): Promise<boolean> {
    playNotificationChime();

    const title = '⚖️ ΣΟΛΩΝ: Έκδοση / Αλλαγή Απόφασης!';
    const body = `${options.courtName} (ΓΑΚ: ${options.gak}): ${options.newDecision}`;

    if (!this.isSupported() || Notification.permission !== 'granted') {
      return false;
    }

    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        if (registration && registration.showNotification) {
          const swOptions: any = {
            body,
            icon: '/icon-192.png',
            badge: '/icon-192.png',
            vibrate: [200, 100, 200, 100, 200],
            tag: `solon-case-${options.caseId}`,
            data: {
              url: window.location.href,
              caseId: options.caseId,
              timestamp: Date.now(),
            },
          };
          await registration.showNotification(title, swOptions);
          return true;
        }
      }

      new Notification(title, {
        body,
        icon: '/icon-192.png',
      });
      return true;
    } catch (err) {
      console.error('Failed to trigger notification:', err);
      return false;
    }
  },

  async sendTestNotification(): Promise<{ sent: boolean; mode: 'push' | 'local' | 'denied'; reason?: string }> {
    const perm = await this.requestPermission();
    if (!perm) {
      return { sent: false, mode: 'denied', reason: 'Δεν δόθηκε άδεια ειδοποιήσεων.' };
    }

    playNotificationChime();

    // Prefer true end-to-end Server Push so the user verifies background delivery
    const sub = await this.subscribeToPush();
    const deviceId = getOrCreateDeviceId();

    if (sub) {
      try {
        const res = await fetch('/api/push/test', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            deviceId,
            subscription: sub.toJSON(),
          }),
        });
        const data = await res.json();
        if (data.sent) {
          return { sent: true, mode: 'push' };
        }
      } catch (err) {
        console.warn('Server test push failed, falling back to local notification:', err);
      }
    }

    // Fallback to local ServiceWorker notification
    const title = '⚖️ ΣΟΛΩΝ Track: Δοκιμαστική Ειδοποίηση';
    const body =
      'Οι τοπικές ειδοποιήσεις λειτουργούν! Για ειδοποιήσεις με κλειστή εφαρμογή, ενεργοποιήστε το Push.';

    try {
      if ('serviceWorker' in navigator) {
        const registration = await navigator.serviceWorker.ready;
        if (registration && registration.showNotification) {
          await registration.showNotification(title, {
            body,
            icon: '/icon-192.png',
            badge: '/icon-192.png',
            vibrate: [200, 100, 200],
            tag: 'solon-test-notification',
          } as any);
          return { sent: true, mode: 'local' };
        }
      }

      new Notification(title, {
        body,
        icon: '/icon-192.png',
      });
      return { sent: true, mode: 'local' };
    } catch (err: any) {
      return { sent: false, mode: 'denied', reason: err?.message || 'Αποτυχία ειδοποίησης' };
    }
  },
};
