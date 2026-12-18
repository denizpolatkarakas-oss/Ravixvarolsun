import 'dotenv/config';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { createServer as createViteServer } from 'vite';
import { createNodeSqliteAdapter, type D1DatabaseLike } from './server/db.ts';
import { handleApiRequest, type AppRuntimeEnv } from './server/api.ts';
import { runDueAutomations } from './server/scheduler.ts';

function getRuntimeEnv(): AppRuntimeEnv {
  return {
    appUrl: process.env['APP_URL'],
    discordClientId: process.env['DISCORD_CLIENT_ID'],
    discordClientSecret: process.env['DISCORD_CLIENT_SECRET'],
    discordBotToken: process.env['DISCORD_BOT_TOKEN'],
    adminEmail: process.env['ADMIN_EMAIL'],
    webhookEncryptionKey: process.env['WEBHOOK_ENCRYPTION_KEY'],
  };
}

function buildRequestUrl(req: express.Request): URL {
  const proto =
    (typeof req.headers['x-forwarded-proto'] === 'string'
      ? req.headers['x-forwarded-proto'].split(',')[0].trim()
      : req.protocol) || 'http';
  const host =
    (typeof req.headers['x-forwarded-host'] === 'string'
      ? req.headers['x-forwarded-host'].split(',')[0].trim()
      : req.headers['host']) || 'localhost:3000';
  return new URL(req.originalUrl, `${proto}://${host}`);
}

async function startServer() {
  const migrationsDir = path.resolve('migrations');
  const migrationFiles = fs
    .readdirSync(migrationsDir)
    .filter((f) => f.endsWith('.sql'))
    .sort();
  const migrations = migrationFiles.map((file) => ({
    name: file,
    sql: fs.readFileSync(path.join(migrationsDir, file), 'utf8'),
  }));

  const dbFilePath = path.resolve('data/ravix.sqlite');
  const db: D1DatabaseLike = await createNodeSqliteAdapter(dbFilePath, migrations);

  const app = express();
  app.set('trust proxy', 1);
  app.use(cookieParser());
  app.use(express.raw({ type: '*/*', limit: '1mb' }));

  let schedulerRunning = false;
  const triggerScheduler = () => {
    if (schedulerRunning) return;
    schedulerRunning = true;
    void runDueAutomations(db, getRuntimeEnv())
      .catch((err) => {
        console.error('Zamanlayıcı hatası:', err);
      })
      .finally(() => {
        schedulerRunning = false;
      });
  };

  app.all(['/api/*', '/auth/callback', '/auth/callback/'], async (req, res) => {
    try {
      const requestUrl = buildRequestUrl(req);
      const headers = new Headers();
      for (const [k, v] of Object.entries(req.headers)) {
        if (typeof v === 'string') {
          headers.set(k, v);
        } else if (Array.isArray(v)) {
          for (const item of v) headers.append(k, item);
        }
      }

      const hasBody = !['GET', 'HEAD'].includes(req.method.toUpperCase());
      const rawBody =
        hasBody && Buffer.isBuffer(req.body) && req.body.length > 0
          ? new Uint8Array(req.body)
          : undefined;

      const webRequest = new Request(requestUrl.toString(), {
        method: req.method,
        headers,
        body: rawBody,
      });

      const webResponse = await handleApiRequest(webRequest, {
        db,
        env: getRuntimeEnv(),
        requestUrl,
        scheduleTrigger: () => {
          setTimeout(triggerScheduler, 50);
        },
      });

      res.status(webResponse.status);
      const setCookies = webResponse.headers.getSetCookie();
      if (setCookies.length > 0) {
        res.setHeader('Set-Cookie', setCookies);
      }
      webResponse.headers.forEach((val, key) => {
        if (key.toLowerCase() === 'set-cookie') return;
        res.setHeader(key, val);
      });

      const arrayBuf = await webResponse.arrayBuffer();
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      console.error('API yönlendirme hatası:', err);
      res.status(500).json({ error: 'Sunucu hatası oluştu.' });
    }
  });

  const port = Number(process.env['PORT'] || 3000);
  if (process.env['NODE_ENV'] !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve('dist');
    app.use(express.static(distPath));
    app.get(/.*/, (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  setInterval(triggerScheduler, 15_000);
  setTimeout(triggerScheduler, 2_000);

  app.listen(port, '0.0.0.0', () => {
    console.log(`RAVİX VAROLSUN ! sunucusu http://0.0.0.0:${port} adresinde çalışıyor.`);
  });
}

startServer();
