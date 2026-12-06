/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as webpush from 'web-push';
import { querySolonTrack, SolonCaseRecord } from './solonService.ts';
import {
  PushStore,
  StoredPushSubscription,
  WatchedCaseRecord,
} from './pushStore.ts';

function cleanText(value?: string): string {
  return (value || '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/\u00a0/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeDecision(text?: string): string {
  const cleaned = cleanText(text);
  return cleaned && cleaned !== '-' ? cleaned : 'Δεν έχει εκδοθεί απόφαση (Εκκρεμεί)';
}

export function buildProgressSignature(records: SolonCaseRecord[]): {
  decision: string;
  hearingResult: string;
  signature: string;
  humanChangeSummary: string;
} {
  if (!records || records.length === 0) {
    return {
      decision: 'Δεν έχει εκδοθεί απόφαση (Εκκρεμεί)',
      hearingResult: '',
      signature: 'empty',
      humanChangeSummary: '',
    };
  }

  const first = records[0];
  const decision = normalizeDecision(first.decision);
  const hearingResult = cleanText(first.hearingResult);
  const pubs = Array.isArray(first.publications) ? first.publications : [];

  const pubSignatures = pubs.map((p) =>
    [
      cleanText(p.decisionNumberYear),
      cleanText(p.dispositiveType),
      cleanText(p.publicationDate),
      cleanText(p.result),
      cleanText(p.cleanDraftDate),
      cleanText(p.judgeSignDate),
      cleanText(p.presidentSignDate),
      cleanText(p.secretarySignDate),
      cleanText(p.archiveDate),
    ].join('|')
  );

  const signature = JSON.stringify({
    d: decision,
    h: hearingResult === '-' ? '' : hearingResult,
    p: pubSignatures,
  });

  // Build readable summary of current progress
  let summaryParts: string[] = [];
  if (decision !== 'Δεν έχει εκδοθεί απόφαση (Εκκρεμεί)') {
    summaryParts.push(`Απόφαση: ${decision}`);
  } else if (hearingResult && hearingResult !== '-') {
    summaryParts.push(`Συζήτηση: ${hearingResult}`);
  }

  if (pubs.length > 0) {
    const latestPub = pubs[0];
    const stageDetails: string[] = [];
    if (cleanText(latestPub.archiveDate) && cleanText(latestPub.archiveDate) !== '-') {
      stageDetails.push(`Αρχειοθέτηση: ${cleanText(latestPub.archiveDate)}`);
    } else if (cleanText(latestPub.secretarySignDate) && cleanText(latestPub.secretarySignDate) !== '-') {
      stageDetails.push(`Θεώρηση Γραμματέα: ${cleanText(latestPub.secretarySignDate)}`);
    } else if (cleanText(latestPub.presidentSignDate) && cleanText(latestPub.presidentSignDate) !== '-') {
      stageDetails.push(`Θεώρηση Προέδρου: ${cleanText(latestPub.presidentSignDate)}`);
    } else if (cleanText(latestPub.judgeSignDate) && cleanText(latestPub.judgeSignDate) !== '-') {
      stageDetails.push(`Θεώρηση Δικαστή: ${cleanText(latestPub.judgeSignDate)}`);
    } else if (cleanText(latestPub.cleanDraftDate) && cleanText(latestPub.cleanDraftDate) !== '-') {
      stageDetails.push(`Προς Καθαρογραφή: ${cleanText(latestPub.cleanDraftDate)}`);
    }
    if (stageDetails.length > 0) {
      summaryParts.push(stageDetails[0]);
    }
  }

  return {
    decision,
    hearingResult: hearingResult === '-' ? '' : hearingResult,
    signature,
    humanChangeSummary: summaryParts.join(' • ') || decision,
  };
}

function describeCaseChange(
  oldWatch: WatchedCaseRecord,
  newRecords: SolonCaseRecord[]
): string | null {
  const next = buildProgressSignature(newRecords);

  // If oldWatch has no stored signature yet (legacy sync), fallback to comparing decision/hearing
  if (!oldWatch.lastProgressSignature) {
    const oldDec = normalizeDecision(oldWatch.lastDecision);
    const oldHear = cleanText(oldWatch.lastHearingResult);
    if (next.decision !== oldDec && (!next.decision.includes('Εκκρεμεί') || oldDec.includes('Εκκρεμεί'))) {
      return `Νέα Απόφαση: ${next.decision}`;
    }
    if (next.hearingResult && next.hearingResult !== oldHear) {
      return `Αποτέλεσμα Συζήτησης: ${next.hearingResult}`;
    }
    return null;
  }

  if (next.signature === oldWatch.lastProgressSignature) {
    return null;
  }

  try {
    const prevParsed = JSON.parse(oldWatch.lastProgressSignature) as {
      d: string;
      h: string;
      p: string[];
    };

    if (next.decision !== prevParsed.d && !next.decision.includes('Εκκρεμεί')) {
      return `Εκδόθηκε Απόφαση: ${next.decision}`;
    }
    if (next.hearingResult && next.hearingResult !== prevParsed.h) {
      return `Αποτέλεσμα Συζήτησης: ${next.hearingResult}`;
    }
    if (JSON.stringify(next.signature) !== JSON.stringify(oldWatch.lastProgressSignature)) {
      return next.humanChangeSummary || 'Νέα εξέλιξη στην πορεία της υπόθεσης';
    }
  } catch {
    if (next.decision !== normalizeDecision(oldWatch.lastDecision)) {
      return `Εκδόθηκε Απόφαση: ${next.decision}`;
    }
  }

  return null;
}

export class PushNotificationManager {
  private store: PushStore;
  private vapidPublicKey = '';
  private vapidPrivateKey = '';
  private isRunningCheck = false;
  private lastNudgeTime = 0;
  private schedulerTimer: ReturnType<typeof setInterval> | null = null;
  private initPromise: Promise<void> | null = null;
  private ready = false;

  // Check due watches every 30 minutes (shortest user interval is 60 min; allows Neon free tier to scale to zero between checks)
  private static readonly CHECK_INTERVAL_MS = 30 * 60 * 1000;

  constructor(baseDir: string) {
    this.store = new PushStore(baseDir);
  }

  public isReady(): boolean {
    return this.ready;
  }

  public isPostgresConnected(): boolean {
    return this.store.isPostgres();
  }

  public getPublicKey(): string {
    return this.vapidPublicKey;
  }

  public ensureReady(): Promise<void> {
    if (this.ready) return Promise.resolve();
    return this.init();
  }

  public async init(): Promise<void> {
    if (this.ready) return;
    if (this.initPromise) return this.initPromise;

    this.initPromise = this.doInit().finally(() => {
      if (!this.ready) {
        this.initPromise = null;
      }
    });
    return this.initPromise;
  }

  private async doInit(): Promise<void> {
    await this.store.init();

    const envPub = process.env.VAPID_PUBLIC_KEY?.trim();
    const envPriv = process.env.VAPID_PRIVATE_KEY?.trim();

    if (envPub && envPriv) {
      this.vapidPublicKey = envPub;
      this.vapidPrivateKey = envPriv;
    } else {
      const saved = await this.store.getVapidKeys();
      if (saved) {
        this.vapidPublicKey = saved.publicKey;
        this.vapidPrivateKey = saved.privateKey;
      } else {
        const generated = webpush.generateVAPIDKeys();
        this.vapidPublicKey = generated.publicKey;
        this.vapidPrivateKey = generated.privateKey;
        await this.store.saveVapidKeys(generated);
        console.log('[PushManager] Generated new VAPID keys and persisted them to store.');
      }
    }

    const subject = process.env.VAPID_SUBJECT?.trim() || 'mailto:notifications@solon-track.app';
    webpush.setVapidDetails(subject, this.vapidPublicKey, this.vapidPrivateKey);
    this.ready = true;

    // Check due watches periodically while server is running
    if (!this.schedulerTimer) {
      this.schedulerTimer = setInterval(() => {
        this.runDueChecks().catch((err) => {
          console.error('[PushManager] Scheduled check error:', err);
        });
      }, PushNotificationManager.CHECK_INTERVAL_MS);
    }
  }

  public async syncDeviceAndCases(payload: {
    deviceId: string;
    subscription?: StoredPushSubscription | null;
    enabled: boolean;
    intervalMinutes: number;
    cases: Array<{
      caseId: string;
      courtOfficeOC: string;
      courtName: string;
      searchType: 'GAK' | 'EAK';
      number: string;
      year: string;
      records?: SolonCaseRecord[];
      lastCheckedAt?: string | number;
      notify?: boolean;
    }>;
  }): Promise<{ ok: boolean; syncedCount: number; storageMode: 'postgres' | 'file' }> {
    const deviceId = cleanText(payload.deviceId);
    if (!deviceId) {
      throw new Error('Missing deviceId');
    }

    const intervalMinutes = Math.max(15, Number(payload.intervalMinutes) || 1440);

    await this.store.upsertDevice({
      deviceId,
      subscription: payload.subscription ?? null,
      enabled: Boolean(payload.enabled),
      intervalMinutes,
      updatedAt: Date.now(),
    });

    const watchedList: WatchedCaseRecord[] = (payload.cases || [])
      .filter((c) => c && c.notify !== false && c.courtOfficeOC && c.number && c.year)
      .map((c) => {
        const records = Array.isArray(c.records) ? c.records : [];
        const sig = buildProgressSignature(records);
        const parsedCheckedAt =
          typeof c.lastCheckedAt === 'number'
            ? c.lastCheckedAt
            : c.lastCheckedAt
            ? Date.parse(c.lastCheckedAt) || Date.now()
            : Date.now();

        return {
          deviceId,
          caseId: c.caseId,
          courtOfficeOC: String(c.courtOfficeOC),
          courtName: c.courtName || `Δικαστήριο #${c.courtOfficeOC}`,
          searchType: c.searchType === 'EAK' ? 'EAK' : 'GAK',
          number: String(c.number).trim(),
          year: String(c.year).trim(),
          lastDecision: sig.decision,
          lastHearingResult: sig.hearingResult,
          lastProgressSignature: records.length > 0 ? sig.signature : '',
          lastCheckedAt: parsedCheckedAt,
          notify: true,
        };
      });

    await this.store.syncDeviceWatches(deviceId, watchedList);

    return {
      ok: true,
      syncedCount: watchedList.length,
      storageMode: this.store.isPostgres() ? 'postgres' : 'file',
    };
  }

  public async sendPushToSubscription(
    deviceId: string,
    subscription: StoredPushSubscription,
    data: {
      title: string;
      body: string;
      tag?: string;
      caseId?: string;
      url?: string;
    }
  ): Promise<boolean> {
    try {
      await webpush.sendNotification(
        subscription as webpush.PushSubscription,
        JSON.stringify({
          title: data.title,
          body: data.body,
          tag: data.tag || 'solon-track-update',
          caseId: data.caseId || '',
          url: data.url || '/',
        }),
        { TTL: 86400 }
      );
      return true;
    } catch (err: any) {
      const status = err?.statusCode;
      if (status === 404 || status === 410) {
        console.warn(`[PushManager] Subscription expired (${status}) for device ${deviceId}, removing.`);
        await this.store.clearDeviceSubscription(deviceId);
      } else {
        console.error(`[PushManager] Error sending push to device ${deviceId}:`, err?.message || err);
      }
      return false;
    }
  }

  public async sendTestPush(
    deviceId: string,
    providedSubscription?: StoredPushSubscription | null
  ): Promise<{ sent: boolean; reason?: string }> {
    let sub = providedSubscription || null;
    if (!sub && deviceId) {
      const device = await this.store.getDevice(deviceId);
      sub = device?.subscription || null;
    }

    if (!sub) {
      return {
        sent: false,
        reason: 'Δεν βρέθηκε ενεργή εγγραφή Push για τη συσκευή σας.',
      };
    }

    if (deviceId && providedSubscription) {
      const existing = await this.store.getDevice(deviceId);
      await this.store.upsertDevice({
        deviceId,
        subscription: providedSubscription,
        enabled: existing?.enabled ?? true,
        intervalMinutes: existing?.intervalMinutes ?? 1440,
        updatedAt: Date.now(),
      });
    }

    const ok = await this.sendPushToSubscription(deviceId, sub, {
      title: '⚖️ ΣΟΛΩΝ Track: Δοκιμή Push Ειδοποίησης',
      body: 'Οι ειδοποιήσεις παρασκηνίου λειτουργούν! Θα ενημερώνεστε αυτόματα ακόμη και με κλειστή την εφαρμογή.',
      tag: 'solon-test-push',
      url: '/',
    });

    return ok
      ? { sent: true }
      : { sent: false, reason: 'Αποτυχία αποστολής από τον Push διακομιστή (δοκιμάστε επανενεργοποίηση).' };
  }

  public async consumeDeviceUpdates(deviceId: string) {
    if (!deviceId) return [];
    return this.store.consumePendingUpdates(deviceId);
  }

  public nudgeBackgroundChecks(): void {
    const now = Date.now();
    // Avoid waking Neon DB more often than every 30 minutes from /api/health
    if (now - this.lastNudgeTime < PushNotificationManager.CHECK_INTERVAL_MS) return;
    this.lastNudgeTime = now;

    this.ensureReady()
      .then(() => this.runDueChecks())
      .catch((err) => {
        console.error('[PushManager] Background nudge error:', err);
      });
  }

  public async runDueChecks(forceAll = false): Promise<{
    checked: number;
    notified: number;
    skipped: boolean;
  }> {
    if (this.isRunningCheck) {
      return { checked: 0, notified: 0, skipped: true };
    }

    await this.ensureReady();
    this.isRunningCheck = true;
    let checkedCount = 0;
    let notifiedCount = 0;

    try {
      const rows = await this.store.getActiveWatchesWithDevices();
      const now = Date.now();

      // Cache Solon queries within this run to avoid querying the exact same case multiple times
      const queryCache = new Map<
        string,
        Awaited<ReturnType<typeof querySolonTrack>>
      >();

      for (const { device, watch } of rows) {
        if (!device.subscription) continue;

        const intervalMs = Math.max(15, device.intervalMinutes || 1440) * 60 * 1000;
        const isDue = forceAll || now - (watch.lastCheckedAt || 0) >= intervalMs;
        if (!isDue) continue;

        const cacheKey = `${watch.courtOfficeOC}-${watch.searchType}-${watch.number}-${watch.year}`;
        let solonRes = queryCache.get(cacheKey);
        if (!solonRes) {
          try {
            solonRes = await querySolonTrack({
              courtOfficeOC: watch.courtOfficeOC,
              courtName: watch.courtName,
              searchType: watch.searchType,
              number: watch.number,
              year: watch.year,
            });
            queryCache.set(cacheKey, solonRes);
          } catch (err) {
            console.error('[PushManager] Solon query error for', cacheKey, err);
            continue;
          }
          // Polite pause between Solon portal requests
          await new Promise((r) => setTimeout(r, 400));
        }

        if (!solonRes.success || solonRes.records.length === 0) {
          continue;
        }

        checkedCount++;
        const nextSig = buildProgressSignature(solonRes.records);
        const changeDescription = describeCaseChange(watch, solonRes.records);

        if (changeDescription) {
          const gakLabel = solonRes.records[0]?.gak || `${watch.number}/${watch.year}`;
          const sent = await this.sendPushToSubscription(device.deviceId, device.subscription, {
            title: '⚖️ ΣΟΛΩΝ: Εξέλιξη Υπόθεσης!',
            body: `${watch.courtName} (${watch.searchType}: ${gakLabel}) — ${changeDescription}`,
            tag: `solon-case-${watch.caseId}`,
            caseId: watch.caseId,
            url: '/',
          });

          if (sent) {
            notifiedCount++;
          }

          await this.store.addPendingUpdate({
            id: `upd-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
            deviceId: device.deviceId,
            caseId: watch.caseId,
            timestamp: new Date().toISOString(),
            courtName: watch.courtName,
            gak: gakLabel,
            oldSummary: watch.lastDecision,
            newSummary: changeDescription,
            records: solonRes.records,
          });
        }

        await this.store.updateWatchState(device.deviceId, watch.caseId, {
          lastDecision: nextSig.decision,
          lastHearingResult: nextSig.hearingResult,
          lastProgressSignature: nextSig.signature,
          lastCheckedAt: now,
        });
      }
    } finally {
      this.isRunningCheck = false;
    }

    if (checkedCount > 0 || notifiedCount > 0) {
      console.log(`[PushManager] Cycle completed: checked=${checkedCount}, notified=${notifiedCount}`);
    }

    return { checked: checkedCount, notified: notifiedCount, skipped: false };
  }
}
