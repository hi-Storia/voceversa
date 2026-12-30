// Test di regressione di Hi-Storia Writer.
//
// Progetti:
//   upstream  — la suite funzionale comune eseguita sull'ORIGINALE (baseline):
//               serve a distinguere i difetti preesistenti dalle regressioni.
//   dist      — la stessa suite sulla nostra build, servita da una
//               SOTTOCARTELLA (/scrittura/) come su Aruba, più i test specifici
//               dell'edizione (lingua, privacy, apertura file, aggiornamenti).
//   build     — test dello script di build (compatibilità, ripetibilità,
//               simulazione di aggiornamento upstream). Non usano il browser.
import { defineConfig, devices } from '@playwright/test';

const UPSTREAM_PORT = 8191;
const DIST_PORT = 8192;
// Cartella della build da verificare (default dist/). Permette di provare
// una build generata da un altro commit upstream: HSW_DIST=.tmp/dist-x
const DIST_DIR = process.env.HSW_DIST || 'dist';

export default defineConfig({
  testDir: 'tests',
  timeout: 45_000,
  expect: { timeout: 7_000 },
  fullyParallel: false,
  workers: 2,
  retries: process.env.CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'test-results/report' }]],
  outputDir: 'test-results/artifacts',
  use: {
    ...devices['Desktop Chrome'],
    viewport: { width: 1366, height: 768 },
    locale: 'it-IT',
    acceptDownloads: true,
    trace: 'retain-on-failure'
  },
  projects: [
    {
      name: 'upstream',
      testMatch: /core\.spec\.mjs/,
      use: { baseURL: `http://localhost:${UPSTREAM_PORT}/` }
    },
    {
      name: 'dist',
      testMatch: /(core|edition|layout|update|studio|focus-race|montage|consolidation|persistence|post|ui3|nav|partitura|segmentazione|delimitati|regia|continuita|copione|segnaposto|divisione|margine|registrazione|appunti|appunti-registrazione|montaggio-ui|biblioteca|inviluppo|rifinitura|riferimenti|sincronizzazione|asse|raccolta|i18n|diario|diario-domande|prima-del-progetto|elimina-documento|diario-documento|diario-bozza|progetto-illeggibile|suono-condiviso|diario-allegati|cambio-documento|salvataggi-insieme|apertura-lenta|partitura-non-salvata|copie-complete|finestre|annulla-nei-campi|scorciatoie|cursore-annulla|annulla-riaperta|fuoco-finestre|take|rifare-frase)\.spec\.mjs/,
      use: { baseURL: `http://localhost:${DIST_PORT}/scrittura/` }
    },
    // Altri motori: la stessa build e un sottoinsieme della suite. WebKit su
    // Windows/Linux NON equivale a Safari su macOS o iPad (codec, autoplay,
    // MediaRecorder, IndexedDB e gestione della memoria differiscono): le
    // verifiche su dispositivi Apple reali restano da fare a mano.
    // Attivi solo su richiesta (HSW_BROWSERS=all, oppure npm run test:browsers),
    // dopo «npx playwright install firefox webkit».
    ...(process.env.HSW_BROWSERS === 'all' ? [['firefox', 'Desktop Firefox'], ['webkit', 'Desktop Safari']] : []).map(([name, dev]) => ({
      name,
      testMatch: /(core|edition|studio|persistence|post|ui3|montage|nav)\.spec\.mjs/,
      use: { ...devices[dev], viewport: { width: 1366, height: 768 }, locale: 'it-IT', acceptDownloads: true, baseURL: `http://localhost:${DIST_PORT}/scrittura/` }
    })),
    {
      // Microfono simulato da Chromium: permessi concessi, segnale sintetico.
      name: 'studio-mic',
      testMatch: /(studio-mic|consecutiva|appunti-mic|diario-mic|elimina-documento-mic|voce-non-salvata-mic|salvataggi-insieme-mic|ascolto-in-attesa-mic|copie-complete-mic|dispositivi-mic|take-mic|rifare-frase-mic)\.spec\.mjs/,
      use: {
        baseURL: `http://localhost:${DIST_PORT}/scrittura/`,
        permissions: ['microphone'],
        launchOptions: { args: ['--use-fake-device-for-media-stream', '--use-fake-ui-for-media-stream'] }
      }
    },
    {
      name: 'build',
      testMatch: /(build|composition|loudness|levels|catalog|frasi)\.spec\.mjs/
    }
  ],
  webServer: [
    {
      command: `node scripts/serve.mjs upstream --port ${UPSTREAM_PORT}`,
      url: `http://localhost:${UPSTREAM_PORT}/`,
      reuseExistingServer: !process.env.CI
    },
    {
      command: `node scripts/serve.mjs ${DIST_DIR} --port ${DIST_PORT} --base /scrittura/`,
      url: `http://localhost:${DIST_PORT}/scrittura/`,
      reuseExistingServer: !process.env.CI && !process.env.HSW_DIST,
      env: { MSYS_NO_PATHCONV: '1' }
    }
  ]
});
