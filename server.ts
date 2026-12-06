/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express from 'express';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { querySolonTrack } from './src/solonService.ts';
import { PushNotificationManager } from './src/pushService.ts';
import {
  initCriminalDockets,
  getCriminalCourts,
  getCriminalDocketsList,
  getCriminalHearings,
  getCriminalDocketLines,
  getCriminalDefendants,
} from './src/criminalDocketService.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

async function startServer() {
  const app = express();
  const port = process.env.PORT || 3000;
  const isProd = process.env.NODE_ENV === 'production';

  const pushManager = new PushNotificationManager(__dirname);
  // Start DB/VAPID initialization in background so Express binds port immediately on cold starts
  pushManager.init().catch((err) => {
    console.error('[Server] Initial PushManager setup error (will retry on demand):', err);
  });

  app.use(express.json({ limit: '1mb' }));

  // CORS support for external PWA scanners (like pwabuilder.com)
  app.use((req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
    if (req.method === 'OPTIONS') {
      return res.sendStatus(200);
    }
    next();
  });

  // Explicit PWA manifest routing with standard MIME type and CORS
  app.get(['/manifest.json', '/manifest.webmanifest'], (req, res) => {
    res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    const jsonPath = path.resolve(__dirname, 'public/manifest.json');
    if (fs.existsSync(jsonPath)) {
      return res.sendFile(jsonPath);
    }
    res.sendFile(path.resolve(__dirname, 'public/manifest.webmanifest'));
  });

  // Explicit API manifest endpoint returning application/json for external generators
  app.get('/api/manifest', (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache');
    const jsonPath = path.resolve(__dirname, 'public/manifest.json');
    if (fs.existsSync(jsonPath)) {
      return res.sendFile(jsonPath);
    }
    res.sendFile(path.resolve(__dirname, 'public/manifest.webmanifest'));
  });

  // Explicit Digital Asset Links routing for Android TWA (removes top URL bar)
  app.get('/.well-known/assetlinks.json', (req, res) => {
    res.setHeader('Content-Type', 'application/json; charset=utf-8');
    res.setHeader('Access-Control-Allow-Origin', '*');
    const assetlinksPath = path.resolve(__dirname, 'public/.well-known/assetlinks.json');
    if (fs.existsSync(assetlinksPath)) {
      return res.sendFile(assetlinksPath);
    }
    res.json([]);
  });

  // Explicit Service Worker routing with standard headers
  app.get('/sw.js', (req, res) => {
    res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
    res.setHeader('Service-Worker-Allowed', '/');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
    res.sendFile(path.resolve(__dirname, 'public/sw.js'));
  });

  // Explicit download of project source ZIP
  app.get('/solon-track-source.zip', (req, res) => {
    const zipPath = path.resolve(__dirname, 'public/solon-track-source.zip');
    if (fs.existsSync(zipPath)) {
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="solon-track-source.zip"');
      return res.sendFile(zipPath);
    }
    res.sendStatus(404);
  });

  // Explicit Icon routing for mobile launchers, PWA crawlers, and browsers
  app.get(['/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', '/favicon.ico', '/icon.svg'], (req, res) => {
    const filename = req.path.replace(/^\//, '');
    const filePath = path.resolve(__dirname, 'public', filename);
    if (fs.existsSync(filePath)) {
      if (filename.endsWith('.png')) {
        res.setHeader('Content-Type', 'image/png');
      } else if (filename.endsWith('.svg')) {
        res.setHeader('Content-Type', 'image/svg+xml');
      } else if (filename.endsWith('.ico')) {
        res.setHeader('Content-Type', 'image/x-icon');
      }
      res.setHeader('Access-Control-Allow-Origin', '*');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      return res.sendFile(filePath);
    }
    res.sendStatus(404);
  });

  // Load courts data
  let courts: Array<{ value: string; name: string }> = [];
  try {
    const courtsPath = path.resolve(__dirname, 'src/data/courts.json');
    if (fs.existsSync(courtsPath)) {
      courts = JSON.parse(fs.readFileSync(courtsPath, 'utf-8'));
    }
  } catch (e) {
    console.error('Failed to load courts.json:', e);
  }

  // API Routes
  app.get('/api/health', (req, res) => {
    res.json({
      status: 'ok',
      time: new Date().toISOString(),
      dbReady: pushManager.isReady(),
      storageMode: pushManager.isPostgresConnected()
        ? 'postgres'
        : process.env.DATABASE_URL?.trim()
        ? 'postgres-connecting'
        : 'file',
    });
    // Non-blocking nudge so external keep-alive pings also drive due background checks
    pushManager.nudgeBackgroundChecks();
  });

  // Web Push endpoints
  app.get('/api/push/vapid-public-key', async (req, res) => {
    try {
      await pushManager.ensureReady();
      res.json({
        publicKey: pushManager.getPublicKey(),
        dbConnected: pushManager.isPostgresConnected(),
        storageMode: pushManager.isPostgresConnected() ? 'postgres' : 'file',
      });
    } catch (err: any) {
      console.error('Error in /api/push/vapid-public-key:', err);
      res.status(500).json({ error: 'Push service unavailable' });
    }
  });

  app.post('/api/push/sync', async (req, res) => {
    try {
      await pushManager.ensureReady();
      const { deviceId, subscription, enabled, intervalMinutes, cases } = req.body || {};
      if (!deviceId) {
        return res.status(400).json({ ok: false, error: 'Missing deviceId' });
      }
      const result = await pushManager.syncDeviceAndCases({
        deviceId,
        subscription: subscription || null,
        enabled: Boolean(enabled),
        intervalMinutes: Number(intervalMinutes) || 1440,
        cases: Array.isArray(cases) ? cases : [],
      });
      res.json(result);
    } catch (err: any) {
      console.error('Error in /api/push/sync:', err);
      res.status(500).json({ ok: false, error: err?.message || 'Push sync failed' });
    }
  });

  app.post('/api/push/test', async (req, res) => {
    try {
      await pushManager.ensureReady();
      const { deviceId, subscription } = req.body || {};
      if (!deviceId && !subscription) {
        return res.status(400).json({ sent: false, reason: 'Missing deviceId or subscription' });
      }
      const result = await pushManager.sendTestPush(deviceId || '', subscription || null);
      res.json(result);
    } catch (err: any) {
      console.error('Error in /api/push/test:', err);
      res.status(500).json({ sent: false, reason: err?.message || 'Test push failed' });
    }
  });

  app.get('/api/push/updates', async (req, res) => {
    try {
      await pushManager.ensureReady();
      const deviceId = String(req.query.deviceId || '').trim();
      if (!deviceId) {
        return res.json({ updates: [] });
      }
      const updates = await pushManager.consumeDeviceUpdates(deviceId);
      res.json({ updates });
    } catch (err: any) {
      console.error('Error in /api/push/updates:', err);
      res.status(500).json({ updates: [] });
    }
  });

  app.all('/api/push/cron', async (req, res) => {
    const force = req.query.force === '1';
    const wait = req.query.wait === '1';
    if (wait) {
      try {
        await pushManager.ensureReady();
        const stats = await pushManager.runDueChecks(force);
        return res.json({ status: 'ok', ...stats });
      } catch (err: any) {
        console.error('Error in /api/push/cron:', err);
        return res.status(500).json({ status: 'error', error: err?.message || 'Cron check failed' });
      }
    }
    res.json({ status: 'ok', started: true, time: new Date().toISOString() });
    pushManager
      .ensureReady()
      .then(() => pushManager.runDueChecks(force))
      .catch((err) => {
        console.error('Error in /api/push/cron:', err);
      });
  });

  app.get('/api/courts', (req, res) => {
    res.json(courts);
  });

  app.post('/api/solon/track', async (req, res) => {
    try {
      const { courtOfficeOC, searchType, number, year } = req.body;

      if (!courtOfficeOC || !number || !year) {
        return res.status(400).json({
          success: false,
          error: 'Παρακαλώ συμπληρώστε όλα τα απαιτούμενα πεδία (Δικαστήριο, Αριθμός, Έτος).'
        });
      }

      const courtObj = courts.find((c) => c.value === String(courtOfficeOC));
      const courtName = courtObj ? courtObj.name : `Δικαστήριο #${courtOfficeOC}`;

      const result = await querySolonTrack({
        courtOfficeOC: String(courtOfficeOC),
        courtName,
        searchType: searchType === 'EAK' ? 'EAK' : 'GAK',
        number: String(number).trim(),
        year: String(year).trim()
      });

      res.json(result);
    } catch (err: any) {
      console.error('Error handling /api/solon/track:', err);
      res.status(500).json({
        success: false,
        error: err.message || 'Εσωτερικό σφάλμα διακομιστή κατά την επικοινωνία με το ΣΟΛΩΝ.'
      });
    }
  });

  // Criminal Dockets (Εκθέματα Ποινικών Δικαστηρίων) API Routes
  app.get('/api/dockets/init', async (req, res) => {
    try {
      const data = await initCriminalDockets();
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('Error in /api/dockets/init:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Αδυναμία σύνδεσης με την πύλη εκθεμάτων ΣΟΛΩΝ.',
      });
    }
  });

  app.post('/api/dockets/courts', async (req, res) => {
    try {
      const { sessionId, officeValue } = req.body || {};
      if (!officeValue) {
        return res.status(400).json({ success: false, error: 'Απαιτείται επιλογή καταστήματος.' });
      }
      const data = await getCriminalCourts({
        sessionId: sessionId ? String(sessionId) : undefined,
        officeValue: String(officeValue),
      });
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('Error in /api/dockets/courts:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Αδυναμία φόρτωσης δικαστηρίων για το επιλεγμένο κατάστημα.',
      });
    }
  });

  app.post('/api/dockets/dockets', async (req, res) => {
    try {
      const { sessionId, officeValue, courtValue } = req.body || {};
      if (!officeValue || !courtValue) {
        return res.status(400).json({ success: false, error: 'Απαιτείται κατάστημα και δικαστήριο.' });
      }
      const data = await getCriminalDocketsList({
        sessionId: sessionId ? String(sessionId) : undefined,
        officeValue: String(officeValue),
        courtValue: String(courtValue),
      });
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('Error in /api/dockets/dockets:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Αδυναμία φόρτωσης πινακίων.',
      });
    }
  });

  app.post('/api/dockets/hearings', async (req, res) => {
    try {
      const { sessionId, officeValue, courtValue, docketValue } = req.body || {};
      if (!officeValue || !courtValue || !docketValue) {
        return res.status(400).json({ success: false, error: 'Απαιτούνται κατάστημα, δικαστήριο και πινάκιο.' });
      }
      const data = await getCriminalHearings({
        sessionId: sessionId ? String(sessionId) : undefined,
        officeValue: String(officeValue),
        courtValue: String(courtValue),
        docketValue: String(docketValue),
      });
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('Error in /api/dockets/hearings:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Αδυναμία φόρτωσης δικασίμων.',
      });
    }
  });

  app.post('/api/dockets/lines', async (req, res) => {
    try {
      const { sessionId, officeValue, courtValue, docketValue, hearingRowKey } = req.body || {};
      if (!officeValue || !courtValue || !docketValue || hearingRowKey === undefined) {
        return res.status(400).json({ success: false, error: 'Λείπουν στοιχεία επιλεγμένης δικασίμου.' });
      }
      const data = await getCriminalDocketLines({
        sessionId: sessionId ? String(sessionId) : undefined,
        officeValue: String(officeValue),
        courtValue: String(courtValue),
        docketValue: String(docketValue),
        hearingRowKey: String(hearingRowKey),
      });
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('Error in /api/dockets/lines:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Αδυναμία φόρτωσης υποθέσεων του εκθέματος.',
      });
    }
  });

  app.post('/api/dockets/defendants', async (req, res) => {
    try {
      const { sessionId, officeValue, courtValue, docketValue, hearingRowKey, lineRowKey } = req.body || {};
      if (!officeValue || !courtValue || !docketValue || hearingRowKey === undefined || lineRowKey === undefined) {
        return res.status(400).json({ success: false, error: 'Λείπουν στοιχεία επιλεγμένης υπόθεσης.' });
      }
      const data = await getCriminalDefendants({
        sessionId: sessionId ? String(sessionId) : undefined,
        officeValue: String(officeValue),
        courtValue: String(courtValue),
        docketValue: String(docketValue),
        hearingRowKey: String(hearingRowKey),
        lineRowKey: String(lineRowKey),
      });
      res.json({ success: true, ...data });
    } catch (err: any) {
      console.error('Error in /api/dockets/defendants:', err);
      res.status(500).json({
        success: false,
        error: err?.message || 'Αδυναμία φόρτωσης κατηγορουμένων/αδικημάτων.',
      });
    }
  });

  // Vite middleware in dev or static files in production
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (req, res) => {
      res.sendFile(path.resolve(distPath, 'index.html'));
    });
  }

  app.listen(port, () => {
    console.log(`Server running on port ${port} in ${isProd ? 'production' : 'development'} mode`);
  });
}

process.on('unhandledRejection', (reason) => {
  console.error('[Process] Unhandled promise rejection (kept alive):', reason);
});

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
