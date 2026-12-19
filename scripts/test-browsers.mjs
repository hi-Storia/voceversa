#!/usr/bin/env node
// Suite ridotta su Firefox e WebKit (vedi playwright.config.mjs).
// Richiede i motori della versione di Playwright installata:
//   npx playwright install firefox webkit
import { spawnSync } from 'node:child_process';
const r = spawnSync('npx', ['playwright', 'test', '--project=firefox', '--project=webkit', ...process.argv.slice(2)], { stdio: 'inherit', shell: true, env: { ...process.env, HSW_BROWSERS: 'all' } });
process.exit(r.status ?? 1);
