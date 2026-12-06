/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'node:fs';
import path from 'node:path';
import { Pool } from 'pg';
import type { SolonCaseRecord } from './solonService.ts';

export interface StoredPushSubscription {
  endpoint: string;
  expirationTime?: number | null;
  keys: {
    p256dh: string;
    auth: string;
  };
}

export interface DeviceRecord {
  deviceId: string;
  subscription: StoredPushSubscription | null;
  enabled: boolean;
  intervalMinutes: number;
  updatedAt: number;
}

export interface WatchedCaseRecord {
  deviceId: string;
  caseId: string;
  courtOfficeOC: string;
  courtName: string;
  searchType: 'GAK' | 'EAK';
  number: string;
  year: string;
  lastDecision: string;
  lastHearingResult: string;
  lastProgressSignature: string;
  lastCheckedAt: number;
  notify: boolean;
}

export interface PendingCaseUpdate {
  id: string;
  deviceId: string;
  caseId: string;
  timestamp: string;
  courtName: string;
  gak: string;
  oldSummary: string;
  newSummary: string;
  records: SolonCaseRecord[];
}

interface JsonStoreData {
  vapidKeys: { publicKey: string; privateKey: string } | null;
  devices: Record<string, DeviceRecord>;
  watches: Record<string, WatchedCaseRecord>; // key: `${deviceId}::${caseId}`
  updates: PendingCaseUpdate[];
}

export class PushStore {
  private pool: Pool | null = null;
  private jsonPath: string;
  private cache: JsonStoreData = {
    vapidKeys: null,
    devices: {},
    watches: {},
    updates: [],
  };
  private initialized = false;

  constructor(baseDir: string) {
    this.jsonPath = path.resolve(baseDir, 'data/push-store.json');
  }

  public isPostgres(): boolean {
    return this.pool !== null;
  }

  public async init(): Promise<void> {
    if (this.initialized) return;

    const databaseUrl = process.env.DATABASE_URL?.trim();
    if (databaseUrl) {
      try {
        const isLocal =
          databaseUrl.includes('localhost') || databaseUrl.includes('127.0.0.1');
        this.pool = new Pool({
          connectionString: databaseUrl,
          ssl: isLocal ? false : { rejectUnauthorized: false },
          max: 5,
          idleTimeoutMillis: 15000,
          connectionTimeoutMillis: 10000,
          keepAlive: true,
        });

        // Prevent unhandled 'error' events from crashing Node.js when Neon scales to zero or resets idle connections
        this.pool.on('error', (err) => {
          console.error('[PushStore] Idle PostgreSQL client error (handled):', err?.message || err);
        });

        await this.pool.query(`
          CREATE TABLE IF NOT EXISTS solon_app_settings (
            key TEXT PRIMARY KEY,
            value JSONB NOT NULL,
            updated_at BIGINT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS solon_devices (
            device_id TEXT PRIMARY KEY,
            subscription JSONB,
            enabled BOOLEAN NOT NULL DEFAULT FALSE,
            interval_minutes INTEGER NOT NULL DEFAULT 1440,
            updated_at BIGINT NOT NULL
          );

          CREATE TABLE IF NOT EXISTS solon_watches (
            device_id TEXT NOT NULL,
            case_id TEXT NOT NULL,
            court_office_oc TEXT NOT NULL,
            court_name TEXT NOT NULL,
            search_type TEXT NOT NULL,
            case_number TEXT NOT NULL,
            case_year TEXT NOT NULL,
            last_decision TEXT NOT NULL DEFAULT '',
            last_hearing_result TEXT NOT NULL DEFAULT '',
            last_progress_signature TEXT NOT NULL DEFAULT '',
            last_checked_at BIGINT NOT NULL DEFAULT 0,
            notify BOOLEAN NOT NULL DEFAULT TRUE,
            PRIMARY KEY (device_id, case_id)
          );

          CREATE TABLE IF NOT EXISTS solon_pending_updates (
            id TEXT PRIMARY KEY,
            device_id TEXT NOT NULL,
            case_id TEXT NOT NULL,
            timestamp TEXT NOT NULL,
            court_name TEXT NOT NULL,
            gak TEXT NOT NULL,
            old_summary TEXT NOT NULL,
            new_summary TEXT NOT NULL,
            records JSONB NOT NULL
          );
        `);

        console.log('[PushStore] Connected to PostgreSQL database successfully.');
        this.initialized = true;
        return;
      } catch (err) {
        console.error('[PushStore] Failed to connect to PostgreSQL, falling back to local file store:', err);
        if (this.pool) {
          await this.pool.end().catch(() => {});
        }
        this.pool = null;
      }
    }

    // Fallback to local JSON store
    try {
      const dir = path.dirname(this.jsonPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      if (fs.existsSync(this.jsonPath)) {
        const raw = fs.readFileSync(this.jsonPath, 'utf-8');
        const parsed = JSON.parse(raw);
        this.cache = {
          vapidKeys: parsed.vapidKeys || null,
          devices: parsed.devices || {},
          watches: parsed.watches || {},
          updates: Array.isArray(parsed.updates) ? parsed.updates : [],
        };
      } else {
        this.saveJson();
      }
      console.log('[PushStore] Using local JSON store at', this.jsonPath);
    } catch (err) {
      console.error('[PushStore] Failed to initialize JSON store:', err);
    }

    this.initialized = true;
  }

  private saveJson(): void {
    try {
      const dir = path.dirname(this.jsonPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.jsonPath, JSON.stringify(this.cache, null, 2), 'utf-8');
    } catch (err) {
      console.error('[PushStore] Failed to save JSON store:', err);
    }
  }

  public async getVapidKeys(): Promise<{ publicKey: string; privateKey: string } | null> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT value FROM solon_app_settings WHERE key = $1',
        ['vapid_keys']
      );
      if (res.rows[0]?.value?.publicKey && res.rows[0]?.value?.privateKey) {
        return res.rows[0].value;
      }
      return null;
    }
    return this.cache.vapidKeys;
  }

  public async saveVapidKeys(keys: { publicKey: string; privateKey: string }): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO solon_app_settings (key, value, updated_at)
         VALUES ($1, $2::jsonb, $3)
         ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = EXCLUDED.updated_at`,
        ['vapid_keys', JSON.stringify(keys), Date.now()]
      );
      return;
    }
    this.cache.vapidKeys = keys;
    this.saveJson();
  }

  public async getDevice(deviceId: string): Promise<DeviceRecord | null> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM solon_devices WHERE device_id = $1',
        [deviceId]
      );
      if (!res.rows[0]) return null;
      const row = res.rows[0];
      return {
        deviceId: row.device_id,
        subscription: row.subscription || null,
        enabled: Boolean(row.enabled),
        intervalMinutes: Number(row.interval_minutes) || 1440,
        updatedAt: Number(row.updated_at) || Date.now(),
      };
    }
    return this.cache.devices[deviceId] || null;
  }

  public async upsertDevice(device: DeviceRecord): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO solon_devices (device_id, subscription, enabled, interval_minutes, updated_at)
         VALUES ($1, $2::jsonb, $3, $4, $5)
         ON CONFLICT (device_id) DO UPDATE SET
           subscription = COALESCE(EXCLUDED.subscription, solon_devices.subscription),
           enabled = EXCLUDED.enabled,
           interval_minutes = EXCLUDED.interval_minutes,
           updated_at = EXCLUDED.updated_at`,
        [
          device.deviceId,
          device.subscription ? JSON.stringify(device.subscription) : null,
          device.enabled,
          device.intervalMinutes,
          device.updatedAt,
        ]
      );
      return;
    }
    const existing = this.cache.devices[device.deviceId];
    this.cache.devices[device.deviceId] = {
      ...device,
      subscription: device.subscription ?? existing?.subscription ?? null,
    };
    this.saveJson();
  }

  public async clearDeviceSubscription(deviceId: string): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        'UPDATE solon_devices SET subscription = NULL, enabled = FALSE WHERE device_id = $1',
        [deviceId]
      );
      return;
    }
    if (this.cache.devices[deviceId]) {
      this.cache.devices[deviceId].subscription = null;
      this.cache.devices[deviceId].enabled = false;
      this.saveJson();
    }
  }

  public async syncDeviceWatches(
    deviceId: string,
    watches: WatchedCaseRecord[]
  ): Promise<void> {
    if (this.pool) {
      const client = await this.pool.connect();
      try {
        await client.query('BEGIN');
        const existingRes = await client.query(
          'SELECT case_id, last_checked_at, last_decision, last_hearing_result, last_progress_signature FROM solon_watches WHERE device_id = $1',
          [deviceId]
        );
        const existingMap = new Map<string, any>();
        for (const r of existingRes.rows) {
          existingMap.set(r.case_id, r);
        }

        const keepIds = watches.map((w) => w.caseId);
        if (keepIds.length === 0) {
          await client.query('DELETE FROM solon_watches WHERE device_id = $1', [deviceId]);
        } else {
          await client.query(
            'DELETE FROM solon_watches WHERE device_id = $1 AND NOT (case_id = ANY($2::text[]))',
            [deviceId, keepIds]
          );
        }

        for (const w of watches) {
          const prev = existingMap.get(w.caseId);
          // Preserve newer server-side signature/lastCheckedAt if client synced older info
          const lastCheckedAt = Math.max(Number(prev?.last_checked_at || 0), w.lastCheckedAt || 0);
          const useServerState = prev && Number(prev.last_checked_at || 0) > (w.lastCheckedAt || 0);

          await client.query(
            `INSERT INTO solon_watches (
              device_id, case_id, court_office_oc, court_name, search_type,
              case_number, case_year, last_decision, last_hearing_result,
              last_progress_signature, last_checked_at, notify
            ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
            ON CONFLICT (device_id, case_id) DO UPDATE SET
              court_office_oc = EXCLUDED.court_office_oc,
              court_name = EXCLUDED.court_name,
              search_type = EXCLUDED.search_type,
              case_number = EXCLUDED.case_number,
              case_year = EXCLUDED.case_year,
              last_decision = EXCLUDED.last_decision,
              last_hearing_result = EXCLUDED.last_hearing_result,
              last_progress_signature = EXCLUDED.last_progress_signature,
              last_checked_at = EXCLUDED.last_checked_at,
              notify = EXCLUDED.notify`,
            [
              deviceId,
              w.caseId,
              w.courtOfficeOC,
              w.courtName,
              w.searchType,
              w.number,
              w.year,
              useServerState ? prev.last_decision : w.lastDecision,
              useServerState ? prev.last_hearing_result : w.lastHearingResult,
              useServerState ? prev.last_progress_signature : w.lastProgressSignature,
              lastCheckedAt,
              w.notify,
            ]
          );
        }

        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK').catch(() => {});
        throw err;
      } finally {
        client.release();
      }
      return;
    }

    // JSON store sync
    const keepKeys = new Set(watches.map((w) => `${deviceId}::${w.caseId}`));
    for (const key of Object.keys(this.cache.watches)) {
      if (key.startsWith(`${deviceId}::`) && !keepKeys.has(key)) {
        delete this.cache.watches[key];
      }
    }

    for (const w of watches) {
      const key = `${deviceId}::${w.caseId}`;
      const prev = this.cache.watches[key];
      const useServerState = prev && prev.lastCheckedAt > (w.lastCheckedAt || 0);
      this.cache.watches[key] = {
        ...w,
        lastDecision: useServerState ? prev.lastDecision : w.lastDecision,
        lastHearingResult: useServerState ? prev.lastHearingResult : w.lastHearingResult,
        lastProgressSignature: useServerState ? prev.lastProgressSignature : w.lastProgressSignature,
        lastCheckedAt: Math.max(prev?.lastCheckedAt || 0, w.lastCheckedAt || 0),
      };
    }

    this.saveJson();
  }

  public async getActiveWatchesWithDevices(): Promise<
    Array<{ device: DeviceRecord; watch: WatchedCaseRecord }>
  > {
    if (this.pool) {
      const res = await this.pool.query(`
        SELECT
          d.device_id, d.subscription, d.enabled, d.interval_minutes, d.updated_at,
          w.case_id, w.court_office_oc, w.court_name, w.search_type,
          w.case_number, w.case_year, w.last_decision, w.last_hearing_result,
          w.last_progress_signature, w.last_checked_at, w.notify
        FROM solon_watches w
        INNER JOIN solon_devices d ON d.device_id = w.device_id
        WHERE d.enabled = TRUE
          AND d.subscription IS NOT NULL
          AND w.notify = TRUE
      `);

      return res.rows.map((r) => ({
        device: {
          deviceId: r.device_id,
          subscription: r.subscription,
          enabled: Boolean(r.enabled),
          intervalMinutes: Number(r.interval_minutes) || 1440,
          updatedAt: Number(r.updated_at) || 0,
        },
        watch: {
          deviceId: r.device_id,
          caseId: r.case_id,
          courtOfficeOC: r.court_office_oc,
          courtName: r.court_name,
          searchType: r.search_type === 'EAK' ? 'EAK' : 'GAK',
          number: r.case_number,
          year: r.case_year,
          lastDecision: r.last_decision || '',
          lastHearingResult: r.last_hearing_result || '',
          lastProgressSignature: r.last_progress_signature || '',
          lastCheckedAt: Number(r.last_checked_at) || 0,
          notify: Boolean(r.notify),
        },
      }));
    }

    const result: Array<{ device: DeviceRecord; watch: WatchedCaseRecord }> = [];
    for (const w of Object.values(this.cache.watches)) {
      if (!w.notify) continue;
      const d = this.cache.devices[w.deviceId];
      if (!d || !d.enabled || !d.subscription) continue;
      result.push({ device: d, watch: w });
    }
    return result;
  }

  public async updateWatchState(
    deviceId: string,
    caseId: string,
    updates: {
      lastDecision: string;
      lastHearingResult: string;
      lastProgressSignature: string;
      lastCheckedAt: number;
    }
  ): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        `UPDATE solon_watches
         SET last_decision = $3,
             last_hearing_result = $4,
             last_progress_signature = $5,
             last_checked_at = $6
         WHERE device_id = $1 AND case_id = $2`,
        [
          deviceId,
          caseId,
          updates.lastDecision,
          updates.lastHearingResult,
          updates.lastProgressSignature,
          updates.lastCheckedAt,
        ]
      );
      return;
    }

    const key = `${deviceId}::${caseId}`;
    if (this.cache.watches[key]) {
      this.cache.watches[key] = {
        ...this.cache.watches[key],
        ...updates,
      };
      this.saveJson();
    }
  }

  public async addPendingUpdate(update: PendingCaseUpdate): Promise<void> {
    if (this.pool) {
      await this.pool.query(
        `INSERT INTO solon_pending_updates (
          id, device_id, case_id, timestamp, court_name, gak, old_summary, new_summary, records
        ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb)
        ON CONFLICT (id) DO NOTHING`,
        [
          update.id,
          update.deviceId,
          update.caseId,
          update.timestamp,
          update.courtName,
          update.gak,
          update.oldSummary,
          update.newSummary,
          JSON.stringify(update.records),
        ]
      );
      return;
    }

    this.cache.updates.push(update);
    if (this.cache.updates.length > 200) {
      this.cache.updates = this.cache.updates.slice(-200);
    }
    this.saveJson();
  }

  public async consumePendingUpdates(deviceId: string): Promise<PendingCaseUpdate[]> {
    if (this.pool) {
      const res = await this.pool.query(
        'SELECT * FROM solon_pending_updates WHERE device_id = $1 ORDER BY timestamp ASC',
        [deviceId]
      );
      if (res.rows.length > 0) {
        await this.pool.query('DELETE FROM solon_pending_updates WHERE device_id = $1', [deviceId]);
      }
      return res.rows.map((r) => ({
        id: r.id,
        deviceId: r.device_id,
        caseId: r.case_id,
        timestamp: r.timestamp,
        courtName: r.court_name,
        gak: r.gak,
        oldSummary: r.old_summary,
        newSummary: r.new_summary,
        records: r.records || [],
      }));
    }

    const matching = this.cache.updates.filter((u) => u.deviceId === deviceId);
    if (matching.length > 0) {
      this.cache.updates = this.cache.updates.filter((u) => u.deviceId !== deviceId);
      this.saveJson();
    }
    return matching;
  }
}
