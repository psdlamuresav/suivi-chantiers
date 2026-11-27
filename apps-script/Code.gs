/**
 * Suivi chantiers PSD – serveur Google Apps Script
 * ------------------------------------------------
 * Relié au Google Sheet « Suivi chantiers PSD ». Déployé en application web
 * (exécuter en tant que : moi ; accès : tout le monde — la protection, ce sont les codes PIN).
 *
 * Aucun code PIN ici : ils sont stockés chiffrés (empreinte + sel) dans les propriétés du script.
 * Les pages (GitHub Pages) envoient des POST en text/plain contenant du JSON :
 *   { "action": "...", "jeton": "..." | "pin": "...", "appareil": "...", ...paramètres }
 * Réponse : { "ok": true, ... } ou { "ok": false, "erreur": "message lisible" }
 *
 * Données : un onglet par type d'élément. Les premières colonnes sont lisibles
 * (pour la secrétaire, la direction, l'assistant Claude) ; la dernière colonne « json »
 * contient l'élément complet, c'est elle que le serveur relit.
 */

// Numéro de version : augmenté à CHAQUE modification de ce fichier.
const VERSION = '1.4';

const COLL = {
  personnes: { onglet: 'Personnes', cols: ['id', 'nom', 'role', 'niveau', 'binome', 'actif'],
    lire: (o, N) => [o.id, o.nom, o.role, o.niveau || '', N.p(o.binome) || '', o.actif === false ? 'non' : 'oui'] },
  chantiers: { onglet: 'Chantiers', cols: ['id', 'nom', 'devis', 'client', 'adresse', 'chef', 'km_siege', 'statut'],
    lire: (o, N) => [o.id, o.nom, o.devis || '', o.client || '', o.adresse || '', o.chef || '', o.km === '' || o.km == null ? '' : Number(o.km), o.statut === 'termine' ? 'terminé' : 'en cours'] },
  signalements: { onglet: 'Signalements', cols: ['id', 'cree_le', 'chantier', 'technicien', 'type', 'designation', 'qte', 'unite', 'urgence', 'statut', 'passage'],
    lire: (o, N) => [o.id, o.createdAt ? new Date(o.createdAt) : '', o.chantierId ? N.c(o.chantierId) : (o.autre || ''), N.p(o.techId), o.type, o.designation, o.qte == null ? '' : o.qte, o.unite || '', o.urgence, o.statut, o.passage || ''] },
  heures: { onglet: 'Heures', cols: ['id', 'technicien', 'date', 'total', 'panier', 'detail', 'envoye', 'valide'],
    lire: (o, N) => [o.id, N.p(o.techId), o.date, o.vide ? '' : Number(o.total || 0), o.panier ? 'oui' : '', (o.lignes || []).map(l => N.c(l.chantierId) + ' ' + l.heures + ' h').join(' ; '), o.envoye ? 'oui' : '', o.valide ? 'oui' : ''] },
  bons: { onglet: 'Bons', cols: ['id', 'numero', 'date', 'type', 'chantier', 'client', 'techniciens', 'heures', 'km', 'statut'],
    lire: (o, N) => [o.id, o.numero, o.date, o.type === 'pv' ? 'PV de réception' : 'Intervention', o.chantierId ? N.c(o.chantierId) : '', o.client || '', (o.techIds || []).map(N.p).join(', '), Number(o.heures || 0), Number(o.km || 0), o.statut === 'signe' ? 'signé' : 'brouillon'] },
  materiel: { onglet: 'Materiel', cols: ['id', 'chantier', 'designation', 'qte', 'unite', 'charge'],
    lire: (o, N) => [o.id, N.c(o.chantierId), o.designation, o.qte == null ? '' : o.qte, o.unite || '', o.charge ? 'oui' : ''] },
  corrections: { onglet: 'Corrections', cols: ['id', 'technicien', 'semaine', 'message', 'statut', 'reponse'],
    lire: (o, N) => [o.id, N.p(o.techId), o.wk, o.message, o.statut, o.reponse || ''] },
};
const AUTRES_ONGLETS = {
  Parametres: ['cle', 'valeur', 'note'],
  Photos: ['id', 'drive_id', 'date', 'par'],
  Journal: ['date', 'personne', 'action', 'chantier', 'detail'],
};
const PARAMS_DEFAUT = [
  ['base', 35, 'heures normales par semaine'],
  ['seuil25', 39, 'heures majorées à 25 % jusqu\'à'],
  ['panierH', 6, 'un panier par journée de plus de (h)'],
  ['butoir', 3, 'date limite des heures : jour du mois suivant'],
  ['siege', '68 rue des Alpes, 38350 La Mure', 'adresse de départ pour les km'],
  // Export Sage : la main d'œuvre et le km sont des prix de vente HT fixes ; frais généraux et bénéfice
  // servent seulement à recalculer le déboursé à l'envers (et le prix des pièces à partir du prix d'achat).
  ['mo_sav', 70, 'Sage : main d\'oeuvre SAV, prix de vente HT €/h'],
  ['mo_plomb', 60, 'Sage : main d\'oeuvre plomberie, prix de vente HT €/h'],
  ['km_pv', 1.35, 'Sage : déplacement, prix de vente HT €/km'],
  ['tauxFG', 25, 'Sage : frais généraux %'],
  ['benef', 30, 'Sage : bénéfice %'],
];
const NUM_PARAMS = ['base', 'seuil25', 'panierH', 'butoir', 'mo_sav', 'mo_plomb', 'km_pv', 'tauxFG', 'benef'];

const ROLES = ['technicien', 'chef', 'bureau'];      // chef = technicien qui a aussi l'accès bureau
const DUREE_JETON = 90 * 24 * 3600 * 1000;           // une connexion reste valable 90 jours
const SEUIL_BLOCAGE = 30, DUREE_BLOCAGE = 900;      // 30 essais ratés (tous appareils) → 15 min de blocage
const TZ = 'Europe/Paris';

// b : réservé au bureau (et aux chefs) ; e : écrit dans le classeur (une écriture à la fois)
const ACTIONS = {
  connexion: { fn: aConnexion },
  sync: { fn: aSync },
  photo: { fn: aPhoto },
  photo_envoyer: { e: 1, fn: aPhotoEnvoyer },
  distance: { fn: aDistance },
  journal: { b: 1, fn: aJournal },
  sig_enregistrer: { e: 1, fn: aSigEnregistrer },
  sig_etape: { b: 1, e: 1, fn: aSigEtape },
  heures_semaine: { e: 1, fn: aHeuresSemaine },
  heures_valider: { b: 1, e: 1, fn: aHeuresValider },
  corr_demander: { e: 1, fn: aCorrDemander },
  corr_traiter: { b: 1, e: 1, fn: aCorrTraiter },
  bon_enregistrer: { e: 1, fn: aBonEnregistrer },
  bon_pieces: { b: 1, e: 1, fn: aBonPieces },
  bon_exporte: { b: 1, e: 1, fn: aBonExporte },
  bon_supprimer: { b: 1, e: 1, fn: aBonSupprimer },
  chantier_enregistrer: { b: 1, e: 1, fn: aChantierEnregistrer },
  materiel_enregistrer: { e: 1, fn: aMaterielEnregistrer },
  materiel_supprimer: { b: 1, e: 1, fn: aMaterielSupprimer },
  personne_enregistrer: { b: 1, e: 1, fn: aPersonneEnregistrer },
  personne_pin: { b: 1, e: 1, fn: aPersonnePin },
  params_enregistrer: { a: 1, e: 1, fn: aParamsEnregistrer },
  demo_charger: { a: 1, e: 1, fn: aDemoCharger },
  demo_effacer: { a: 1, e: 1, fn: aDemoEffacer },
  sante_test: { a: 1, fn: aSanteTest },
  sante_controle: { a: 1, fn: aSanteControle },
};

// =====================================================================
// Point d'entrée web
// =====================================================================
function doPost(e) {
  const t0 = Date.now();
  let req, res, erreur = null;
  try { req = JSON.parse(e.postData.contents); } catch (err) { return json({ ok: false, erreur: 'Requête illisible.' }); }
  try { res = traiter(req); } catch (err) { erreur = err; res = { ok: false, erreur: err && err.message ? err.message : String(err) }; }
  try { noterMesure(Date.now() - t0, erreur, req.action); } catch (err) { /* la mesure ne doit jamais gêner l'appli */ }
  return json(res);
}
function doGet() { return json({ ok: true, message: 'Suivi chantiers PSD : serveur actif', version: VERSION }); }
function json(obj) { return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON); }

function traiter(req) {
  const def = ACTIONS[req.action];
  if (!def) throw new Error('Action inconnue : mettez l\'appli à jour (rechargez la page).');
  const ctx = { req: req, cache: {}, out: {}, journal: [] };
  const auth = authentifier(req);
  ctx.moi = auth.moi; ctx.auth = auth; ctx.bureau = estBureau(auth.moi);
  if (def.b && !ctx.bureau) throw new Error('Réservé au bureau.');
  if (def.a && !estAdmin(auth.moi)) throw new Error('Réservé à l\'administrateur.');
  // Une opération déjà faite (renvoyée par la file d'attente du téléphone) n'est pas refaite
  const cache = CacheService.getScriptCache();
  const cleOp = req.opId ? 'op_' + String(req.opId).slice(0, 80) : '';
  if (cleOp && def.e) { const deja = cache.get(cleOp); if (deja) return JSON.parse(deja); }
  if (!def.e) { ctx.params = lireParams(); return Object.assign({ ok: true }, def.fn(ctx)); }
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) throw new Error('Serveur occupé, réessayez dans un instant.');
  try {
    ctx.params = lireParams();
    const res = Object.assign({ ok: true }, def.fn(ctx), { records: ctx.out });
    ecrireJournal(ctx);
    SpreadsheetApp.flush();
    if (cleOp) { try { const s = JSON.stringify(res); if (s.length < 90000) cache.put(cleOp, s, 21600); } catch (e) { /* facultatif */ } }
    return res;
  } finally { lock.releaseLock(); }
}

function estBureau(p) { return !!p && (p.role === 'bureau' || p.role === 'chef'); }
function estTech(p) { return !!p && (p.role === 'technicien' || p.role === 'chef'); }
function estAdmin(p) { return !!p && p.admin === true && p.actif !== false && !p.supprime; }
function aucunAdmin(ctx) { return !objets(ctx, 'personnes').some(estAdmin); }

/** Tant qu'il n'y a aucun administrateur, la première personne du bureau qui se connecte le devient. */
// Chantiers créés avant la carte (ou adresse introuvable) : on les place, quelques-uns à chaque synchro du bureau.
function placerChantiers(ctx) {
  if (!ctx.bureau) return;
  const a = objets(ctx, 'chantiers').filter(c => !c.supprime && c.adresse && c.lat == null && c.geoEssai !== c.adresse).slice(0, 5);
  if (!a.length) return;
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    ctx.cache = {};
    a.forEach(c0 => { const c = un(ctx, 'chantiers', c0.id); if (!c || c.lat != null) return;
      put(ctx, 'chantiers', Object.assign(c, localiser(c.adresse), { geoEssai: c.adresse })); });
  } finally { lock.releaseLock(); }
}
function premierAdmin(ctx) {
  if (!ctx.moi || ctx.moi.role !== 'bureau' || ctx.moi.admin || !aucunAdmin(ctx)) return;
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    ctx.cache = {};
    if (!aucunAdmin(ctx)) return;
    const o = Object.assign({}, un(ctx, 'personnes', ctx.moi.id), { admin: true });
    put(ctx, 'personnes', o); ctx.moi = o;
    log(ctx, 'Administrateur', '', o.nom + ' (premier administrateur)'); ecrireJournal(ctx); ctx.journal = [];
  } finally { lock.releaseLock(); }
}

// =====================================================================
// Codes PIN et jetons (même principe que la caisse QR)
// =====================================================================
function hashPin(pin) {
  const sel = PropertiesService.getScriptProperties().getProperty('SEL') || '';
  const d = Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, sel + '|' + pin, Utilities.Charset.UTF_8);
  return d.map(b => ((b + 256) % 256).toString(16).padStart(2, '0')).join('');
}
function empreinte(h) { return String(h || '').slice(0, 16); }
function lireJetons() { try { return JSON.parse(PropertiesService.getScriptProperties().getProperty('JETONS') || '{}'); } catch (e) { return {}; } }

function authentifier(req) {
  const props = PropertiesService.getScriptProperties();
  if (req.jeton) {
    const j = lireJetons()[String(req.jeton)];
    if (j && j[1] > Date.now() && j[2] === empreinte(props.getProperty('PIN_' + j[0]))) {
      const moi = personne(j[0]);
      if (moi && moi.actif !== false && !moi.supprime) return { moi: moi, jeton: String(req.jeton) };
    }
    throw new Error('Session expirée ou code PIN changé : retapez votre code PIN.');
  }
  if (req.action !== 'connexion') throw new Error('Session expirée ou code PIN changé : retapez votre code PIN.');
  return { moi: verifierPin(req.pin, req.appareil), parPin: true };
}

function verifierPin(pin, appareil) {
  pin = String(pin == null ? '' : pin).trim();
  const cache = CacheService.getScriptCache();
  if (cache.get('blocage_global')) throw new Error("Trop d'essais de code PIN : connexions bloquées 15 minutes. Les téléphones déjà connectés continuent de fonctionner.");
  const props = PropertiesService.getScriptProperties();
  if (/^\d{6}$/.test(pin)) {
    const h = hashPin(pin), all = props.getProperties();
    const cle = Object.keys(all).find(k => k.indexOf('PIN_') === 0 && all[k] === h);
    if (cle) {
      const p = personne(cle.slice(4));
      if (p && p.actif !== false && !p.supprime) return p;
    }
  }
  const cleApp = 'echecs_' + String(appareil || 'inconnu').slice(0, 60);
  const nApp = Number(cache.get(cleApp) || 0) + 1, nTous = Number(cache.get('echecs_tous') || 0) + 1;
  cache.put(cleApp, String(nApp), 300); cache.put('echecs_tous', String(nTous), DUREE_BLOCAGE);
  if (nTous >= SEUIL_BLOCAGE) { cache.put('blocage_global', '1', DUREE_BLOCAGE); cache.put('echecs_tous', '0', DUREE_BLOCAGE); }
  Utilities.sleep(nTous > 10 ? 3000 : 800);
  if (nApp > 5) throw new Error("Trop d'essais sur ce téléphone : attendez 5 minutes.");
  throw new Error('Code PIN incorrect.');
}

function creerJeton(id) {
  const lock = LockService.getScriptLock(); lock.waitLock(10000);
  try {
    const props = PropertiesService.getScriptProperties(), j = lireJetons(), now = Date.now();
    Object.keys(j).forEach(k => { if (j[k][1] < now) delete j[k]; });
    // au plus 4 téléphones par personne et 150 jetons en tout (les plus anciens partent)
    const miens = Object.keys(j).filter(k => j[k][0] === id).sort((a, b) => j[a][1] - j[b][1]);
    while (miens.length >= 4) delete j[miens.shift()];
    const cles = Object.keys(j).sort((a, b) => j[a][1] - j[b][1]);
    while (cles.length >= 150) delete j[cles.shift()];
    const tok = Utilities.getUuid().replace(/-/g, '');
    j[tok] = [id, now + DUREE_JETON, empreinte(props.getProperty('PIN_' + id))];
    props.setProperty('JETONS', JSON.stringify(j));
    return tok;
  } finally { lock.releaseLock(); }
}

function definirPin(id, pin) {
  if (!/^\d{6}$/.test(String(pin))) throw new Error('Le code PIN doit faire exactement 6 chiffres.');
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SEL')) props.setProperty('SEL', Utilities.getUuid());
  const h = hashPin(String(pin)), all = props.getProperties();
  const autre = Object.keys(all).find(k => k.indexOf('PIN_') === 0 && k !== 'PIN_' + id && all[k] === h);
  if (autre) throw new Error('Ce code est déjà utilisé par quelqu\'un d\'autre : choisissez-en un autre.');
  props.setProperty('PIN_' + id, h);
}

// =====================================================================
// Accès aux onglets
// =====================================================================
function feuille(nom) {
  const sh = SpreadsheetApp.getActive().getSheetByName(nom);
  if (!sh) throw new Error('Onglet « ' + nom + ' » manquant : menu Suivi chantiers > 1. Installer.');
  return sh;
}
/** Charge un onglet d'éléments (une fois par requête) : { sh, nc, v (lignes), idx (id → n° de ligne) } */
function T(ctx, coll) {
  if (ctx.cache[coll]) return ctx.cache[coll];
  const sh = feuille(COLL[coll].onglet), nc = COLL[coll].cols.length + 2, n = sh.getLastRow();
  const v = n > 1 ? sh.getRange(2, 1, n - 1, nc).getValues() : [];
  const idx = {};
  v.forEach((r, i) => { idx[String(r[0])] = i; });
  return (ctx.cache[coll] = { sh: sh, nc: nc, v: v, idx: idx });
}
function objets(ctx, coll) {
  return T(ctx, coll).v.map(r => { try { return JSON.parse(r[r.length - 1]); } catch (e) { return null; } }).filter(Boolean);
}
function un(ctx, coll, id) {
  const t = T(ctx, coll), i = t.idx[String(id)];
  if (i == null) return null;
  try { return JSON.parse(t.v[i][t.nc - 1]); } catch (e) { return null; }
}
function noms(ctx) {
  if (ctx.N) return ctx.N;
  const P = {}, C = {};
  objets(ctx, 'personnes').forEach(p => { P[p.id] = p.nom; });
  objets(ctx, 'chantiers').forEach(c => { C[c.id] = c.nom; });
  const sp = { _depot: 'Dépôt / atelier', _bureau: 'Bureau / magasin' };
  return (ctx.N = { p: id => id ? (P[id] || '') : '', c: id => id ? (sp[id] || C[id] || '') : '' });
}
let dernierMaj = 0;
/** Enregistre un élément (ajout ou mise à jour de sa ligne) et le renvoie au téléphone. */
function put(ctx, coll, o) {
  const now = Date.now();
  o.maj = now > dernierMaj ? now : dernierMaj + 1; dernierMaj = o.maj;
  o.majPar = ctx.moi ? ctx.moi.id : 'proprietaire';
  const t = T(ctx, coll);
  if (coll === 'personnes' || coll === 'chantiers') ctx.N = null;
  const ligne = proteger(COLL[coll].lire(o, noms(ctx)).concat([new Date(o.maj), JSON.stringify(o)]));
  const i = t.idx[String(o.id)];
  if (i == null) { t.sh.getRange(t.v.length + 2, 1, 1, t.nc).setValues([ligne]); t.idx[String(o.id)] = t.v.length; t.v.push(ligne); }
  else { t.sh.getRange(i + 2, 1, 1, t.nc).setValues([ligne]); t.v[i] = ligne; }
  (ctx.out[coll] = ctx.out[coll] || []).push(o);
  return o;
}
function proteger(l) { return l.map(v => typeof v === 'string' && /^[=+\-@]/.test(v) ? "'" + v : v); }
function personne(id) { return un({ cache: {} }, 'personnes', id); }

function lireParams() {
  const v = feuille('Parametres').getDataRange().getValues(), p = {};
  PARAMS_DEFAUT.forEach(d => { p[d[0]] = d[1]; });
  for (let i = 1; i < v.length; i++) {
    const k = String(v[i][0]).trim(); if (!k) continue;
    p[k] = NUM_PARAMS.indexOf(k) >= 0 ? Number(String(v[i][1]).replace(',', '.')) : String(v[i][1]);
  }
  return p;
}
function log(ctx, action, chantierId, detail) { ctx.journal.push([action, chantierId || '', detail || '']); }
function ecrireJournal(ctx) {
  if (!ctx.journal.length) return;
  const sh = feuille('Journal'), N = noms(ctx);
  const l = ctx.journal.map(j => proteger([new Date(), ctx.moi ? ctx.moi.nom : 'propriétaire', j[0], N.c(j[1]), String(j[2]).slice(0, 500)]));
  sh.getRange(sh.getLastRow() + 1, 1, l.length, 5).setValues(l);
}

// ---------- utilitaires ----------
function txt(s, max) { return String(s == null ? '' : s).trim().slice(0, max || 500); }
function nb(v) { const n = parseFloat(String(v == null ? '' : v).replace(',', '.')); return isFinite(n) ? n : 0; }
function idOk(id) { const s = String(id || ''); if (!/^[A-Za-z0-9_\-]{4,80}$/.test(s)) throw new Error('Identifiant invalide.'); return s; }
function aujourdhui() { return Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd'); }
function addJours(s, n) { const d = new Date(s + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); }
function moisSuivant(m) { const y = +m.slice(0, 4), mo = +m.slice(5, 7); return mo === 12 ? (y + 1) + '-01' : y + '-' + String(mo + 1).padStart(2, '0'); }
function dateLimite(wk, p) { const j = Math.min(28, Math.max(1, Math.round(nb(p.butoir)) || 3)); return moisSuivant(wk.slice(0, 7)) + '-' + String(j).padStart(2, '0'); }
function uid() { return Utilities.getUuid().replace(/-/g, '').slice(0, 20); }

// =====================================================================
// Actions
// =====================================================================
function aConnexion(ctx) {
  premierAdmin(ctx);
  const jeton = ctx.auth.parPin ? creerJeton(ctx.moi.id) : ctx.auth.jeton;
  return { jeton: jeton, moi: ctx.moi, version: VERSION };
}

/** Tout ce qui a changé depuis la dernière synchro (depuis = 0 : premier chargement du téléphone). */
function aSync(ctx) {
  premierAdmin(ctx);
  placerChantiers(ctx);
  const depuis = Number(ctx.req.depuis) || 0, moi = ctx.moi, b = ctx.bureau;
  const records = {}, auj = aujourdhui();
  const loin = j => addJours(auj, -j);
  Object.keys(COLL).forEach(coll => {
    let l = objets(ctx, coll).filter(o => (o.maj || 0) > depuis);
    if (!depuis) l = l.filter(o => !o.supprime);
    if (coll === 'heures' || coll === 'corrections') {
      if (!b) l = l.filter(o => o.techId === moi.id);
      if (!depuis) l = l.filter(o => (o.date || o.wk || '') >= loin(b ? 420 : 130));
    }
    if (coll === 'bons') {
      if (!b) l = l.filter(o => (o.techIds || []).indexOf(moi.id) >= 0);
      if (!depuis) l = l.filter(o => (o.date || '') >= loin(b ? 420 : 200));
    }
    if (coll === 'signalements' && !depuis) l = l.filter(o => o.statut !== 'clos' || (o.maj || 0) > Date.now() - 120 * 86400000);
    records[coll] = l;
  });
  const r = { records: records, maintenant: Date.now(), params: ctx.params, moi: moi, version: VERSION };
  if (b) r.sante = lireSante(); // voyant « État de santé » : on lit seulement le dernier contrôle mis de côté
  return r;
}

// ---------- photos et signatures (dossier Drive, jamais publics) ----------
function dossierPhotos() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('DOSSIER_PHOTOS');
  if (id) { try { return DriveApp.getFolderById(id); } catch (e) { /* recréé ci-dessous */ } }
  const d = DriveApp.createFolder('Suivi chantiers PSD – photos');
  props.setProperty('DOSSIER_PHOTOS', d.getId());
  return d;
}
function lignePhoto(id) {
  const sh = feuille('Photos'), n = sh.getLastRow();
  if (n < 2) return null;
  const v = sh.getRange(2, 1, n - 1, 2).getValues();
  for (let i = 0; i < v.length; i++) if (String(v[i][0]) === id) return String(v[i][1]);
  return null;
}
function aPhotoEnvoyer(ctx) {
  const id = idOk(ctx.req.id);
  if (lignePhoto(id)) return { id: id };
  const type = /^image\/(jpeg|png)$/.test(ctx.req.type) ? ctx.req.type : 'image/jpeg';
  const data = String(ctx.req.data || '');
  if (data.length > 4000000) throw new Error('Photo trop lourde.');
  const blob = Utilities.newBlob(Utilities.base64Decode(data), type, id + (type === 'image/png' ? '.png' : '.jpg'));
  const f = dossierPhotos().createFile(blob);
  feuille('Photos').appendRow([id, f.getId(), new Date(), ctx.moi.nom]);
  return { id: id };
}
function aPhoto(ctx) {
  const id = idOk(ctx.req.id), did = lignePhoto(id);
  if (!did) throw new Error('Photo introuvable (pas encore envoyée par le téléphone qui l\'a prise ?)');
  const blob = DriveApp.getFileById(did).getBlob();
  return { id: id, type: blob.getContentType(), data: Utilities.base64Encode(blob.getBytes()) };
}

// ---------- distance par la route (un seul point GPS, jamais enregistré) ----------
function aDistance(ctx) {
  const d = ctx.req.depart, a = txt(ctx.req.arrivee, 300);
  if (!a) throw new Error('Adresse d\'arrivée manquante (renseignez l\'adresse du chantier).');
  let depart;
  if (d && typeof d === 'object' && isFinite(d.lat) && isFinite(d.lng)) depart = Number(d.lat).toFixed(5) + ',' + Number(d.lng).toFixed(5);
  else depart = txt(d, 300) || ctx.params.siege;
  const r = Maps.newDirectionFinder().setOrigin(depart).setDestination(a).setMode(Maps.DirectionFinder.Mode.DRIVING).setRegion('fr').getDirections();
  if (!r || !r.routes || !r.routes.length) throw new Error('Itinéraire introuvable : vérifiez l\'adresse.');
  const m = r.routes[0].legs.reduce((s, l) => s + l.distance.value, 0);
  return { km: Math.round(m / 1000) };
}

// Position d'une ADRESSE de chantier (pour la carte). Rien à voir avec la position des personnes.
function localiser(adresse) {
  if (!adresse) return { lat: null, lng: null };
  try {
    const r = Maps.newGeocoder().setRegion('fr').setLanguage('fr').setBounds(44.5, 5.3, 45.4, 6.3).geocode(adresse);
    const g = r && r.status === 'OK' && r.results && r.results[0] && r.results[0].geometry.location;
    return g ? { lat: Math.round(g.lat * 1e5) / 1e5, lng: Math.round(g.lng * 1e5) / 1e5 } : { lat: null, lng: null };
  } catch (e) { return { lat: null, lng: null }; }
}

function aJournal(ctx) {
  const sh = feuille('Journal'), n = sh.getLastRow();
  if (n < 2) return { lignes: [] };
  const k = Math.min(300, n - 1);
  const v = sh.getRange(n - k + 1, 1, k, 5).getValues().reverse();
  return { lignes: v.map(r => ({ at: r[0] instanceof Date ? r[0].getTime() : 0, qui: r[1], action: r[2], chantier: r[3], detail: r[4] })) };
}

// ---------- signalements ----------
const ETAPES = { signale: 'commande', commande: 'livre', livre: 'clos' };
const NOMS_ETAPES = { signale: 'Signalé', commande: 'Commandé', livre: 'Livré sur chantier', clos: 'Clos' };
function aSigEnregistrer(ctx) {
  const s = ctx.req.sig || {}, id = idOk(s.id), ex = un(ctx, 'signalements', id), moi = ctx.moi;
  if (ex && !ctx.bureau && (ex.techId !== moi.id || ex.statut !== 'signale')) throw new Error('Ce signalement est déjà pris en charge par le bureau : ajoutez plutôt un nouveau signalement.');
  const o = Object.assign({}, ex || {}, {
    id: id, type: s.type === 'probleme' ? 'probleme' : 'manque', chantierId: txt(s.chantierId, 80), autre: txt(s.autre, 200),
    designation: txt(s.designation, 300), qte: s.type === 'manque' ? nb(s.qte) || null : null, unite: txt(s.unite, 20),
    urgence: ['bloquant', 'semaine', 'normal'].indexOf(s.urgence) >= 0 ? s.urgence : 'semaine', passage: txt(s.passage, 10) || null,
    commentaire: txt(s.commentaire, 2000), photos: (s.photos || []).map(idOk).slice(0, 12),
  });
  if (!o.designation) throw new Error('Décrivez ce qui manque ou le problème.');
  if (!ex) {
    o.techId = estTech(moi) || !s.techId ? moi.id : txt(s.techId, 80);
    o.statut = 'signale'; o.createdAt = Number(s.createdAt) || Date.now();
    o.histo = [{ at: o.createdAt, statut: 'signale', acteur: moi.id, note: '' }];
    log(ctx, o.type === 'manque' ? 'Manque signalé' : 'Problème signalé', o.chantierId, o.designation);
  }
  put(ctx, 'signalements', o);
  return {};
}
function aSigEtape(ctx) {
  const s = un(ctx, 'signalements', idOk(ctx.req.id));
  if (!s) throw new Error('Signalement introuvable.');
  const vers = String(ctx.req.vers || ''), note = txt(ctx.req.note, 500);
  if (vers === 'note') { if (!note) return {}; }
  else if (vers === 'rouvrir') { if (s.statut !== 'clos') return {}; s.statut = 'signale'; }
  else { if (s.statut !== ctx.req.de || ETAPES[s.statut] !== vers) return {}; s.statut = vers; } // déjà fait sur un autre poste
  s.histo = (s.histo || []).concat([{ at: Date.now(), statut: s.statut, acteur: ctx.moi.id, note: vers === 'rouvrir' ? 'Rouvert' : note }]);
  if (vers === 'livre') s.livreLe = Date.now();
  put(ctx, 'signalements', s);
  log(ctx, vers === 'note' ? 'Note' : vers === 'rouvrir' ? 'Signalement rouvert' : NOMS_ETAPES[vers], s.chantierId, s.designation + (note ? ' — ' + note : ''));
  return {};
}

// ---------- heures ----------
function etatSemaine(ctx, techId, wk) {
  const docs = objets(ctx, 'heures').filter(h => h.techId === techId && !h.supprime && !h.vide && h.date >= wk && h.date <= addJours(wk, 6));
  const corr = objets(ctx, 'corrections').find(c => c.techId === techId && c.wk === wk && c.statut === 'acceptee');
  if (corr) return { verrou: false, corr: corr };
  if (docs.length && docs.every(h => h.valide)) return { verrou: 'valide' };
  if (aujourdhui() > dateLimite(wk, ctx.params)) return { verrou: 'butoir' };
  return { verrou: false };
}
function aHeuresSemaine(ctx) {
  const r = ctx.req, moi = ctx.moi, wk = txt(r.wk, 10);
  const techId = ctx.bureau && r.techId ? txt(r.techId, 80) : moi.id;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(wk)) throw new Error('Semaine invalide.');
  const st = etatSemaine(ctx, techId, wk);
  if (st.verrou && !ctx.bureau) throw new Error(st.verrou === 'valide' ? 'Semaine déjà validée par le bureau : utilisez « Signaler une erreur ».' : 'La date limite est passée pour ce mois : utilisez « Signaler une erreur ».');
  const p = ctx.params;
  let n = 0;
  (r.jours || []).forEach(j => {
    const date = txt(j.date, 10);
    if (date < wk || date > addJours(wk, 6)) return;
    const id = techId + '_' + date, ex = un(ctx, 'heures', id);
    const lignes = (j.lignes || []).filter(l => l.chantierId && nb(l.heures) > 0).slice(0, 12)
      .map(l => ({ chantierId: txt(l.chantierId, 80), heures: Math.min(24, nb(l.heures)), note: txt(l.note, 300), bonId: l.bonId ? txt(l.bonId, 80) : undefined }));
    if (!lignes.length) { if (ex && !ex.supprime) { ex.supprime = true; put(ctx, 'heures', ex); n++; } return; }
    const total = lignes.reduce((a, l) => a + l.heures, 0);
    put(ctx, 'heures', { id: id, techId: techId, date: date, lignes: lignes, total: total, panier: total > nb(p.panierH),
      envoye: !!r.envoyer || !!(ex && ex.envoye && !ex.supprime), valide: false });
    n++;
  });
  // Semaine envoyée sans aucune heure (congés, arrêt…) : petit repère pour le bureau
  const vid = techId + '_' + wk + '_semaine', exv = un(ctx, 'heures', vid);
  const aucune = !objets(ctx, 'heures').some(h => h.techId === techId && !h.vide && !h.supprime && h.date >= wk && h.date <= addJours(wk, 6));
  if (r.envoyer && aucune) put(ctx, 'heures', { id: vid, techId: techId, date: wk, lignes: [], total: 0, vide: true, envoye: true, valide: false });
  else if (exv && !exv.supprime && !aucune) { exv.supprime = true; put(ctx, 'heures', exv); }
  if (st.corr && r.envoyer) { st.corr.statut = 'terminee'; put(ctx, 'corrections', st.corr); }
  log(ctx, r.envoyer ? 'Heures envoyées' : 'Heures enregistrées', '', noms(ctx).p(techId) + ' · semaine du ' + wk);
  return { n: n };
}
function aHeuresValider(ctx) {
  const techId = txt(ctx.req.techId, 80), wk = txt(ctx.req.wk, 10);
  objets(ctx, 'heures').filter(h => h.techId === techId && !h.supprime && h.date >= wk && h.date <= addJours(wk, 6))
    .forEach(h => { h.valide = true; h.envoye = true; h.valideLe = Date.now(); h.valideBy = ctx.moi.id; put(ctx, 'heures', h); });
  log(ctx, 'Heures validées', '', noms(ctx).p(techId) + ' · semaine du ' + wk);
  return {};
}
function aCorrDemander(ctx) {
  const id = idOk(ctx.req.id), msg = txt(ctx.req.message, 1000), wk = txt(ctx.req.wk, 10);
  if (!msg) throw new Error('Expliquez en quelques mots ce qui est faux.');
  if (un(ctx, 'corrections', id)) return {};
  put(ctx, 'corrections', { id: id, techId: ctx.moi.id, wk: wk, message: msg, statut: 'demande', createdAt: Date.now() });
  log(ctx, 'Erreur d\'heures signalée', '', ctx.moi.nom + ' · semaine du ' + wk + ' — ' + msg);
  return {};
}
function aCorrTraiter(ctx) {
  const c = un(ctx, 'corrections', idOk(ctx.req.id));
  if (!c || c.statut !== 'demande') return {};
  const ok = !!ctx.req.accepter;
  c.statut = ok ? 'acceptee' : 'refusee'; c.reponse = txt(ctx.req.reponse, 500); c.traiteLe = Date.now(); c.traiteBy = ctx.moi.id;
  put(ctx, 'corrections', c);
  if (ok) objets(ctx, 'heures').filter(h => h.techId === c.techId && !h.supprime && h.date >= c.wk && h.date <= addJours(c.wk, 6))
    .forEach(h => { h.valide = false; h.envoye = false; put(ctx, 'heures', h); });
  log(ctx, ok ? 'Semaine rouverte pour correction' : 'Correction refusée', '', noms(ctx).p(c.techId) + ' · semaine du ' + c.wk + (c.reponse ? ' — ' + c.reponse : ''));
  return {};
}

// ---------- bons d'intervention et PV ----------
function aBonEnregistrer(ctx) {
  const b = ctx.req.bon || {}, id = idOk(b.id), ex = un(ctx, 'bons', id), moi = ctx.moi;
  if (ex && ex.statut === 'signe') throw new Error('Ce bon est déjà signé : il ne peut plus être modifié.');
  const techIds = (b.techIds || []).map(x => txt(x, 80)).filter(Boolean).slice(0, 6);
  if (!ctx.bureau && techIds.indexOf(moi.id) < 0) throw new Error('Cochez-vous dans les techniciens du bon.');
  if (!techIds.length) throw new Error('Cochez au moins un technicien.');
  const valider = !!ctx.req.valider;
  if (valider && !b.signature) throw new Error('Faites signer le client avant de valider.');
  if (valider && !txt(b.signataire, 100)) throw new Error('Indiquez le nom du signataire.');
  const ch = b.chantierId ? un(ctx, 'chantiers', b.chantierId) : null;
  // Numéro unique : si un autre bon porte déjà ce numéro (deux téléphones hors ligne), on ajoute une lettre
  let numero = txt(b.numero, 30) || 'BI';
  const pris = {}; objets(ctx, 'bons').forEach(x => { if (x.id !== id && !x.supprime) pris[x.numero] = 1; });
  if (pris[numero]) { let k = 0; while (pris[numero + String.fromCharCode(66 + k)]) k++; numero = numero + String.fromCharCode(66 + k); }
  const o = Object.assign({}, ex || {}, {
    id: id, type: b.type === 'pv' ? 'pv' : 'intervention', numero: numero, chantierId: txt(b.chantierId, 80),
    client: txt(b.client, 200) || (ch ? ch.client || '' : ''), adresse: txt(b.adresse, 300) || (ch ? ch.adresse || '' : ''),
    date: txt(b.date, 10), techIds: techIds, heures: nb(b.heures), km: nb(b.km), travaux: txt(b.travaux, 4000),
    pieces: (b.pieces || []).filter(p => p.designation || p.photo || p.ref).slice(0, 60).map(p => ({
      designation: txt(p.designation, 200), ref: txt(p.ref, 100), qte: nb(p.qte), unite: txt(p.unite, 10) || 'u',
      photo: p.photo ? idOk(p.photo) : null, pa: ex && ex.pieces ? (ex.pieces.find(q => q.photo && q.photo === p.photo) || {}).pa : undefined })),
    reserves: txt(b.reserves, 2000), signataire: txt(b.signataire, 100), signature: b.signature ? idOk(b.signature) : null,
    statut: valider ? 'signe' : 'brouillon', signeLe: valider ? Date.now() : null,
  });
  if (!ex) { o.createdAt = Date.now(); o.createdBy = moi.id; }
  put(ctx, 'bons', o);
  log(ctx, valider ? (o.type === 'pv' ? 'PV signé' : 'Bon signé') : 'Bon enregistré', o.chantierId, o.numero + ' · ' + o.client);
  return { numero: numero };
}
function aBonPieces(ctx) {
  const b = un(ctx, 'bons', idOk(ctx.req.id));
  if (!b) throw new Error('Bon introuvable.');
  const i = Number(ctx.req.i), p = (b.pieces || [])[i];
  if (!p) return {};
  const ch = ctx.req.champs || {};
  if ('designation' in ch) p.designation = txt(ch.designation, 200);
  if ('qte' in ch) p.qte = nb(ch.qte);
  if ('pa' in ch) p.pa = ch.pa === '' || ch.pa == null ? null : nb(ch.pa);
  put(ctx, 'bons', b);
  return {};
}
function aBonExporte(ctx) { const b = un(ctx, 'bons', idOk(ctx.req.id)); if (b && !b.exporte) { b.exporte = Date.now(); put(ctx, 'bons', b); log(ctx, 'Export Sage', b.chantierId, b.numero); } return {}; }
function aBonSupprimer(ctx) { const b = un(ctx, 'bons', idOk(ctx.req.id)); if (b && !b.supprime) { b.supprime = true; put(ctx, 'bons', b); log(ctx, 'Bon supprimé', b.chantierId, b.numero); } return {}; }

// ---------- chantiers, matériel, équipe, réglages ----------
function aChantierEnregistrer(ctx) {
  const c = ctx.req.chantier || {}, id = idOk(c.id), ex = un(ctx, 'chantiers', id);
  const o = Object.assign({}, ex || {}, { id: id, nom: txt(c.nom, 150), devis: txt(c.devis, 40), client: txt(c.client, 200), adresse: txt(c.adresse, 300),
    chef: txt(c.chef, 100), km: c.km === '' || c.km == null ? null : nb(c.km), statut: c.statut === 'termine' ? 'termine' : 'encours', notes: txt(c.notes, 2000) });
  if (!o.nom) throw new Error('Donnez un nom au chantier.');
  if (!ex) o.createdAt = Date.now();
  if (!ex || ex.adresse !== o.adresse || ex.lat == null) Object.assign(o, localiser(o.adresse)); // place le chantier sur la carte
  put(ctx, 'chantiers', o);
  log(ctx, ex ? 'Chantier modifié' : 'Chantier créé', id, o.nom);
  return {};
}
function aMaterielEnregistrer(ctx) {
  const m = ctx.req.item || {}, id = idOk(m.id), ex = un(ctx, 'materiel', id);
  let o;
  if (!ctx.bureau) { // le technicien ne fait que cocher « chargé »
    if (!ex) throw new Error('Réservé au bureau.');
    o = Object.assign({}, ex, { charge: !!m.charge, chargePar: m.charge ? ctx.moi.id : null, chargeLe: m.charge ? Date.now() : null });
  } else {
    o = Object.assign({}, ex || {}, { id: id, chantierId: txt(m.chantierId, 80), designation: txt(m.designation, 200), qte: m.qte === '' || m.qte == null ? null : nb(m.qte),
      unite: txt(m.unite, 10) || 'u', note: txt(m.note, 300), charge: !!m.charge });
    if (o.charge && !(ex && ex.charge)) { o.chargePar = ctx.moi.id; o.chargeLe = Date.now(); }
    if (!o.charge) { o.chargePar = null; o.chargeLe = null; }
    if (!o.designation) throw new Error('Désignation manquante.');
    if (!ex) o.createdAt = Date.now();
  }
  put(ctx, 'materiel', o);
  return {};
}
function aMaterielSupprimer(ctx) { const m = un(ctx, 'materiel', idOk(ctx.req.id)); if (m && !m.supprime) { m.supprime = true; put(ctx, 'materiel', m); } return {}; }
function aPersonneEnregistrer(ctx) {
  const p = ctx.req.personne || {}, id = idOk(p.id), ex = un(ctx, 'personnes', id);
  const o = Object.assign({}, ex || {}, { id: id, nom: txt(p.nom, 80), role: ROLES.indexOf(p.role) >= 0 ? p.role : 'technicien',
    niveau: txt(p.niveau, 30), binome: txt(p.binome, 80), actif: p.actif !== false });
  if (!o.nom) throw new Error('Nom manquant.');
  if (ex && ex.id === ctx.moi.id && !estBureau(o)) throw new Error('Vous ne pouvez pas retirer votre propre accès bureau.');
  // Seul un administrateur coche « Administrateur » ou modifie la fiche d'un administrateur
  if (estAdmin(ctx.moi)) o.admin = p.admin === true;
  else {
    if (ex && ex.admin) throw new Error('Seul un administrateur peut modifier cette fiche.');
    if (ex && ex.id !== ctx.moi.id && ex.role !== 'technicien') throw new Error('Seul un administrateur peut modifier la fiche d\'une personne du bureau ou d\'un chef d\'équipe.');
    if (o.role !== 'technicien' && !(ex && ex.id === ctx.moi.id)) throw new Error('Seul un administrateur peut donner l\'accès bureau ou chef d\'équipe.');
    o.admin = false;
  }
  if (ex && ex.id === ctx.moi.id && ex.admin && !o.admin) throw new Error('Vous ne pouvez pas retirer vos propres droits d\'administrateur : demandez à un autre administrateur.');
  if (ex && ex.id === ctx.moi.id && o.actif === false) throw new Error('Vous ne pouvez pas vous désactiver vous-même.');
  if (!ex) o.createdAt = Date.now();
  put(ctx, 'personnes', o);
  log(ctx, ex ? 'Personne modifiée' : 'Personne ajoutée', '', o.nom + ' (' + o.role + ')');
  return {};
}
function aPersonnePin(ctx) {
  const p = un(ctx, 'personnes', idOk(ctx.req.id));
  if (!p) throw new Error('Personne introuvable.');
  if (p.id !== ctx.moi.id && !estAdmin(ctx.moi) && (p.admin || p.role !== 'technicien')) throw new Error('Seul un administrateur peut changer le code d\'une personne du bureau ou d\'un chef d\'équipe.');
  definirPin(p.id, String(ctx.req.pin || '').trim());
  p.pinDefini = true; put(ctx, 'personnes', p);
  log(ctx, 'Code PIN défini', '', p.nom);
  return {};
}
function aParamsEnregistrer(ctx) {
  const v = ctx.req.params || {}, sh = feuille('Parametres'), d = sh.getDataRange().getValues();
  Object.keys(v).forEach(k => {
    const def = PARAMS_DEFAUT.find(x => x[0] === k); if (!def) return;
    const val = NUM_PARAMS.indexOf(k) >= 0 ? nb(v[k]) : txt(v[k], 300);
    let i = d.findIndex(r => String(r[0]).trim() === k);
    if (i < 0) { sh.appendRow([k, val, def[2]]); d.push([k, val, def[2]]); } else sh.getRange(i + 1, 2).setValue(val);
  });
  log(ctx, 'Réglages modifiés', '', '');
  return { params: lireParams() };
}

// ---------- données d'exemple (pour essayer) ----------
function aDemoCharger(ctx) {
  const auj = aujourdhui(), lun = lundi(auj), D = { demo: true };
  const T_ = [['Exemple · Marc', 'Confirmé'], ['Exemple · Sofiane', 'Novice'], ['Exemple · Léa', 'Confirmé']].map(x => put(ctx, 'personnes', Object.assign({ id: 'ex' + uid(), nom: x[0], role: 'technicien', niveau: x[1], actif: true }, D)).id);
  // Clients fictifs, communes autour de La Mure ; position = centre de la commune (approximatif)
  const C = [['Exemple · Rénovation SDB Martin', 'M. Martin', 'Rue du Breuil, 38350 La Mure', 'Marc', 1, 'DE26-0142', 44.9035, 5.7845],
    ['Exemple · PAC air/eau SCI Les Prés', 'SCI Les Prés', 'Route de la Mure, 38350 Susville', 'Léa', 4, 'DE26-0150', 44.9170, 5.7690],
    ['Exemple · Plomberie neuf 4 logements', 'Promoteur Exemple', 'Lotissement Les Hauts, 38119 Pierre-Châtel', 'Marc', 9, 'DE26-0131', 44.9590, 5.7690],
    ['Exemple · Chaudière granulés gîte', 'Gîte Exemple', 'Route du Lac, 38220 Laffrey', 'Léa', 16, 'DE26-0155', 45.0045, 5.7670],
    ['Exemple · Fuite cuisine Mme Rossi', 'Mme Rossi', 'Place de la Mairie, 38770 La Motte-d\'Aveillans', 'Marc', 10, '', 44.9600, 5.7390],
    ['Exemple · Ballon thermodynamique M. Faure', 'M. Faure', 'Grande Rue, 38710 Mens', 'Léa', 30, 'DE26-0158', 44.8160, 5.7500]]
    .map(x => put(ctx, 'chantiers', Object.assign({ id: 'ex' + uid(), nom: x[0], client: x[1], adresse: x[2], chef: x[3], km: x[4], devis: x[5], lat: x[6], lng: x[7], statut: 'encours' }, D)).id);
  const now = Date.now();
  [[C[0], 'manque', 'Raccords à sertir 16 mm (coudes)', 12, 'u', 'bloquant', T_[0], 4, 'signale'], [C[0], 'manque', 'Siphon de sol inox 150', 1, 'u', 'semaine', T_[1], 3, 'livre'],
    [C[1], 'probleme', 'Évacuation des condensats impossible côté garage', null, 'u', 'semaine', T_[2], 1, 'signale'], [C[2], 'manque', 'Couronne multicouche 20 mm', 2, 'couronne', 'normal', T_[0], 6, 'commande'],
    [C[3], 'manque', 'Vase d\'expansion 18 L', 1, 'u', 'semaine', T_[2], 2, 'commande'], [C[4], 'probleme', 'Vanne d\'arrêt générale grippée, client à prévenir', null, 'u', 'bloquant', T_[1], 0, 'signale']]
    .forEach(x => {
      const at = now - x[7] * 86400000, h = [{ at: at, statut: 'signale', acteur: x[6], note: '' }];
      if (x[8] !== 'signale') h.push({ at: at + 86400000, statut: 'commande', acteur: ctx.moi.id, note: 'Commandé chez le négoce' });
      if (x[8] === 'livre') h.push({ at: at + 2 * 86400000, statut: 'livre', acteur: ctx.moi.id, note: 'Déposé au chantier' });
      put(ctx, 'signalements', Object.assign({ id: 'ex' + uid(), chantierId: x[0], type: x[1], designation: x[2], qte: x[3], unite: x[4], urgence: x[5], techId: x[6], statut: x[8], createdAt: at, histo: h, photos: [], livreLe: x[8] === 'livre' ? at + 2 * 86400000 : null }, D));
    });
  [[T_[0], 0, [[C[0], 8, 'Dépose baignoire']]], [T_[0], 1, [[C[0], 5, 'Alimentations'], [C[2], 4, 'Réseau EF/EC lot 2']]], [T_[1], 0, [[C[0], 8, 'Dépose, gravats']]], [T_[2], 0, [['_depot', 1, 'Chargement'], [C[1], 7.5, 'Pose unité extérieure']]]]
    .forEach(x => {
      const d = addJours(lun, x[1]); if (d > auj) return;
      const lignes = x[2].map(l => ({ chantierId: l[0], heures: l[1], note: l[2] })), total = lignes.reduce((a, l) => a + l.heures, 0);
      put(ctx, 'heures', Object.assign({ id: x[0] + '_' + d, techId: x[0], date: d, lignes: lignes, total: total, panier: total > nb(ctx.params.panierH), envoye: false, valide: false }, D));
    });
  put(ctx, 'bons', Object.assign({ id: 'ex' + uid(), type: 'intervention', numero: 'BI-EX-001', chantierId: C[0], client: 'M. Martin', adresse: 'Rue du Breuil, 38350 La Mure', date: auj, techIds: [T_[0]], heures: 1.5, km: 1,
    travaux: 'Remplacement du siphon de lavabo existant (fuite), reprise du joint de la bonde.', pieces: [{ designation: 'Siphon lavabo à culot démontable', ref: 'Nicoll 0201066', qte: 1, unite: 'u', photo: null, pa: 7.4 }],
    reserves: '', signataire: '', signature: null, statut: 'brouillon', createdAt: now }, D));
  [['Tube multicouche 16 mm', 50, 'm'], ['Raccords à sertir 16 mm', 30, 'u'], ['Receveur extra-plat 90×120', 1, 'u'], ['Mitigeur thermostatique douche', 1, 'u']]
    .forEach((x, i) => put(ctx, 'materiel', Object.assign({ id: 'ex' + uid(), chantierId: C[0], designation: x[0], qte: x[1], unite: x[2], charge: i < 2, chargePar: i < 2 ? T_[0] : null, chargeLe: i < 2 ? now : null }, D)));
  log(ctx, 'Exemples chargés', '', '3 techniciens, 6 chantiers');
  return {};
}
function aDemoEffacer(ctx) {
  let n = 0;
  Object.keys(COLL).forEach(coll => objets(ctx, coll).forEach(o => { if (o.demo && !o.supprime) { o.supprime = true; put(ctx, coll, o); n++; } }));
  log(ctx, 'Exemples effacés', '', n + ' éléments');
  return { n: n };
}
function lundi(s) { const d = new Date(s + 'T12:00:00Z'); const k = (d.getUTCDay() + 6) % 7; d.setUTCDate(d.getUTCDate() - k); return d.toISOString().slice(0, 10); }

// =====================================================================
// Voyant « État de santé » (bureau)
// - pendant chaque demande : compteurs légers par heure (cache), jamais une ligne par demande ;
// - toutes les 30 min (déclencheur, menu du Sheet) : controleSante() calcule et met le résultat de côté ;
// - la page du bureau lit seulement ce résultat (dans la synchro) ; elle passe au gris s'il a plus d'1 h.
// Il surveille la SANTÉ de l'outil, pas l'exactitude des calculs.
// =====================================================================
const SANTE = {
  // seuils de départ, à régler après la période d'observation (orange si ≥ orange ; rouge si > rouge)
  rapidite: { orange: 3, rouge: 10 },        // secondes (médiane)
  taille: { orange: 20000, rouge: 40000 },   // lignes au total dans le classeur
  erreurs: { orange: 3, rouge: 10 },         // erreurs serveur inattendues sur 24 h
  sauvegarde: { orange: 8, rouge: 15 },      // jours depuis la dernière copie Excel
  drive: { orange: 70, rouge: 90 },          // % de l'espace Google utilisé
  occupeRouge: 5,              // « Serveur occupé » 5 fois en 24 h → rouge
  boucleRouge: 5,              // la même erreur 5 fois en 3 h → rouge
  minMesures: 30, minHeures: 6, // pour juger « sur une journée entière »
  retour: 0.85,                // pour redescendre : repasser nettement sous le seuil (−15 %)
  froid: 10 * 60000,           // 1re action après 10 min de calme = démarrage à froid, pas comptée
  observation: 21,             // jours d'observation : le voyant reste discret
  testMin: 15,                 // durée du faux orange de « Tester l'alerte »
};
const SANS_DUREE = ['photo_envoyer', 'photo', 'distance']; // naturellement plus longues : hors rapidité
const TEXTES_SANTE = {
  rapidite: { nom: 'Rapidité des actions', aide: 'Temps que met le serveur pour répondre (médiane sur 24 h, sans compter la première action après une pause).',
    0: ['Les actions répondent normalement.', ''],
    1: ['Depuis au moins une journée, les actions prennent plus de 3 secondes.', 'Rien d\'urgent. C\'est souvent le classeur qui grossit : prévoir l\'archivage des chantiers terminés, et prévenir Emilien pour regarder.'],
    2: ['Les actions prennent plus de 10 secondes, ou le serveur répond souvent « Serveur occupé ».', 'Rien n\'est perdu : les téléphones gardent les saisies en attente et les renvoient tout seuls. Éviter les gros envois de photos pendant quelques heures et archiver les vieux chantiers. Si ça dure plus d\'une journée : passer au plan B (Firebase).'] },
  taille: { nom: 'Taille des données', aide: 'Nombre total de lignes dans le classeur Google : plus il y en a, plus chaque action est longue.',
    0: ['Le classeur a une taille confortable.', ''],
    1: ['Le classeur dépasse 20 000 lignes : l\'appli va ralentir petit à petit.', 'Pas urgent : prévoir un archivage des chantiers terminés dans les prochaines semaines.'],
    2: ['Le classeur dépasse 40 000 lignes : l\'appli risque de devenir lente ou de refuser des actions.', 'Archiver vite : faire une copie Excel (menu Suivi chantiers > Sauvegarder maintenant), puis sortir les chantiers terminés et le vieux journal du classeur.'] },
  erreurs: { nom: 'Erreurs du serveur', aide: 'Erreurs inattendues sur 24 h (pas les codes PIN faux ni les champs mal remplis).',
    0: ['Pas d\'erreur inquiétante.', ''],
    1: ['Le serveur a eu plusieurs erreurs inattendues en 24 h.', 'Souvent passager (Google a parfois des ratés). Si ça dure, transmettre à Emilien le message d\'erreur affiché ci-dessus.'],
    2: ['Beaucoup d\'erreurs, ou la même erreur en boucle : quelque chose est cassé.', 'Rien n\'est perdu : les saisies restent en attente sur les téléphones. Transmettre tout de suite le message d\'erreur à Emilien. Si ça dure plus d\'une journée, reprendre la feuille d\'heures papier en attendant.'] },
  sauvegarde: { nom: 'Sauvegarde du lundi', aide: 'Date de la dernière copie Excel dans le dossier Drive « Suivi chantiers PSD – sauvegardes ».',
    0: ['La sauvegarde est à jour.', ''],
    1: ['La copie Excel du lundi n\'est pas passée cette semaine.', 'Dans le Google Sheet : menu Suivi chantiers > Sauvegarder maintenant. Si la sauvegarde automatique n\'est pas activée, l\'activer depuis le même menu.'],
    2: ['Pas de copie Excel depuis plus de 15 jours (ou jamais).', 'Tout de suite : dans le Google Sheet, menu Suivi chantiers > Sauvegarder maintenant, puis « Activer la sauvegarde automatique ». Vérifier ensuite que la copie arrive bien sur le PC du bureau.'] },
  drive: { nom: 'Espace Drive', aide: 'Place utilisée sur le compte Google gratuit (15 Go partagés entre Gmail, Drive et les photos de l\'appli).',
    0: ['Il reste de la place.', ''],
    1: ['L\'espace Google se remplit.', 'Prévoir du ménage : vider la corbeille du Drive, supprimer les gros mails inutiles, ranger les vieilles photos sur le PC du bureau.'],
    2: ['Plus de 90 % de l\'espace est utilisé : une fois plein, les photos ne pourront plus être enregistrées.', 'Tout de suite : vider la corbeille du Drive et les gros mails, déplacer les vieilles photos sur le PC du bureau. Sinon, prendre un abonnement Google payant le temps de faire le ménage.'] },
};

function cleHeure(t) { return 'sante_' + Utilities.formatDate(new Date(t), TZ, 'yyyyMMddHH'); }
function lireJSON(props, k) { try { return JSON.parse(props.getProperty(k) || 'null'); } catch (e) { return null; } }
function fmtN(n) { return String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ' '); }
function fmtS(x) { return x == null ? '—' : (Math.round(x * 10) / 10).toFixed(1).replace('.', ',') + ' s'; }
/** Médiane pondérée de couples [valeur, poids] */
function medianeP(pts) {
  if (!pts.length) return null;
  const s = pts.slice().sort((a, b) => a[0] - b[0]), tot = s.reduce((a, p) => a + p[1], 0);
  let c = 0; for (let i = 0; i < s.length; i++) { c += s[i][1]; if (c >= tot / 2) return s[i][0]; }
  return s[s.length - 1][0];
}
function echantillon(d, n) { const s = d.slice().sort((x, y) => x - y); if (s.length <= n) return s; const o = []; for (let i = 0; i < n; i++) o.push(s[Math.floor((i + 0.5) * s.length / n)]); return o; }
/** Erreur imprévue (bug, panne Google) ≠ erreur normale (code faux, champ manquant, droits) */
function erreurServeur(err) {
  if (err && err.name && err.name !== 'Error') return true; // TypeError, Exception Google…
  return /Exception|Service|quota|too many|trop de fois|timed? ?out|temporair|interne|internal|inaccessible|manquant : menu/i.test(String(err && err.message || err));
}

/** Appelé après chaque demande : une lecture et une écriture du cache, rien de plus. */
function noterMesure(ms, err, action) {
  const cache = CacheService.getScriptCache(), t = Date.now(), cle = cleHeure(t);
  const v = cache.getAll(['sante_dern', cle]);
  let b = null; try { b = JSON.parse(v[cle] || 'null'); } catch (e) { b = null; }
  b = b || { n: 0, d: [], o: 0, e: 0, m: {} };
  const froid = !v.sante_dern || t - Number(v.sante_dern) > SANTE.froid;
  b.n++;
  if (err) {
    const msg = String(err && err.message || err).slice(0, 70);
    if (/Serveur occupé/.test(msg)) b.o++;
    else if (erreurServeur(err)) { b.e++; if (b.m[msg] || Object.keys(b.m).length < 5) b.m[msg] = (b.m[msg] || 0) + 1; }
  } else if (!froid && SANS_DUREE.indexOf(action) < 0 && b.d.length < 150) b.d.push(Math.round(ms / 100) / 10);
  const o = { sante_dern: String(t) }; o[cle] = JSON.stringify(b);
  cache.putAll(o, 21600);
}

/** Recopie les compteurs du cache (6 h max) dans les propriétés (durables), sur 26 heures glissantes. */
function relevesHeures(props, t) {
  const h = lireJSON(props, 'SANTE_H') || {}, cles = [];
  for (let i = 0; i < 26; i++) cles.push(cleHeure(t - i * 3600000));
  const c = CacheService.getScriptCache().getAll(cles);
  cles.forEach(k => { if (!c[k]) return; try { const b = JSON.parse(c[k]); h[k] = { n: b.n, nd: b.d.length, d: echantillon(b.d, 20), o: b.o, e: b.e, m: b.m }; } catch (e) { /* ignoré */ } });
  Object.keys(h).forEach(k => { if (cles.indexOf(k) < 0) delete h[k]; });
  try { props.setProperty('SANTE_H', JSON.stringify(h)); } catch (e) { /* trop gros : on garde l'ancien */ }
  return { h: h, cles: cles };
}

function cRapidite(R) {
  const s = SANTE.rapidite, pts = [], recents = [];
  let heures = 0, nb = 0, nRec = 0, occ = 0;
  R.cles.slice(0, 24).forEach((k, i) => {
    const b = R.h[k]; if (!b) return;
    occ += b.o || 0;
    if (!b.d || !b.d.length) return;
    const nd = b.nd || b.d.length, w = nd / b.d.length;
    heures++; nb += nd; if (i < 3) nRec += nd;
    b.d.forEach(x => { pts.push([x, w]); if (i < 3) recents.push([x, w]); });
  });
  const med = medianeP(pts), med3 = medianeP(recents), assez = nb >= SANTE.minMesures && heures >= SANTE.minHeures;
  const niveau = (assez && med > s.rouge) || (nRec >= 10 && med3 > s.rouge) || occ >= SANTE.occupeRouge ? 2 : assez && med >= s.orange ? 1 : 0;
  return { id: 'rapidite', valeur: med, seuils: s, instable: true, niveau: niveau,
    mesure: nb ? 'Médiane sur 24 h : ' + fmtS(med) + ' (' + nb + ' action' + (nb > 1 ? 's' : '') + ' mesurée' + (nb > 1 ? 's' : '') + (assez ? '' : ', pas encore assez pour juger') + ')' + (occ ? ' · « Serveur occupé » : ' + occ + ' fois' : '') : 'Pas encore de mesure' };
}
function cTaille() {
  let tot = 0, gros = null;
  SpreadsheetApp.getActive().getSheets().forEach(sh => { const n = Math.max(0, sh.getLastRow() - 1); tot += n; if (!gros || n > gros[1]) gros = [sh.getName(), n]; });
  const s = SANTE.taille;
  return { id: 'taille', valeur: tot, seuils: s, niveau: tot > s.rouge ? 2 : tot >= s.orange ? 1 : 0,
    mesure: fmtN(tot) + ' lignes au total' + (gros && gros[1] ? ' (onglet le plus gros : ' + gros[0] + ', ' + fmtN(gros[1]) + ')' : '') };
}
function cErreurs(R) {
  const s = SANTE.erreurs, m24 = {}, m3 = {};
  let tot = 0;
  R.cles.slice(0, 24).forEach((k, i) => {
    const b = R.h[k]; if (!b) return;
    tot += b.e || 0;
    Object.keys(b.m || {}).forEach(x => { m24[x] = (m24[x] || 0) + b.m[x]; if (i < 3) m3[x] = (m3[x] || 0) + b.m[x]; });
  });
  const boucle = Object.keys(m3).some(x => m3[x] >= SANTE.boucleRouge), top = Object.keys(m24).sort((a, b) => m24[b] - m24[a])[0];
  return { id: 'erreurs', valeur: tot, seuils: s, instable: true, niveau: tot > s.rouge || boucle ? 2 : tot >= s.orange ? 1 : 0,
    mesure: tot ? tot + ' erreur' + (tot > 1 ? 's' : '') + ' en 24 h' + (top ? ' · la plus fréquente : « ' + top + ' » (' + m24[top] + ' fois)' : '') : 'Aucune erreur en 24 h' };
}
function cSauvegarde(props, t) {
  let der = Number(props.getProperty('SAUVEGARDE_OK')) || 0;
  if (!der) { // copies faites avant le voyant : on regarde le dossier
    try { const id = props.getProperty('DOSSIER_SAUVEGARDES'); if (id) { const it = DriveApp.getFolderById(id).getFiles(); while (it.hasNext()) der = Math.max(der, it.next().getDateCreated().getTime()); } } catch (e) { /* dossier introuvable */ }
    if (der) props.setProperty('SAUVEGARDE_OK', String(der));
  }
  let auto = null; try { auto = ScriptApp.getProjectTriggers().some(x => x.getHandlerFunction() === 'sauvegarder'); } catch (e) { auto = null; }
  const s = SANTE.sauvegarde, j = der ? (t - der) / 86400000 : null, jj = j == null ? 0 : Math.floor(j);
  return { id: 'sauvegarde', valeur: j == null ? 999 : j, seuils: s, niveau: j == null || j > s.rouge ? 2 : j >= s.orange ? 1 : 0,
    mesure: (der ? 'Dernière copie le ' + Utilities.formatDate(new Date(der), TZ, 'dd/MM/yyyy') + (jj ? ' (il y a ' + jj + ' jour' + (jj > 1 ? 's' : '') + ')' : ' (aujourd\'hui)') : 'Aucune sauvegarde trouvée')
      + (auto === false ? ' · sauvegarde automatique pas activée' : '') };
}
function cDrive() {
  let u, l;
  try { u = DriveApp.getStorageUsed(); l = DriveApp.getStorageLimit(); } catch (e) { return { id: 'drive', niveau: null, mesure: 'Mesure impossible pour le moment' }; }
  if (!(l > 0)) return { id: 'drive', niveau: 0, valeur: 0, mesure: 'Espace sans limite' };
  const p = u / l * 100, s = SANTE.drive, go = x => (x / 1073741824).toFixed(1).replace('.', ',');
  return { id: 'drive', valeur: p, seuils: s, niveau: p > s.rouge ? 2 : p >= s.orange ? 1 : 0, mesure: Math.round(p) + ' % utilisé (' + go(u) + ' Go sur ' + go(l) + ' Go, Gmail compris)' };
}

/** Le contrôle complet (déclencheur toutes les 30 min, ou bouton de l'admin). */
function controleSante(opt) {
  opt = opt && typeof opt === 'object' && opt.test ? opt : {};
  const props = PropertiesService.getScriptProperties(), t = Date.now();
  if (!props.getProperty('SANTE_DEBUT')) props.setProperty('SANTE_DEBUT', String(t));
  const debut = Number(props.getProperty('SANTE_DEBUT')), avant = lireJSON(props, 'SANTE') || {}, prev = {};
  (avant.controles || []).forEach(c => { prev[c.id] = c; });
  const R = relevesHeures(props, t);
  const liste = [cRapidite(R), cTaille(), cErreurs(R), cSauvegarde(props, t), cDrive()];
  liste.forEach(c => {
    const p = prev[c.id] || {}, pn = p.niveau || 0;
    c.brut = c.niveau;
    if (c.niveau == null) { /* mesure impossible : affiché en gris */ }
    // pas d'alerte sur un incident isolé : il faut deux contrôles d'affilée
    else if (c.niveau > pn && c.instable) c.niveau = Math.max(pn, Math.min(c.niveau, p.brut || 0));
    // pas de clignotement : pour redescendre, il faut repasser nettement sous le seuil
    else if (c.niveau < pn && c.seuils && c.valeur != null && c.valeur >= c.seuils[pn === 2 ? 'rouge' : 'orange'] * SANTE.retour) c.niveau = pn;
    const tx = TEXTES_SANTE[c.id];
    c.nom = tx.nom; c.aide = tx.aide;
    const l = tx[c.niveau == null ? 0 : c.niveau];
    c.explication = c.niveau == null ? 'Impossible de vérifier ce point pour le moment.' : l[0]; c.conseil = c.niveau == null ? '' : l[1];
  });
  const test = lireJSON(props, 'SANTE_TEST');
  if (test && test.jusqua > t) liste.push({ id: 'test', nom: 'Test de l\'alerte', niveau: 1, jusqua: test.jusqua,
    mesure: 'Lancé par ' + test.par + ' à ' + Utilities.formatDate(new Date(test.at), TZ, 'HH:mm'),
    explication: 'Faux orange, pour vérifier que le voyant et le mail fonctionnent. Il s\'arrête tout seul vers ' + Utilities.formatDate(new Date(test.jusqua), TZ, 'HH:mm') + '.',
    conseil: 'Rien à faire : vérifier juste que la pastille est passée à l\'orange et que le mail est arrivé.' });
  const niv = liste.filter(c => c.niveau != null).map(c => c.niveau);
  let declencheur = null; try { declencheur = ScriptApp.getProjectTriggers().some(x => x.getHandlerFunction() === 'controleSante'); } catch (e) { declencheur = null; }
  const res = { at: t, version: VERSION, niveau: niv.length ? Math.max.apply(null, niv) : null, declencheur: declencheur,
    observation: t < debut + SANTE.observation * 86400000 ? debut + SANTE.observation * 86400000 : 0,
    controles: liste.map(c => ({ id: c.id, nom: c.nom, niveau: c.niveau, brut: c.brut, mesure: c.mesure, explication: c.explication, conseil: c.conseil, aide: c.aide, jusqua: c.jusqua })) };
  res.histo = historiqueSante(props, t, liste);
  // mails : un seul par problème (au passage au rouge), un point chaque lundi, et le test
  const mails = lireJSON(props, 'SANTE_MAILS') || {}, nouveaux = [];
  liste.forEach(c => { if (c.id === 'test' || c.niveau == null) return; if (c.niveau === 2) { if (mails[c.id] !== 2) nouveaux.push(c); } else delete mails[c.id]; });
  if (nouveaux.length && envoyerMailSante('🔴 Suivi chantiers : ' + nouveaux.map(c => c.nom.toLowerCase()).join(', ') + ' à traiter vite', nouveaux, res)) nouveaux.forEach(c => { mails[c.id] = 2; });
  props.setProperty('SANTE_MAILS', JSON.stringify(mails));
  if (opt.test) res.mailTest = envoyerMailSante('🟠 Suivi chantiers : TEST de l\'alerte (rien à faire)', liste.filter(c => c.id === 'test'), res);
  const auj = aujourdhui();
  if (!opt.test && lundi(auj) === auj && Number(Utilities.formatDate(new Date(t), TZ, 'HH')) >= 8 && t - Number(props.getProperty('SANTE_HEBDO') || 0) > 6 * 86400000) {
    const pb = liste.filter(c => c.niveau);
    if (envoyerMailSante(pb.length ? 'Suivi chantiers : point de la semaine (' + pb.length + ' point' + (pb.length > 1 ? 's' : '') + ' à surveiller)' : '✅ Suivi chantiers : tout est vert', liste, res)) props.setProperty('SANTE_HEBDO', String(t));
  }
  try { props.setProperty('SANTE', JSON.stringify(Object.assign({}, res, { mailTest: undefined }))); } catch (e) { /* trop gros : jamais vu */ }
  return res;
}
/** Un relevé par jour (30 jours) : sert à régler les seuils après la période d'observation. */
function historiqueSante(props, t, liste) {
  const h = (lireJSON(props, 'SANTE_HISTO') || []).filter(x => x && x.j), j = Utilities.formatDate(new Date(t), TZ, 'yyyy-MM-dd'), v = {};
  liste.forEach(c => { v[c.id] = c; });
  const r = { j: j, r: v.rapidite && v.rapidite.mesure, l: v.taille && v.taille.mesure && v.taille.mesure.split(' lignes')[0], e: v.erreurs && v.erreurs.mesure && v.erreurs.mesure.split(' · ')[0], d: v.drive && v.drive.mesure && v.drive.mesure.split(' (')[0] };
  const i = h.findIndex(x => x.j === j);
  if (i >= 0) h[i] = r; else h.push(r);
  const garde = h.slice(-30);
  try { props.setProperty('SANTE_HISTO', JSON.stringify(garde)); } catch (e) { /* ignoré */ }
  return garde.slice(-14).reverse();
}
function destinataireSante() { try { return SpreadsheetApp.getActive().getOwner().getEmail(); } catch (e) { return ''; } }
function envoyerMailSante(sujet, liste, res) {
  const dest = destinataireSante(); if (!dest) return false;
  const pastille = n => n == null ? '⚪' : n === 2 ? '🔴' : n === 1 ? '🟠' : '🟢';
  const corps = ['Voyant « État de santé » de Suivi chantiers PSD — contrôle du ' + Utilities.formatDate(new Date(res.at), TZ, 'dd/MM/yyyy à HH:mm'), '']
    .concat(liste.map(c => [pastille(c.niveau) + ' ' + c.nom + ' : ' + c.mesure, '   ' + c.explication].concat(c.conseil ? ['   ' + (c.niveau === 2 ? 'Plan de secours : ' : c.niveau === 1 ? 'À prévoir : ' : '') + c.conseil] : []).join('\n')))
    .concat(['', 'Un seul mail par problème ; un point chaque lundi pour prouver que le contrôle tourne.', 'Le voyant surveille la santé de l\'outil, pas l\'exactitude des calculs.', 'Appli : https://psdlamuresav.github.io/suivi-chantiers/']).join('\n');
  try { MailApp.sendEmail(dest, sujet, corps); return true; } catch (e) { return false; }
}
/** Dernier contrôle mis de côté, sans un test d'alerte déjà terminé (il s'arrête à l'heure, sans attendre le contrôle suivant). */
function lireSante() {
  const s = lireJSON(PropertiesService.getScriptProperties(), 'SANTE');
  if (!s || !s.controles || !s.controles.some(c => c.id === 'test' && !(c.jusqua > Date.now()))) return s;
  s.controles = s.controles.filter(c => c.id !== 'test');
  const niv = s.controles.filter(c => c.niveau != null).map(c => c.niveau);
  s.niveau = niv.length ? Math.max.apply(null, niv) : null;
  return s;
}
function aSanteTest(ctx) {
  const props = PropertiesService.getScriptProperties();
  if (ctx.req.arret) { props.deleteProperty('SANTE_TEST'); controleSante(); return { sante: lireSante(), arret: true }; }
  props.setProperty('SANTE_TEST', JSON.stringify({ jusqua: Date.now() + SANTE.testMin * 60000, par: ctx.moi.nom, at: Date.now() }));
  const r = controleSante({ test: true });
  return { sante: lireSante(), mail: !!r.mailTest };
}
function aSanteControle() { controleSante(); return { sante: lireSante() }; }
function menuSanteAuto() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'controleSante').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('controleSante').timeBased().everyMinutes(30).create();
  controleSante();
  SpreadsheetApp.getUi().alert('Voyant « État de santé » activé ✔\n\nUn contrôle tourne toutes les 30 minutes. La pastille « Santé » apparaît à côté de « À jour », pour le bureau seulement.\n'
    + 'Un mail arrive au propriétaire de ce classeur quand un point passe au rouge (une seule fois par problème), et un point chaque lundi.\n\n'
    + 'Période d\'observation de 3 semaines : ensuite, on règle les seuils sur les vrais chiffres.');
}

// =====================================================================
// Menu du Google Sheet (pour le propriétaire du compte)
// =====================================================================
function onOpen() {
  SpreadsheetApp.getUi().createMenu('Suivi chantiers')
    .addItem('1. Installer les onglets', 'menuInstaller')
    .addItem('2. Ajouter une personne du bureau (avec son code PIN)', 'menuBureau')
    .addItem('3. Changer le code PIN de quelqu\'un', 'menuPin')
    .addSeparator()
    .addItem('Sauvegarder maintenant (copie Excel dans Drive)', 'menuSauvegarder')
    .addItem('Activer la sauvegarde automatique (chaque lundi)', 'menuSauvegardeAuto')
    .addSeparator()
    .addItem('Activer le voyant « État de santé » (contrôle toutes les 30 min)', 'menuSanteAuto')
    .addToUi();
}
function installerOnglets() {
  const ss = SpreadsheetApp.getActive();
  const tous = {};
  Object.keys(COLL).forEach(k => { tous[COLL[k].onglet] = COLL[k].cols.concat(['maj', 'json']); });
  Object.keys(AUTRES_ONGLETS).forEach(k => { tous[k] = AUTRES_ONGLETS[k]; });
  Object.keys(tous).forEach(nom => {
    let sh = ss.getSheetByName(nom);
    if (!sh) sh = ss.insertSheet(nom);
    sh.getRange(1, 1, 1, tous[nom].length).setValues([tous[nom]]).setFontWeight('bold');
    sh.setFrozenRows(1);
    sh.getRange('A:A').setNumberFormat('@');
  });
  ['Feuille 1', 'Feuille1', 'Sheet1'].forEach(nom => { const sh = ss.getSheetByName(nom); if (sh && sh.getLastRow() <= 1 && ss.getSheets().length > 1) ss.deleteSheet(sh); });
  const sh = feuille('Parametres'), d = sh.getDataRange().getValues(), deja = {};
  d.forEach(r => { deja[String(r[0]).trim()] = 1; });
  const nv = PARAMS_DEFAUT.filter(p => !deja[p[0]]);
  if (nv.length) sh.getRange(sh.getLastRow() + 1, 1, nv.length, 3).setValues(nv);
  const props = PropertiesService.getScriptProperties();
  if (!props.getProperty('SEL')) props.setProperty('SEL', Utilities.getUuid());
  dossierPhotos();
}
function menuInstaller() {
  installerOnglets();
  SpreadsheetApp.getUi().alert('Onglets installés ✔\n\nÉtape suivante : menu Suivi chantiers > 2. Ajouter une personne du bureau.');
}
function menuBureau() {
  const ui = SpreadsheetApp.getUi();
  const r1 = ui.prompt('Personne du bureau', 'Prénom et nom :', ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK || !r1.getResponseText().trim()) return;
  const r2 = ui.prompt('Code PIN de ' + r1.getResponseText().trim(), 'Exactement 6 chiffres. Il n\'est affiché nulle part : notez-le sur papier.', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  const ctx = { cache: {}, out: {}, journal: [], moi: null };
  const id = 'p' + uid();
  try { definirPin(id, r2.getResponseText().trim()); } catch (e) { ui.alert(e.message); return; }
  put(ctx, 'personnes', { id: id, nom: txt(r1.getResponseText(), 80), role: 'bureau', actif: true, pinDefini: true, admin: aucunAdmin(ctx), createdAt: Date.now() });
  ctx.journal.push(['Personne du bureau ajoutée', '', r1.getResponseText().trim()]); ecrireJournal(ctx);
  ui.alert('Ajouté ✔\n\nCette personne peut se connecter à l\'appli avec son code. Les techniciens s\'ajoutent ensuite depuis l\'appli (Équipe).');
}
function menuPin() {
  const ui = SpreadsheetApp.getUi(), ctx = { cache: {}, out: {}, journal: [], moi: null };
  const ps = objets(ctx, 'personnes').filter(p => !p.supprime);
  if (!ps.length) { ui.alert('Personne dans l\'onglet Personnes.'); return; }
  const r1 = ui.prompt('Changer un code PIN', 'Nom exact de la personne :\n' + ps.map(p => '• ' + p.nom).join('\n'), ui.ButtonSet.OK_CANCEL);
  if (r1.getSelectedButton() !== ui.Button.OK) return;
  const p = ps.find(x => x.nom.toLowerCase() === r1.getResponseText().trim().toLowerCase());
  if (!p) { ui.alert('Nom introuvable.'); return; }
  const r2 = ui.prompt('Nouveau code PIN de ' + p.nom, 'Exactement 6 chiffres.', ui.ButtonSet.OK_CANCEL);
  if (r2.getSelectedButton() !== ui.Button.OK) return;
  try { definirPin(p.id, r2.getResponseText().trim()); } catch (e) { ui.alert(e.message); return; }
  p.pinDefini = true; put(ctx, 'personnes', p);
  ctx.journal.push(['Code PIN changé', '', p.nom]); ecrireJournal(ctx);
  ui.alert('Code changé ✔ (ses téléphones devront retaper le nouveau code).');
}

// ---------- sauvegarde : copie Excel (.xlsx) dans un dossier Drive ----------
function sauvegarder() {
  const ss = SpreadsheetApp.getActive(), props = PropertiesService.getScriptProperties();
  let dossier = null; const id = props.getProperty('DOSSIER_SAUVEGARDES');
  if (id) { try { dossier = DriveApp.getFolderById(id); } catch (e) { dossier = null; } }
  if (!dossier) { dossier = DriveApp.createFolder('Suivi chantiers PSD – sauvegardes'); props.setProperty('DOSSIER_SAUVEGARDES', dossier.getId()); }
  const url = 'https://docs.google.com/spreadsheets/d/' + ss.getId() + '/export?format=xlsx';
  const blob = UrlFetchApp.fetch(url, { headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() } }).getBlob();
  blob.setName('Suivi chantiers ' + Utilities.formatDate(new Date(), TZ, 'yyyy-MM-dd') + '.xlsx');
  dossier.createFile(blob);
  props.setProperty('SAUVEGARDE_OK', String(Date.now())); // pour le voyant « État de santé »
  return dossier.getName();
}
function menuSauvegarder() { const n = sauvegarder(); SpreadsheetApp.getUi().alert('Copie Excel enregistrée dans le dossier Drive « ' + n + ' » ✔'); }
function menuSauvegardeAuto() {
  ScriptApp.getProjectTriggers().filter(t => t.getHandlerFunction() === 'sauvegarder').forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('sauvegarder').timeBased().onWeekDay(ScriptApp.WeekDay.MONDAY).atHour(6).create();
  SpreadsheetApp.getUi().alert('Sauvegarde automatique activée ✔\n\nChaque lundi vers 6 h, une copie Excel part dans le dossier Drive « Suivi chantiers PSD – sauvegardes ».\nAvec « Google Drive pour ordinateur », ce dossier se recopie aussi sur le PC du bureau.');
}
