// Copie de l'appli sur le téléphone : elle s'ouvre même sans réseau.
// Changer VERSION à chaque publication pour que les téléphones prennent la nouvelle copie.
const VERSION = 'suivi-1.3';
const FICHIERS = ['./', 'index.html', 'app.css', 'config.js', 'app.js', 'vues.js', 'outils.js', 'manifest.webmanifest',
  'img/logo-psd.png', 'img/icone-180.png', 'img/icone-192.png', 'img/icone-512.png',
  'lib/jspdf.umd.min.js', 'lib/jspdf.plugin.autotable.min.js', 'lib/xlsx.full.min.js', 'lib/leaflet.js', 'lib/leaflet.css'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(FICHIERS)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(k => Promise.all(k.filter(n => n !== VERSION).map(n => caches.delete(n)))).then(() => self.clients.claim()));
});
// Les pages de l'appli : réseau d'abord (pour avoir la dernière version), copie du téléphone si pas de réseau.
// Le serveur Google (autre adresse) n'est jamais mis en cache ici : les données passent par la file d'attente de l'appli.
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== self.location.origin) return;
  e.respondWith(
    fetch(e.request, { cache: 'no-cache' }).then(r => { if (r.ok) { const copie = r.clone(); caches.open(VERSION).then(c => c.put(e.request, copie)); } return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
