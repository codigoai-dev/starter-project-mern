// Starts the web server. `npm run dev` passes --dev; `npm start` serves the built files.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import express from 'express';

try { process.loadEnvFile('.env'); } catch { /* no .env file: use the environment */ }

const dev = process.argv.includes('--dev');
const port = Number(process.env.PORT ?? 3000);
const app = express();
app.disable('x-powered-by');

if (dev) {
  const { createServer } = await import('vite');
  const vite = await createServer({ appType: 'custom', server: { middlewareMode: true } });
  app.use(vite.middlewares);
  app.use(async (req, res, next) => {
    try {
      const { handler } = await vite.ssrLoadModule('/app/backend/handler.tsx');
      const template = await vite.transformIndexHtml(req.originalUrl, readFileSync('index.html', 'utf8'));
      handler(template)(req, res, next);
    } catch (error) {
      vite.ssrFixStacktrace(error as Error);
      next(error);
    }
  });
} else {
  app.use(express.static('dist/client', { index: false }));
  const { handler } = await import(pathToFileURL(resolve('dist/server/handler.js')).href);
  app.use(handler(readFileSync('dist/client/index.html', 'utf8')));
}

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error);
  res.status(500).type('text/plain').send('Something went wrong.');
});

app.listen(port, () => console.log(`http://localhost:${port}`));
