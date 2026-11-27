// Suivi chantiers PSD — cœur de l'appli : données gardées sur le téléphone, file d'attente hors ligne,
// synchronisation avec le serveur Apps Script, navigation et rendu.
/* global CONFIG, VUES */
'use strict';

/* ================= utilitaires ================= */
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function iso(d) { const z = new Date(d); z.setMinutes(z.getMinutes() - z.getTimezoneOffset()); return z.toISOString().slice(0, 10); }
function mondayOf(d) { const x = new Date(d); x.setHours(12, 0, 0, 0); x.setDate(x.getDate() - (x.getDay() + 6) % 7); return iso(x); }
function addDays(s, n) { const x = new Date(s + 'T12:00:00'); x.setDate(x.getDate() + n); return iso(x); }
function fdate(s) { return s ? new Date(s + 'T12:00:00').toLocaleDateString('fr-FR', { day: '2-digit', month: '2-digit' }) : '—'; }
function fdateL(s) { return s ? new Date(s + 'T12:00:00').toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' }) : '—'; }
function fdt(ms) { return ms ? new Date(ms).toLocaleString('fr-FR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' }) : ''; }
function num(v) { const n = parseFloat(String(v ?? '').replace(',', '.')); return isFinite(n) ? n : 0; }
function fhm(h) { h = Math.round((+h || 0) * 60); const H = Math.floor(h / 60), M = h % 60; return H + 'h' + (M ? String(M).padStart(2, '0') : ''); }
function fq(n) { return (Math.round((+n || 0) * 100) / 100).toLocaleString('fr-FR'); }
function ago(ms) { const d = Math.floor((Date.now() - ms) / 86400000); return d <= 0 ? "aujourd'hui" : d === 1 ? 'hier' : `il y a ${d} j`; }
function slug(s) { return String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40); }
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 10); }
function monthLabel(m) { return new Date(m + '-15T12:00:00').toLocaleDateString('fr-FR', { month: 'long', year: 'numeric' }); }
function prevMonth(m) { const [y, mo] = m.split('-').map(Number); return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, '0')}`; }
function nextMonth(m) { const [y, mo] = m.split('-').map(Number); return mo === 12 ? `${y + 1}-01` : `${y}-${String(mo + 1).padStart(2, '0')}`; }
function initiales(nom) { return String(nom || '?').replace(/^Exemple · /, '').split(/\s+/).map(x => x[0] || '').join('').slice(0, 2).toUpperCase(); }
function prenom(nom) { return String(nom || '').replace(/^Exemple · /, '').split(' ')[0]; }
const J7 = ['Lundi', 'Mardi', 'Mercredi', 'Jeudi', 'Vendredi', 'Samedi', 'Dimanche'];
const J3 = ['Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Dim'];

/* ---------- icônes (traits simples) ---------- */
const ICO = {
  home: '<path d="M5 12H3l9-9 9 9h-2"/><path d="M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7"/><path d="M10 21v-5h4v5"/>',
  plus: '<circle cx="12" cy="12" r="9"/><path d="M9 12h6M12 9v6"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 3"/>',
  file: '<path d="M14 3v4a1 1 0 0 0 1 1h4"/><path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z"/><path d="M9 13h6M9 17h4"/>',
  settings: '<path d="M4 6h8M16 6h4M4 12h2M10 12h10M4 18h11M19 18h1"/><circle cx="14" cy="6" r="2"/><circle cx="8" cy="12" r="2"/><circle cx="17" cy="18" r="2"/>',
  alert: '<path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 2.4 17.5a2 2 0 0 0 1.7 3h15.8a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/>',
  package: '<path d="M12 3l8 4.5v9L12 21l-8-4.5v-9L12 3"/><path d="M12 12l8-4.5M12 12v9M12 12 4 7.5"/>',
  sign: '<path d="M3 17c3-3 4.5-9 7-9s-1 9 1.5 9 2.5-4 4-4 1 3 2.5 3 2-1 3-2"/><path d="M3 21h18"/>',
  inbox: '<path d="M4 13h3l3 3h4l3-3h3"/><path d="M4 13V6a2 2 0 0 1 2-2h12a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2z"/>',
  calendar: '<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M16 3v4M8 3v4M4 11h16"/>',
  site: '<path d="M3 21h18M5 21V8l7-5 7 5v13"/><path d="M9 21v-6h6v6"/>',
  users: '<circle cx="9" cy="7" r="4"/><path d="M3 21v-2a4 4 0 0 1 4-4h4a4 4 0 0 1 4 4v2"/><path d="M16 3.1a4 4 0 0 1 0 7.8M21 21v-2a4 4 0 0 0-3-3.9"/>',
  journal: '<path d="M9 6h11M9 12h11M9 18h11M5 6v.01M5 12v.01M5 18v.01"/>',
  more: '<circle cx="5" cy="12" r="1.2"/><circle cx="12" cy="12" r="1.2"/><circle cx="19" cy="12" r="1.2"/>',
  camera: '<path d="M5 7h1a2 2 0 0 0 2-2 1 1 0 0 1 1-1h6a1 1 0 0 1 1 1 2 2 0 0 0 2 2h1a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V9a2 2 0 0 1 2-2"/><circle cx="12" cy="13" r="3"/>',
  pen: '<path d="M4 20h4L18.5 9.5a2.8 2.8 0 0 0-4-4L4 16v4"/><path d="M13.5 6.5l4 4"/>',
  check: '<path d="M5 12l5 5L20 7"/>',
  truck: '<circle cx="7" cy="17" r="2"/><circle cx="17" cy="17" r="2"/><path d="M5 17H3V6a1 1 0 0 1 1-1h9v12M9 17h6M19 17h2v-6h-8M13 6h5l3 5"/>',
  pin: '<circle cx="12" cy="11" r="3"/><path d="M17.7 16.7 13.4 21a2 2 0 0 1-2.8 0l-4.3-4.3a8 8 0 1 1 11.4 0z"/>',
  download: '<path d="M4 17v2a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-2M7 11l5 5 5-5M12 4v12"/>',
  refresh: '<path d="M20 11A8.1 8.1 0 0 0 4.5 9M4 5v4h4M4 13a8.1 8.1 0 0 0 15.5 2M20 19v-4h-4"/>',
  left: '<path d="M15 6l-6 6 6 6"/>', right: '<path d="M9 6l6 6-6 6"/>',
  list: '<path d="M9 6h11M9 12h11M9 18h11"/><path d="M4 6l1 1 2-2M4 12l1 1 2-2M4 18l1 1 2-2"/>',
};
const ico = k => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICO[k] || ''}</svg>`;

/* ================= stockage sur le téléphone (IndexedDB) ================= */
const IDB = (() => {
  let p = null;
  function open() {
    if (p) return p;
    p = new Promise((res, rej) => {
      const r = indexedDB.open('psd-suivi', 1);
      r.onupgradeneeded = () => { r.result.createObjectStore('kv'); r.result.createObjectStore('photos'); };
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
    return p;
  }
  async function tx(store, mode, fn) {
    const db = await open();
    return new Promise((res, rej) => {
      const t = db.transaction(store, mode), s = t.objectStore(store);
      const r = fn(s);
      t.oncomplete = () => res(r && 'result' in r ? r.result : undefined); t.onerror = () => rej(t.error);
    });
  }
  return {
    get: (st, k) => tx(st, 'readonly', s => s.get(k)),
    set: (st, k, v) => tx(st, 'readwrite', s => s.put(v, k)),
    del: (st, k) => tx(st, 'readwrite', s => s.delete(k)),
    clear: st => tx(st, 'readwrite', s => s.clear()),
  };
})();

/* ================= état ================= */
const COLLS = ['personnes', 'chantiers', 'signalements', 'heures', 'bons', 'materiel', 'corrections'];
const DEF_PARAMS = { base: 35, seuil25: 39, panierH: 6, butoir: 3, siege: '68 rue des Alpes, 38350 La Mure', mo_sav: 70, mo_plomb: 60, km_pv: 1.35, tauxFG: 25, benef: 30 };
const S = {
  moi: null, jeton: '', mode: 'terrain', view: '', sel: null, week: mondayOf(new Date()), month: iso(new Date()).slice(0, 7),
  serveur: Object.fromEntries(COLLS.map(c => [c, {}])), data: null, params: null, depuis: 0, file: [], echecs: [],
  net: 'ok', occupe: false, derniereSync: 0, ready: false, draft: null, confirm: null, filtre: 'ouverts', fChantier: '', hTech: null, journal: null,
  vusLivres: {},
};
const R = () => Object.assign({}, DEF_PARAMS, S.params || {});
const L = c => Object.values(S.data[c]).filter(o => !o.supprime);
const byId = (c, id) => id ? S.data[c][id] : null;
const estBureau = () => S.moi && (S.moi.role === 'bureau' || S.moi.role === 'chef');
const estTech = () => S.moi && (S.moi.role === 'technicien' || S.moi.role === 'chef');
const terrain = () => S.mode === 'terrain';
const estAdmin = () => !!(S.moi && S.moi.admin === true);
const SPECIAUX = { _depot: 'Dépôt / atelier', _bureau: 'Bureau / magasin' };
const chName = id => !id ? '—' : SPECIAUX[id] || (byId('chantiers', id) || {}).nom || 'Chantier supprimé';
const techName = id => !id ? '—' : (byId('personnes', id) || {}).nom || '—';

async function persister() {
  try {
    await IDB.set('kv', 'etat', { serveur: S.serveur, depuis: S.depuis, params: S.params, moi: S.moi, echecs: S.echecs.slice(-30), vusLivres: S.vusLivres });
    await IDB.set('kv', 'file', S.file);
  } catch (e) { /* stockage plein : rien de bloquant */ }
}

/* Données affichées = copie du serveur + opérations encore en attente rejouées sur le téléphone */
function recalculer() {
  const d = {};
  COLLS.forEach(c => { d[c] = {}; Object.entries(S.serveur[c] || {}).forEach(([k, v]) => { d[c][k] = v; }); });
  S.data = d;
  S.file.forEach(op => { try { const f = LOCAL[op.action]; if (f) f(op.params, op); } catch (e) { /* ignorée */ } });
}
function fusionner(records) {
  if (!records) return;
  Object.entries(records).forEach(([c, l]) => {
    if (!S.serveur[c]) return;
    (l || []).forEach(o => { if (o.supprime) delete S.serveur[c][o.id]; else S.serveur[c][o.id] = o; });
  });
}
// Écrit dans les données affichées (copie : l'original du serveur n'est jamais modifié sur place)
function maj(c, o) { S.data[c][o.id] = Object.assign({}, S.data[c][o.id] || {}, o); return S.data[c][o.id]; }

/* ---------- version locale des actions (affichage immédiat, même hors ligne) ---------- */
const LOCAL = {
  sig_enregistrer(p, op) {
    const s = p.sig, ex = S.data.signalements[s.id];
    maj('signalements', Object.assign({}, s, ex ? {} : { techId: S.moi.id, statut: 'signale', createdAt: s.createdAt || op.cree, histo: [{ at: op.cree, statut: 'signale', acteur: S.moi.id, note: '' }] }, { _attente: 1 }));
  },
  sig_etape(p, op) {
    const s = S.data.signalements[p.id]; if (!s) return;
    let statut = s.statut;
    if (p.vers === 'rouvrir') statut = 'signale'; else if (p.vers !== 'note') statut = p.vers;
    maj('signalements', { id: s.id, statut, _attente: 1, livreLe: p.vers === 'livre' ? op.cree : s.livreLe, histo: [...(s.histo || []), { at: op.cree, statut, acteur: S.moi.id, note: p.vers === 'rouvrir' ? 'Rouvert' : p.note || '' }] });
  },
  heures_semaine(p) {
    const tech = p.techId || S.moi.id;
    (p.jours || []).forEach(j => {
      const id = tech + '_' + j.date, lignes = (j.lignes || []).filter(l => l.chantierId && num(l.heures) > 0);
      if (!lignes.length) { delete S.data.heures[id]; return; }
      const total = lignes.reduce((a, l) => a + num(l.heures), 0), ex = S.data.heures[id];
      maj('heures', { id, techId: tech, date: j.date, lignes, total, panier: total > R().panierH, envoye: !!p.envoyer || !!(ex && ex.envoye), valide: false, _attente: 1 });
    });
    const vid = tech + '_' + p.wk + '_semaine';
    if (p.envoyer && !weekDocs(tech, p.wk).length) maj('heures', { id: vid, techId: tech, date: p.wk, lignes: [], total: 0, vide: true, envoye: true, _attente: 1 });
    const c = openCorr(tech, p.wk); if (c && p.envoyer) maj('corrections', { id: c.id, statut: 'terminee' });
  },
  heures_valider(p) { weekDocs(p.techId, p.wk, true).forEach(h => maj('heures', { id: h.id, valide: true, envoye: true, _attente: 1 })); },
  corr_demander(p, op) { maj('corrections', { id: p.id, techId: S.moi.id, wk: p.wk, message: p.message, statut: 'demande', createdAt: op.cree, _attente: 1 }); },
  corr_traiter(p) {
    const c = S.data.corrections[p.id]; if (!c) return;
    maj('corrections', { id: c.id, statut: p.accepter ? 'acceptee' : 'refusee', reponse: p.reponse, _attente: 1 });
    if (p.accepter) weekDocs(c.techId, c.wk, true).forEach(h => maj('heures', { id: h.id, valide: false, envoye: false }));
  },
  bon_enregistrer(p) { maj('bons', Object.assign({}, p.bon, { statut: p.valider ? 'signe' : 'brouillon', signeLe: p.valider ? Date.now() : null, _attente: 1 })); },
  bon_pieces(p) { const b = S.data.bons[p.id]; if (!b) return; const pieces = (b.pieces || []).map(x => Object.assign({}, x)); if (pieces[p.i]) Object.assign(pieces[p.i], p.champs); maj('bons', { id: b.id, pieces }); },
  bon_exporte(p) { if (S.data.bons[p.id]) maj('bons', { id: p.id, exporte: Date.now() }); },
  bon_supprimer(p) { delete S.data.bons[p.id]; },
  chantier_enregistrer(p) { maj('chantiers', Object.assign({}, p.chantier, { _attente: 1 })); },
  materiel_enregistrer(p, op) {
    const ex = S.data.materiel[p.item.id], coche = p.item.charge && !(ex && ex.charge);
    maj('materiel', Object.assign({}, p.item, coche ? { chargePar: S.moi.id, chargeLe: op.cree } : p.item.charge ? {} : { chargePar: null, chargeLe: null }, { _attente: 1 }));
  },
  materiel_supprimer(p) { delete S.data.materiel[p.id]; },
  personne_enregistrer(p) { maj('personnes', Object.assign({}, p.personne, { _attente: 1 })); },
  params_enregistrer(p) { S.params = Object.assign({}, S.params || {}, p.params); },
};

/* ================= serveur ================= */
function appareil() { let a = localStorage.getItem('appareil'); if (!a) { a = 'app-' + uid(); localStorage.setItem('appareil', a); } return a; }
class ErreurReseau extends Error {}
async function api(action, params, pin) {
  if (!CONFIG.API) throw new ErreurReseau('Adresse du serveur pas encore réglée.');
  const ctrl = new AbortController(), t = setTimeout(() => ctrl.abort(), action === 'photo_envoyer' ? 60000 : 30000);
  let rep;
  try {
    const corps = Object.assign({ action, appareil: appareil() }, pin ? { pin } : { jeton: S.jeton }, params || {});
    rep = await fetch(CONFIG.API, { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=utf-8' }, body: JSON.stringify(corps), signal: ctrl.signal });
    rep = await rep.json();
  } catch (e) { throw new ErreurReseau('Pas de réseau'); } finally { clearTimeout(t); }
  if (!rep.ok && /Session expirée/.test(rep.erreur || '') && action !== 'connexion') { sessionExpiree(); throw new ErreurReseau('Session expirée'); }
  return rep;
}

/* ---------- file d'attente : chaque saisie part dès qu'il y a du réseau ---------- */
function envoyer(action, params, msgOk) {
  const op = { id: uid(), action, params, cree: Date.now(), moi: S.moi.id };
  S.file.push(op);
  recalculer(); persister(); rendreApres();
  if (msgOk) toast(navigator.onLine ? msgOk : msgOk + ' · sera envoyé au retour du réseau');
  traiterFile();
  return op;
}
let enCours = null;
function traiterFile() {
  if (enCours) return enCours;
  enCours = (async () => {
    await null; // laisse « enCours » être posé avant le « finally » (sinon il resterait bloqué quand la file est vide)
    try {
      while (S.file.length && S.jeton) {
        const op = S.file[0];
        if (op.moi && S.moi && op.moi !== S.moi.id) { S.echecs.push({ op, erreur: 'Saisi par une autre personne sur ce téléphone.' }); S.file.shift(); continue; }
        let params = op.params;
        if (op.action === 'photo_envoyer') {
          const ph = await IDB.get('photos', op.params.id);
          if (!ph) { S.file.shift(); continue; }
          params = { id: op.params.id, type: ph.type, data: ph.data.split(',')[1] };
        }
        majPastille('envoi');
        const r = await api(op.action, Object.assign({ opId: op.id }, params));
        if (r.ok) fusionner(r.records);
        else { S.echecs.push({ op, erreur: r.erreur, at: Date.now() }); toast('Pas enregistré : ' + r.erreur, true); }
        S.file.shift();
        S.net = 'ok';
        recalculer(); await persister();
      }
    } catch (e) { S.net = 'off'; }
    finally { enCours = null; majPastille(); rendreApres(); }
  })();
  return enCours;
}
async function synchroniser(force) {
  if (!S.jeton || S.occupe) return;
  S.occupe = true;
  try {
    await traiterFile();
    if (S.net === 'off' && !force && !navigator.onLine) return;
    const r = await api('sync', { depuis: S.depuis });
    if (!r.ok) { toast(r.erreur, true); return; }
    fusionner(r.records);
    S.params = r.params; S.moi = r.moi; S.depuis = Math.max(0, r.maintenant - 15000); S.derniereSync = Date.now(); S.net = 'ok';
    S.sante = r.sante || null; // voyant « État de santé » (bureau) : dernier contrôle mis de côté par le serveur
    recalculer(); await persister();
    S.ready = true;
    rendreApres();
  } catch (e) { S.net = 'off'; } finally { S.occupe = false; majPastille(); }
}
function majPastille(etat) {
  const el = $('sync'); if (!el) return;
  const n = S.file.length;
  el.className = 'sync' + (S.net === 'off' ? ' off' : n ? ' wait' : '') + (S.echecs.length ? ' err' : '');
  el.querySelector('span:last-child').textContent = etat === 'envoi' ? 'Envoi…' : S.net === 'off' ? (n ? `Hors ligne · ${n} en attente` : 'Hors ligne') : n ? `${n} en attente` : 'À jour';
  majSante();
}

/* ---------- voyant « État de santé » (bureau seulement) ----------
   La page ne fait que lire le dernier contrôle du serveur. Elle passe elle-même au GRIS si ce contrôle
   a plus d'1 h, si le contrôle automatique est arrêté ou si le serveur ne répond pas : jamais un vieux vert. */
const PERIME_SANTE = 3600000;
/** Le dernier contrôle, sans un test d'alerte déjà terminé (il s'arrête à l'heure prévue, même entre deux synchros). */
function santeActuelle() {
  const s = S.sante;
  if (!s || !s.controles || !s.controles.some(c => c.id === 'test' && !(c.jusqua > Date.now()))) return s;
  const controles = s.controles.filter(c => c.id !== 'test'), niv = controles.filter(c => c.niveau != null).map(c => c.niveau);
  return Object.assign({}, s, { controles, niveau: niv.length ? Math.max(...niv) : null });
}
function etatSante() {
  const s = santeActuelle();
  if (S.net === 'off') return { c: 'gris', raison: 'Le serveur ne répond pas (ou cet appareil n\'a pas de réseau). Si le réseau marche et que ça dure, Google a peut-être une panne : les saisies restent en attente sur les téléphones, rien n\'est perdu.' };
  if (!s || !s.at) return { c: 'gris', raison: 'Le contrôle n\'a encore jamais tourné. Dans le Google Sheet : menu Suivi chantiers > Activer le voyant « État de santé ».' };
  if (Date.now() - s.at > PERIME_SANTE) return { c: 'gris', raison: 'Le dernier contrôle date de plus d\'une heure : le contrôle automatique ne tourne plus. Dans le Google Sheet : menu Suivi chantiers > Activer le voyant « État de santé » (à refaire).' };
  if (s.declencheur === false) return { c: 'gris', raison: 'Le contrôle automatique n\'est pas activé (le dernier contrôle a été lancé à la main). Dans le Google Sheet : menu Suivi chantiers > Activer le voyant « État de santé ».' };
  return { c: s.niveau == null ? 'gris' : ['vert', 'orange', 'rouge'][s.niveau], raison: s.niveau == null ? 'Aucun point n\'a pu être vérifié.' : '' };
}
function majSante() {
  const el = $('sante'); if (!el) return;
  el.hidden = !S.moi || !S.ready || terrain();
  if (el.hidden) return;
  const e = etatSante(), obs = S.sante && S.sante.observation > Date.now();
  if (S.view === 'sante' && S.sante && S.sante.controles && S.sante.controles.some(c => c.id === 'test') && el.dataset.c !== e.c) setTimeout(rendreApres); // la page suit la fin du test
  el.dataset.c = e.c;
  el.className = 'sante ' + e.c + (obs ? ' obs' : '');
  // période d'observation : la pastille reste discrète (l'orange ne change pas le texte)
  el.querySelector('span:last-child').textContent = e.c === 'rouge' ? 'Urgent' : e.c === 'orange' && !obs ? 'À surveiller' : e.c === 'gris' ? 'Santé ?' : 'Santé';
  el.title = 'État de santé de l\'outil : ' + { vert: 'tout va bien', orange: 'à surveiller', rouge: 'à traiter vite', gris: 'impossible de vérifier' }[e.c];
}

/* ---------- photos : gardées sur le téléphone, envoyées dans la file ---------- */
const photoUrls = {};
async function ajouterPhoto(blob) {
  const id = 'ph' + uid();
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  await IDB.set('photos', id, { type: blob.type || 'image/jpeg', data });
  envoyer('photo_envoyer', { id });
  return id;
}
async function remplacerPhoto(id, blob) {
  const data = await new Promise(r => { const fr = new FileReader(); fr.onload = () => r(fr.result); fr.readAsDataURL(blob); });
  const nid = 'ph' + uid();
  await IDB.set('photos', nid, { type: blob.type || 'image/jpeg', data });
  envoyer('photo_envoyer', { id: nid });
  delete photoUrls[id];
  return nid;
}
async function urlPhoto(id) {
  if (photoUrls[id]) return photoUrls[id];
  let ph = await IDB.get('photos', id).catch(() => null);
  if (!ph && navigator.onLine && S.jeton) {
    try { const r = await api('photo', { id }); if (r.ok) { ph = { type: r.type, data: `data:${r.type};base64,${r.data}` }; await IDB.set('photos', id, ph); } } catch (e) { /* hors ligne */ }
  }
  if (!ph) return null;
  return (photoUrls[id] = ph.data);
}
function hydraterPhotos(root) {
  (root || document).querySelectorAll('img[data-photo]').forEach(async img => {
    const u = await urlPhoto(img.dataset.photo);
    if (u) img.src = u; else img.alt = 'Photo pas encore disponible';
  });
}
const imgPhoto = (id, alt) => `<img data-photo="${esc(id)}" alt="${esc(alt || 'Photo')}">`;

/* ================= règles métier partagées ================= */
function weekDocs(tech, wk, avecVide) { return L('heures').filter(x => x.techId === tech && x.date >= wk && x.date <= addDays(wk, 6) && (avecVide || !x.vide)); }
function calcWeek(t) { const r = R(), s = t.reduce((a, b) => a + b, 0); return { total: s, normales: Math.min(s, r.base), maj25: Math.min(Math.max(s - r.base, 0), r.seuil25 - r.base), compteur: Math.max(s - r.seuil25, 0), paniers: t.filter(x => x > r.panierH).length }; }
function monthWeeks(m) { const w = []; let d = mondayOf(m + '-01'); if (d.slice(0, 7) !== m) d = addDays(d, 7); while (d.slice(0, 7) === m) { w.push(d); d = addDays(d, 7); } return w; }
function deadlineOf(m) { return nextMonth(m) + '-' + String(Math.min(28, Math.max(1, Math.round(num(R().butoir)) || 3))).padStart(2, '0'); }
function openCorr(tech, wk) { return L('corrections').find(c => c.techId === tech && c.wk === wk && c.statut === 'acceptee'); }
function weekSent(tech, wk) { return weekDocs(tech, wk, true).some(x => x.envoye); }
function weekState(tech, wk) {
  const docs = weekDocs(tech, wk);
  if (openCorr(tech, wk)) return { locked: false, reason: 'corr' };
  if (docs.length && docs.every(x => x.valide)) return { locked: true, reason: 'valide' };
  if (iso(new Date()) > deadlineOf(wk.slice(0, 7))) return { locked: true, reason: 'butoir' };
  return { locked: false, reason: '' };
}
function dueWeeks(m) { const t = iso(new Date()); return monthWeeks(m).filter(w => addDays(w, 4) < t); }
function openSigs() { return L('signalements').filter(s => s.statut !== 'clos'); }
function aPreciser(p) { return !p.designation || !num(p.qte); }

/* ================= rendu ================= */
let locked = false, pending = false;
// Un formulaire commencé (case tapée, menu choisi) n'est jamais redessiné par une mise à jour en arrière-plan :
// il le sera quand on l'enregistre, l'annule ou change d'écran.
['input', 'change'].forEach(t => document.addEventListener(t, e => { const f = e.target.closest && e.target.closest('#view form'); if (f) f.dataset.modifie = '1'; }, true));
function rendreApres() { if (!S.ready) return; if (locked || $('view').querySelector('form[data-modifie]')) { majBadges(); return; } const a = document.activeElement; if (a && $('view').contains(a) && /^(INPUT|SELECT|TEXTAREA)$/.test(a.tagName) && a.type !== 'checkbox') { pending = true; return; } render(); }
document.addEventListener('focusout', () => { if (pending) setTimeout(() => { if (pending) { pending = false; rendreApres(); } }, 0); });

function navItems() {
  if (terrain()) return [['accueil', 'Accueil', 'home'], ['signaler', 'Signaler', 'plus'], ['mes-heures', 'Heures', 'clock'], ['bons', 'Bons', 'file'], ['reglages', 'Réglages', 'settings']];
  return [['signalements', 'Suivi', 'inbox', 1], ['recap', 'Récap', 'calendar'], ['heures', 'Heures', 'clock', 2], ['bons', 'Bons', 'file'], ['chantiers', 'Chantiers', 'site'], ['equipe', 'Équipe', 'users'], ['journal', 'Journal', 'journal'], ['reglages', 'Réglages', 'settings']];
}
const VUES_TERRAIN = ['accueil', 'signaler', 'mes-heures', 'bons', 'bon', 'bon-edit', 'chantier', 'reglages'];
const VUES_BUREAU = ['signalements', 'recap', 'heures', 'bons', 'bon', 'bon-edit', 'chantiers', 'chantier', 'equipe', 'journal', 'reglages', 'plus', 'sante'];
function nav() {
  const items = navItems(), cur = { bon: 'bons', 'bon-edit': 'bons', chantier: terrain() ? 'accueil' : 'chantiers' }[S.view] || S.view;
  const badge = k => k === 1 ? `<span class="badge" data-badge="sig"></span>` : k === 2 ? `<span class="badge" data-badge="hrs"></span>` : '';
  $('side').innerHTML = items.map(([v, l, i, b]) => `<a href="#${v}" ${v === cur ? 'aria-current="page"' : ''}>${l}${badge(b)}</a>`).join('');
  let bas = items;
  if (!terrain()) bas = [...items.slice(0, 4), ['plus', 'Plus', 'more']];
  const curBas = !terrain() && ['chantiers', 'equipe', 'journal', 'reglages', 'chantier'].includes(cur) ? 'plus' : cur;
  $('bottom').innerHTML = bas.map(([v, l, i, b]) => `<a href="#${v}" ${v === curBas ? 'aria-current="page"' : ''}>${ico(i)}<span>${l}</span>${badge(b)}</a>`).join('');
  majBadges();
}
function majBadges() {
  const n = openSigs().filter(s => s.statut === 'signale').length;
  const c = L('corrections').filter(x => x.statut === 'demande').length;
  document.querySelectorAll('[data-badge=sig]').forEach(b => { b.hidden = !n; b.textContent = n; });
  document.querySelectorAll('[data-badge=hrs]').forEach(b => { b.hidden = !c; b.textContent = c; });
}
function render() {
  pending = false;
  if (!S.moi) return;
  const ok = terrain() ? VUES_TERRAIN : VUES_BUREAU;
  if (!ok.includes(S.view)) { S.view = terrain() ? 'accueil' : 'signalements'; history.replaceState(null, '', '#' + S.view); }
  locked = ['signaler', 'mes-heures', 'bon-edit'].includes(S.view);
  nav(); majSante();
  const v = $('view');
  if (!S.ready) { v.innerHTML = `<div class="empty"><h2>Chargement…</h2><p>${S.net === 'off' ? 'Pas de réseau : les données s\'afficheront dès que le téléphone se reconnecte.' : 'Récupération des chantiers et des signalements.'}</p></div>`; return; }
  const f = VUES[S.view];
  v.innerHTML = f ? f() : '';
  if (VUES._apres) VUES._apres();
  hydraterPhotos(v);
}
function go() {
  const h = (location.hash || '').slice(1);
  if (VUES._quitter) VUES._quitter(S.view, h);
  S.view = h; S.confirm = null; render(); window.scrollTo(0, 0);
}
window.addEventListener('hashchange', go);

let toastT = null;
function toast(m, err) { const t = $('toast'); t.textContent = m; t.className = 'toast' + (err ? ' err' : ''); t.hidden = false; clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, err ? 5000 : 3200); }

/* ================= thème ================= */
function appliquerTheme() { document.documentElement.dataset.theme = localStorage.getItem('theme') || 'auto'; }
appliquerTheme();

/* ================= connexion par code PIN ================= */
function ecranConnexion(message) {
  const o = $('login'); o.hidden = false;
  let pin = '';
  o.innerHTML = `<div class="login"><img class="logo" src="img/logo-psd.png" alt="PSD"><div><h1>Suivi chantiers</h1><p class="muted small">Tapez votre code PIN (6 chiffres)</p></div>
    <div class="pinbox">${'<span></span>'.repeat(6)}</div><p class="small" id="loginMsg" style="color:var(--bad);min-height:1.5em">${esc(message || '')}</p>
    <div class="pad">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button data-k="${n}">${n}</button>`).join('')}<span></span><button data-k="0">0</button><button data-k="del" aria-label="Effacer">⌫</button></div>
    <p class="tiny faint">Le code n'est pas gardé sur le téléphone : seule la connexion l'est (90 jours).</p></div>`;
  const dots = () => o.querySelectorAll('.pinbox span').forEach((s, i) => s.classList.toggle('on', i < pin.length));
  async function essayer() {
    $('loginMsg').textContent = 'Vérification…';
    try {
      const r = await api('connexion', {}, pin);
      if (!r.ok) { pin = ''; dots(); $('loginMsg').textContent = r.erreur; return; }
      const autre = S.moi && S.moi.id !== r.moi.id;
      S.jeton = r.jeton; localStorage.setItem('jeton', r.jeton);
      if (autre) { S.serveur = Object.fromEntries(COLLS.map(c => [c, {}])); S.depuis = 0; S.ready = false; }
      S.moi = r.moi; S.mode = defautMode(); o.hidden = true; o.innerHTML = '';
      recalculer(); await persister(); render(); synchroniser(true);
    } catch (e) { pin = ''; dots(); $('loginMsg').textContent = 'Pas de réseau : la première connexion demande du réseau.'; }
  }
  o.querySelectorAll('[data-k]').forEach(b => b.onclick = () => {
    if (b.dataset.k === 'del') pin = pin.slice(0, -1); else if (pin.length < 6) pin += b.dataset.k;
    dots(); if (pin.length === 6) essayer();
  });
  document.onkeydown = e => { if (o.hidden) return; if (/^\d$/.test(e.key) && pin.length < 6) { pin += e.key; dots(); if (pin.length === 6) essayer(); } if (e.key === 'Backspace') { pin = pin.slice(0, -1); dots(); } };
  o.tabIndex = -1; o.focus();
}
function sessionExpiree() { S.jeton = ''; localStorage.removeItem('jeton'); ecranConnexion('Votre connexion a expiré ou votre code a changé : retapez votre code. Vos saisies en attente sont gardées.'); }
function defautMode() {
  const m = localStorage.getItem('mode');
  if (S.moi.role === 'bureau' && !estAdmin()) return 'bureau';
  if (S.moi.role === 'technicien' && !estAdmin()) return 'terrain';
  if (S.moi.role === 'bureau') return m === 'terrain' ? 'terrain' : 'bureau';
  return m === 'bureau' ? 'bureau' : 'terrain';
}
async function deconnecter() {
  if (S.file.length && !confirm(`${S.file.length} saisie(s) pas encore envoyée(s) seront perdues. Se déconnecter quand même ?`)) return;
  localStorage.removeItem('jeton'); S.jeton = ''; S.moi = null; S.file = []; S.serveur = Object.fromEntries(COLLS.map(c => [c, {}])); S.depuis = 0; S.ready = false;
  await IDB.clear('kv'); await IDB.clear('photos');
  Object.keys(localStorage).filter(k => k.startsWith('sc-draft-')).forEach(k => localStorage.removeItem(k));
  location.hash = ''; location.reload();
}

/* ================= démarrage ================= */
async function demarrer() {
  S.jeton = localStorage.getItem('jeton') || '';
  try {
    const e = await IDB.get('kv', 'etat'), f = await IDB.get('kv', 'file');
    if (e) { S.serveur = Object.assign(S.serveur, e.serveur || {}); S.depuis = e.depuis || 0; S.params = e.params; S.moi = e.moi; S.echecs = e.echecs || []; S.vusLivres = e.vusLivres || {}; }
    S.file = f || [];
  } catch (e) { /* premier lancement */ }
  if (!CONFIG.API) { $('login').hidden = false; $('login').innerHTML = `<div class="login"><img class="logo" src="img/logo-psd.png" alt="PSD"><h1>Suivi chantiers</h1><p class="muted">Appli pas encore reliée à son serveur Google.</p></div>`; return; }
  if (S.moi && S.jeton) { S.mode = defautMode(); S.ready = S.depuis > 0; recalculer(); S.view = (location.hash || '').slice(1); render(); synchroniser(true); }
  else ecranConnexion();
  majPastille();
}
window.addEventListener('online', () => { S.net = 'ok'; synchroniser(true); });
window.addEventListener('offline', () => { S.net = 'off'; majPastille(); });
document.addEventListener('visibilitychange', () => { if (!document.hidden && Date.now() - S.derniereSync > 20000) synchroniser(); });
setInterval(() => { if (!document.hidden) synchroniser(); }, 60000);
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('sw.js').catch(() => {});
document.addEventListener('DOMContentLoaded', () => { $('sync').onclick = () => { synchroniser(true); toast(S.file.length ? 'Envoi des saisies en attente…' : 'Mise à jour…'); };
  $('sante').onclick = () => { location.hash = '#sante'; };
  setInterval(majSante, 60000); // le passage au gris (contrôle de plus d'1 h) se voit même sans synchro
  demarrer(); });
