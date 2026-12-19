/* Hi-Storia Writer — service worker (sostituisce sw.js di Typewriter).
   Generato da scripts/build.mjs a partire da custom/sw.template.js.

   Differenze rispetto all'originale, pensate per la pubblicazione su un
   dominio condiviso (es. una sottocartella del sito della scuola):
   - le cache hanno un nome legato a questa installazione (prefisso + scope)
     e all'attivazione vengono rimosse SOLO le nostre cache precedenti;
   - vengono gestite solo le richieste GET interne allo scope;
   - l'intera app viene messa in cache all'installazione: se un file manca,
     l'aggiornamento non si attiva e resta in uso la versione precedente;
   - la pagina viene sempre chiesta prima alla rete (gli aggiornamenti
     arrivano al primo caricamento online), con ripiego sulla cache offline.
   I documenti degli studenti NON passano mai dal service worker: stanno in
   localStorage e non vengono toccati dagli aggiornamenti. */
'use strict';

const VERSION = '__VERSION__';
const SCOPE = self.registration.scope;
const CACHE_BASE = '__CACHE_PREFIX__:' + new URL(SCOPE).pathname + ':';
const CACHE = CACHE_BASE + VERSION;
const PRECACHE = __PRECACHE__;

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await cache.addAll(PRECACHE.map(u => new Request(new URL(u, SCOPE), { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter(k => k.startsWith(CACHE_BASE) && k !== CACHE)
      .map(k => caches.delete(k)));
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET' || !req.url.startsWith(SCOPE)) return;

  if (req.mode === 'navigate') {
    event.respondWith((async () => {
      try {
        const res = await fetch(req, { cache: 'no-cache' });
        if (res.ok && new URL(req.url).pathname === new URL(SCOPE).pathname) {
          const cache = await caches.open(CACHE);
          cache.put(new URL('./', SCOPE).href, res.clone());
        }
        return res;
      } catch (e) {
        const cache = await caches.open(CACHE);
        return (await cache.match(new URL('./', SCOPE).href)) || Response.error();
      }
    })());
    return;
  }

  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const hit = await cache.match(req);
    if (hit) return hit;
    const res = await fetch(req);
    if (res.ok && res.type === 'basic') cache.put(req, res.clone());
    return res;
  })());
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'HSW_VERSION' && event.ports[0]) event.ports[0].postMessage(VERSION);
});
