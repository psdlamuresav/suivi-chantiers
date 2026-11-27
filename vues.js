// Suivi chantiers PSD — écrans (terrain et bureau) et réactions aux boutons.
/* global S, R, L, byId, $, esc, ico, iso, mondayOf, addDays, fdate, fdateL, fdt, num, fhm, fq, ago, uid, monthLabel, prevMonth,
   initiales, prenom, J7, J3, chName, techName, estBureau, estTech, terrain, envoyer, api, toast, render, weekDocs, calcWeek,
   monthWeeks, deadlineOf, openCorr, weekSent, weekState, dueWeeks, openSigs, aPreciser, imgPhoto, ajouterPhoto, remplacerPhoto,
   hydraterPhotos, synchroniser, deconnecter, appliquerTheme, persister, OUTILS, SPECIAUX, IDB, estAdmin, etatSante, majSante, santeActuelle */
'use strict';

const URG = { bloquant: ['Bloquant', 'bad'], semaine: ['Cette semaine', 'warn'], normal: ['Pas urgent', 'brand'] };
const ST = { signale: ['Signalé', 'bad'], commande: ['Commandé', 'warn'], livre: ['Livré sur chantier', 'ok'], clos: ['Clos', ''] };
const NEXT = { signale: ['commande', 'Marquer commandé'], commande: ['livre', 'Livré sur chantier'], livre: ['clos', 'Clore'] };
const chip = (t, c) => `<span class="chip ${c || ''}">${esc(t)}</span>`;
const act = () => L('chantiers').filter(c => c.statut !== 'termine').sort((a, b) => a.nom.localeCompare(b.nom));
const opts = (sel, avecSpeciaux) => `<option value="">Chantier…</option>${act().map(c => `<option value="${esc(c.id)}" ${sel === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}${avecSpeciaux ? Object.entries(SPECIAUX).map(([k, v]) => `<option value="${k}" ${sel === k ? 'selected' : ''}>${v}</option>`).join('') : ''}`;
const techs = () => L('personnes').filter(p => p.actif !== false && (p.role === 'technicien' || p.role === 'chef')).sort((a, b) => a.nom.localeCompare(b.nom));
const attente = o => o && o._attente ? ' <span class="chip">en attente d\'envoi</span>' : '';

/* ---------- brouillons gardés sur le téléphone (appel entrant, page fermée…) ---------- */
const cleDraft = k => 'sc-draft-' + k + '-' + (S.moi ? S.moi.id : '');
function garderDraft() { const d = S.draft; if (!d || (d.kind !== 'sig' && d.kind !== 'bon')) return; try { localStorage.setItem(cleDraft(d.kind), JSON.stringify(d)); } catch (e) { /* plein */ } }
function lireDraft(k) { try { const v = localStorage.getItem(cleDraft(k)); return v ? JSON.parse(v) : null; } catch (e) { return null; } }
function jeterDraft(k) { localStorage.removeItem(cleDraft(k)); }

/* ---------- rappels et dates limites ---------- */
function rappel(me) {
  const t = iso(new Date()), prev = prevMonth(t.slice(0, 7)), dl = deadlineOf(prev);
  const debut = mondayOf(S.moi.createdAt || 0), miss = (m) => dueWeeks(m).filter(w => w >= debut && !weekSent(me, w));
  let out = '';
  if (t <= dl) {
    const m = miss(prev);
    if (m.length) { const n = Math.round((new Date(dl + 'T12:00:00') - new Date(t + 'T12:00:00')) / 86400000);
      out += `<div class="card warn"><b>${n <= 0 ? 'Dernier jour' : `Il vous reste ${n} jour${n > 1 ? 's' : ''}`} pour vos heures de ${monthLabel(prev)}</b><span class="small">${m.length} semaine${m.length > 1 ? 's' : ''} pas encore envoyée${m.length > 1 ? 's' : ''} : du ${m.map(fdate).join(', du ')}. Merci !</span></div>`; }
  }
  const cur = miss(t.slice(0, 7)).filter(w => addDays(w, 7) <= t);
  if (cur.length) out += `<div class="card tint small">Pensez à envoyer ${cur.length > 1 ? 'vos semaines' : 'votre semaine'} du ${cur.map(fdate).join(', du ')} quand vous avez un moment.</div>`;
  return out;
}

/* ---------- carte des chantiers (Leaflet + fond OpenStreetMap, gratuit et sans clé) ---------- */
// On ne place que les ADRESSES des chantiers : la position des personnes n'est jamais affichée ni enregistrée.
const itineraire = c => 'https://www.google.com/maps/dir/?api=1&destination=' + encodeURIComponent(c.lat != null ? c.lat + ',' + c.lng : c.adresse || '');
function blocCarte() {
  const ch = act(), sans = ch.filter(c => c.lat == null).length;
  if (!ch.length) return '';
  return `<div class="card carte-card"><div id="carte" class="carte" role="region" aria-label="Carte des chantiers"></div>
    <p class="tiny muted">${navigator.onLine ? '' : 'Pas de réseau : le fond de carte s\'affichera au retour du réseau. '}Touchez un point pour voir le chantier et lancer l'itinéraire.${sans ? ` ${sans} chantier${sans > 1 ? 's' : ''} sans position (adresse à préciser dans la fiche).` : ''}</p></div>`;
}
function monterCarte() {
  const el = $('carte'), LF = window.leaflet;
  if (!el) return;
  if (!LF) { el.innerHTML = '<p class="muted small" style="padding:16px">Carte indisponible pour le moment.</p>'; return; }
  const moi = terrain() ? chantierDuJour(S.moi.id) : null;
  const bloque = new Set(openSigs().filter(s => s.urgence === 'bloquant').map(s => s.chantierId));
  const pts = act().filter(c => c.lat != null);
  const carte = LF.map(el, { zoomControl: true, attributionControl: true, scrollWheelZoom: false });
  LF.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 18, attribution: '© OpenStreetMap' }).addTo(carte);
  pts.forEach(c => {
    const cl = bloque.has(c.id) ? 'bad' : c.id === moi ? 'moi' : '';
    const icone = LF.divIcon({ className: 'pt-carte ' + cl, html: '<span></span>', iconSize: [26, 26], iconAnchor: [13, 13], popupAnchor: [0, -12] });
    LF.marker([c.lat, c.lng], { icon: icone, title: c.nom }).addTo(carte).bindPopup(
      `<b>${esc(c.nom)}</b><br><span class="small">${esc([c.client, c.adresse].filter(Boolean).join(' · '))}</span>
      ${bloque.has(c.id) ? '<br><span class="chip bad">Signalement bloquant</span>' : ''}
      <div class="row" style="margin-top:8px;gap:6px"><button class="sm" data-act="ouvrirChantier" data-id="${esc(c.id)}">Fiche</button>
      <a class="btn sm" href="${esc(itineraire(c))}" target="_blank" rel="noopener">Itinéraire</a></div>`);
  });
  // garder le zoom et la position quand l'écran se met à jour
  if (S.carteVue) carte.setView(S.carteVue.c, S.carteVue.z);
  else if (pts.length > 1) carte.fitBounds(pts.map(c => [c.lat, c.lng]), { padding: [30, 30], maxZoom: 13 });
  else carte.setView(pts.length ? [pts[0].lat, pts[0].lng] : [44.9035, 5.7845], 12); // La Mure par défaut
  carte.on('moveend', () => { S.carteVue = { c: carte.getCenter(), z: carte.getZoom() }; });
  // Leaflet empêche les clics de sortir de la bulle : on branche « Fiche » directement
  carte.on('popupopen', e => { const b = e.popup.getElement().querySelector('[data-act="ouvrirChantier"]');
    if (b) b.onclick = () => { S.sel = b.dataset.id; location.hash = '#chantier'; }; });
}

/* ================= TERRAIN ================= */
function chantierDuJour(me) {
  const t = iso(new Date());
  const h = S.draft && S.draft.kind === 'hrs' ? null : L('heures').find(x => x.techId === me && x.date === t && !x.vide);
  if (h && h.lignes && h.lignes[0] && !SPECIAUX[h.lignes[0].chantierId]) return h.lignes[0].chantierId;
  const b = L('bons').filter(x => (x.techIds || []).includes(me) && x.chantierId).sort((a, c) => (c.date || '').localeCompare(a.date || ''))[0];
  if (b && b.date >= addDays(t, -7)) return b.chantierId;
  const hs = L('heures').filter(x => x.techId === me && !x.vide && x.date >= addDays(t, -7)).sort((a, c) => c.date.localeCompare(a.date));
  for (const x of hs) for (const l of x.lignes || []) if (!SPECIAUX[l.chantierId] && byId('chantiers', l.chantierId)) return l.chantierId;
  return null;
}
function vAccueil() {
  const me = S.moi.id;
  const mine = L('signalements').filter(s => s.techId === me && s.statut !== 'clos').sort((a, b) => b.createdAt - a.createdAt);
  const nouveaux = mine.filter(s => s.statut === 'livre' && !S.vusLivres[s.id]);
  const wk = mondayOf(new Date()), tot = weekDocs(me, wk).reduce((a, x) => a + num(x.total), 0);
  const brou = L('bons').filter(b => (b.techIds || []).includes(me) && b.statut === 'brouillon').length;
  const cid = chantierDuJour(me), ch = byId('chantiers', cid);
  const mat = ch ? L('materiel').filter(m => m.chantierId === ch.id) : [];
  return `<div class="hello"><div class="avatar">${esc(initiales(S.moi.nom))}</div><div><p class="small muted">${esc(fdateL(iso(new Date())))}</p><h1>Bonjour ${esc(prenom(S.moi.nom))}</h1></div></div>
  ${rappel(me)}
  ${nouveaux.map(s => `<div class="card ok"><div class="row">${ico('truck')}<div class="grow"><b>Livré sur le chantier</b><div class="small">${esc(s.designation)} · ${esc(chName(s.chantierId))}</div></div></div></div>`).join('')}
  ${ch ? `<a class="card tint" href="#chantier" data-act="ouvrirChantier" data-id="${esc(ch.id)}" style="text-decoration:none;color:inherit"><span class="small" style="color:var(--brand)">Mon chantier en ce moment</span>
    <b style="font-size:18px">${esc(ch.nom)}</b><span class="small muted">${ico('pin').replace('<svg', '<svg style="width:15px;height:15px;vertical-align:-2px"')} ${esc(ch.adresse || 'adresse non renseignée')}</span>
    ${mat.length ? `<span class="small">${mat.filter(m => m.charge).length}/${mat.length} article${mat.length > 1 ? 's' : ''} de la liste matériel chargé${mat.length > 1 ? 's' : ''}</span>` : ''}</a>` : ''}
  <div class="tiles">
    <button class="tile t-bad" data-act="go" data-v="signaler" data-type="manque">${ico('package')}<b>Il manque</b><span>Pièce, matériel, outil</span></button>
    <button class="tile t-warn" data-act="go" data-v="signaler" data-type="probleme">${ico('alert')}<b>Problème</b><span>Imprévu, accès, client</span></button>
    <button class="tile t-brand" data-act="go" data-v="mes-heures">${ico('clock')}<b>Mes heures</b><span>Cette semaine : ${fhm(tot)}</span></button>
    <button class="tile t-ok" data-act="newBon">${ico('sign')}<b>Bon / PV</b><span>${brou ? `${brou} brouillon${brou > 1 ? 's' : ''}` : 'À faire signer'}</span></button>
  </div>
  <div class="sect"><h2>Mes demandes en cours</h2><span class="small faint">${mine.length}</span></div>
  ${mine.length ? `<div class="card"><div class="list">${mine.map(s => { const st = ST[s.statut] || ST.signale;
    return `<div class="li"><span class="dot ${st[1]}"></span><div class="grow"><div class="t">${esc(s.designation)}${s.qte ? ` <span class="muted mono small">× ${fq(s.qte)} ${esc(s.unite || '')}</span>` : ''}</div>
      <div class="small muted">${esc(chName(s.chantierId) === '—' ? s.autre || '' : chName(s.chantierId))} · ${s.statut === 'livre' ? 'livré ' + ago(s.livreLe || s.maj) : 'signalé ' + ago(s.createdAt)}</div></div>
      ${s.statut === 'livre' ? `<span class="chip ok">${ico('check').replace('<svg', '<svg style="width:14px;height:14px"')} Livré</span>` : chip(st[0], st[1])}${attente(s)}</div>`; }).join('')}</div></div>`
    : `<p class="muted small">Rien en attente. Ce que vous signalez reste ici jusqu'à ce que le bureau le clôture ; quand c'est livré, ça passe en vert.</p>`}
  <div class="sect"><h2>Chantiers en cours</h2></div>
  ${blocCarte()}
  <div class="card"><div class="list">${act().map(c => `<div class="li click" data-act="ouvrirChantier" data-id="${esc(c.id)}"><div class="grow"><div class="t">${esc(c.nom)}</div><div class="small muted">${esc(c.adresse || c.client || '')}</div></div>${ico('right').replace('<svg', '<svg style="width:18px;height:18px;color:var(--faint)"')}</div>`).join('') || '<p class="muted small">Aucun chantier en cours.</p>'}</div></div>`;
}

/* ---------- signaler ---------- */
function nouveauSig(type) { return { kind: 'sig', id: 'sg' + uid(), type: type || 'manque', chantierId: '', autre: '', designation: '', qte: 1, unite: 'u', urgence: 'semaine', passage: '', commentaire: '', photos: [] }; }
function vSignaler() {
  if (!S.draft || S.draft.kind !== 'sig') { const sv = lireDraft('sig'); S.draft = sv ? Object.assign(sv, { restored: true }) : nouveauSig(S.sigType); }
  const d = S.draft;
  return `<a class="back" href="#accueil">${ico('left').replace('<svg', '<svg style="width:18px;height:18px"')} Accueil</a>
  <form class="card" id="fSig">
    <h1>Signaler</h1>
    ${d.restored ? `<div class="card warn row between"><span class="small">Signalement pas encore envoyé, retrouvé tel que vous l'aviez laissé.</span><button type="button" class="sm" data-act="sigReset">Repartir de zéro</button></div>` : ''}
    <div class="seg" role="radiogroup" aria-label="Type"><label><input type="radio" name="sg-type" value="manque" ${d.type === 'manque' ? 'checked' : ''}>Il manque quelque chose</label><label><input type="radio" name="sg-type" value="probleme" ${d.type === 'probleme' ? 'checked' : ''}>Problème sur le chantier</label></div>
    <label class="f">Chantier<select id="sg-ch"><option value="">Choisir…</option>${act().map(c => `<option value="${esc(c.id)}" ${d.chantierId === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}<option value="_autre" ${d.chantierId === '_autre' ? 'selected' : ''}>Autre (préciser)</option></select></label>
    <label class="f" id="sg-autre-w" ${d.chantierId === '_autre' ? '' : 'hidden'}>Lequel ?<input id="sg-autre" value="${esc(d.autre)}" placeholder="Nom du client, adresse"></label>
    <label class="f"><span id="sg-des-l">${d.type === 'manque' ? 'Ce qui manque' : 'Le problème en quelques mots'}</span><input id="sg-des" value="${esc(d.designation)}" placeholder="${d.type === 'manque' ? 'Raccords à sertir 16 mm, siphon de sol…' : 'Évacuation non conforme, fuite sur l\'existant…'}"></label>
    <div class="grid" id="sg-q-w" ${d.type === 'manque' ? '' : 'hidden'}><label class="f">Quantité<input id="sg-q" type="number" min="0" step="any" inputmode="decimal" value="${esc(d.qte)}"></label>
      <label class="f">Unité<select id="sg-u">${['u', 'm', 'lot', 'boîte', 'couronne', 'kg'].map(u => `<option ${d.unite === u ? 'selected' : ''}>${u}</option>`).join('')}</select></label></div>
    <div class="f">Urgence</div>
    <div class="seg">${Object.entries(URG).map(([k, v]) => `<label><input type="radio" name="sg-urg" value="${k}" ${d.urgence === k ? 'checked' : ''}>${v[0]}</label>`).join('')}</div>
    <label class="f">Prochain passage prévu sur ce chantier<input id="sg-pass" type="date" value="${esc(d.passage)}"></label>
    <label class="f">Précisions<textarea id="sg-com" placeholder="Référence, marque, où c'est, ce qui a été dit au client…">${esc(d.commentaire)}</textarea></label>
    <div class="row between"><span class="f">Photos</span><label class="btn sm">${ico('camera')} Ajouter<input type="file" accept="image/*" capture="environment" id="sg-photo" hidden multiple></label></div>
    <div class="thumbs" id="sg-thumbs">${thumbsEdit(d.photos, 'sg')}</div>
    <button class="primary big" type="submit">Envoyer au bureau</button>
  </form>`;
}
function thumbsEdit(ids, k) { return ids.map((id, i) => `<div class="ph">${imgPhoto(id)}<button type="button" class="x" data-act="phDel" data-k="${k}" data-i="${i}" aria-label="Retirer la photo">✕</button><button type="button" class="ed" data-act="phEdit" data-k="${k}" data-i="${i}" aria-label="Entourer quelque chose">${ico('pen')}</button></div>`).join(''); }
function readSig() {
  const d = S.draft; if (!d || d.kind !== 'sig' || !$('fSig')) return;
  d.type = document.querySelector('input[name="sg-type"]:checked')?.value || 'manque'; d.chantierId = $('sg-ch').value; d.autre = $('sg-autre').value.trim();
  d.designation = $('sg-des').value.trim(); d.qte = num($('sg-q').value); d.unite = $('sg-u').value; d.urgence = document.querySelector('input[name="sg-urg"]:checked')?.value || 'semaine';
  d.passage = $('sg-pass').value; d.commentaire = $('sg-com').value.trim();
}

/* ---------- mes heures (pré-remplies depuis les bons, jamais l'inverse) ---------- */
function lignesDesBons(me, date) {
  return L('bons').filter(b => (b.techIds || []).includes(me) && b.date === date && num(b.heures) > 0 && b.chantierId)
    .map(b => ({ chantierId: b.chantierId, heures: num(b.heures), note: (b.type === 'pv' ? 'PV ' : 'Bon ') + b.numero, bonId: b.id, prefill: true }));
}
function vMesHeures() {
  const me = S.moi.id, wk = S.week;
  if (!S.draft || S.draft.kind !== 'hrs' || S.draft.wk !== wk || S.draft.tech !== me) {
    const docs = weekDocs(me, wk);
    S.draft = { kind: 'hrs', wk, tech: me, days: [...Array(6)].map((_, i) => { const d = addDays(wk, i), x = docs.find(y => y.date === d);
      return { date: d, lignes: x ? (x.lignes || []).map(l => Object.assign({}, l)) : lignesDesBons(me, d) }; }) };
  }
  const d = S.draft, st = weekState(me, wk), bloque = st.locked, envoye = weekSent(me, wk);
  const totals = d.days.map(x => x.lignes.reduce((a, l) => a + num(l.heures), 0)), c = calcWeek(totals);
  const pre = d.days.some(x => x.lignes.some(l => l.prefill));
  return `<div class="row between"><h1>Mes heures</h1>
    <div class="wk"><button type="button" class="icon" data-act="hwk" data-n="-7" aria-label="Semaine précédente">${ico('left')}</button><span class="mono small">${fdate(wk)} → ${fdate(addDays(wk, 5))}</span><button type="button" class="icon" data-act="hwk" data-n="7" aria-label="Semaine suivante">${ico('right')}</button></div></div>
  ${rappel(me)}${weekBanner(me, wk, st, envoye)}
  ${pre && !bloque ? `<div class="card tint small">Des heures ont été reprises de vos bons (en bleu). Vérifiez, complétez (trajet, dépôt…), puis enregistrez.</div>` : ''}
  <form id="fHrs" class="stack">
  ${d.days.map((day, i) => `<div class="card day"><div class="day-h"><b>${J7[i]} <span class="muted small mono">${fdate(day.date)}</span></b>
      <span class="row" style="gap:6px"><span class="mono">${fhm(totals[i])}</span>${totals[i] > R().panierH ? chip('Panier', 'brand') : ''}</span></div>
    ${day.lignes.map((l, j) => `<div class="hline"><select data-h="${i}-${j}-c" ${bloque ? 'disabled' : ''} aria-label="Chantier">${opts(l.chantierId, true)}</select>
      <input type="number" min="0" max="16" step="0.25" inputmode="decimal" data-h="${i}-${j}-h" value="${esc(l.heures)}" ${bloque ? 'disabled' : ''} aria-label="Heures">
      <input class="hn" data-h="${i}-${j}-n" value="${esc(l.note || '')}" placeholder="Travail fait (facultatif)" ${bloque ? 'disabled' : ''} aria-label="Travail fait">
      ${bloque ? '' : `<button type="button" class="ghost icon" data-act="hdel" data-i="${i}" data-j="${j}" aria-label="Retirer">✕</button>`}</div>${l.prefill ? `<span class="prefill">Repris de ${esc(l.note)}</span>` : ''}`).join('')}
    ${bloque ? '' : `<div><button type="button" class="sm" data-act="hadd" data-i="${i}">+ Ajouter un chantier</button></div>`}</div>`).join('')}
  <div class="card"><div class="calc"><div><span>Total</span><b>${fhm(c.total)}</b></div><div><span>Normales</span><b>${fhm(c.normales)}</b></div><div><span>Majorées 25 %</span><b>${fhm(c.maj25)}</b></div><div><span>Compteur</span><b>${fhm(c.compteur)}</b></div><div><span>Paniers</span><b>${c.paniers}</b></div></div>
    <p class="tiny muted">Calcul indicatif : ${R().base} h normales, majorées à 25 % jusqu'à ${R().seuil25} h, au-delà au compteur ; un panier par journée de plus de ${R().panierH} h.</p>
    ${bloque ? '' : `<div class="row"><button type="submit">Enregistrer</button><button type="button" class="primary" data-act="hsend">Envoyer au bureau</button></div>`}</div>
  </form>
  <div class="card"><h2>Ma feuille d'heures (PDF)</h2><div class="row"><select id="myMonth" style="width:auto">${[iso(new Date()).slice(0, 7), prevMonth(iso(new Date()).slice(0, 7))].map(m => `<option value="${m}" ${m === S.month ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select><button class="sm" data-act="pdfMine">${ico('download')} Télécharger</button></div></div>`;
}
function weekBanner(me, wk, st, envoye) {
  const dem = L('corrections').filter(c => c.techId === me && c.wk === wk).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (st.reason === 'corr') return `<div class="card tint small">Le bureau a rouvert cette semaine à votre demande. Corrigez, puis touchez « Envoyer au bureau ».</div>`;
  if (!st.locked) return envoye ? `<div class="card ok small">Semaine envoyée au bureau. Vous pouvez encore la corriger tant qu'elle n'est pas validée.</div>` : '';
  const why = st.reason === 'valide' ? 'Semaine validée par le bureau.' : `La date limite (le ${fdate(deadlineOf(wk.slice(0, 7)))}) est passée : la semaine est verrouillée.`;
  if (dem && dem.statut === 'demande') return `<div class="card warn small">${why} Votre demande de correction est en attente du bureau : « ${esc(dem.message)} »</div>`;
  return `<div class="card"><b>${why}</b>${dem && dem.statut === 'refusee' ? `<span class="small muted">Demande refusée${dem.reponse ? ' : ' + esc(dem.reponse) : ''}.</span>` : ''}
    <label class="f">Une erreur ? Expliquez ce qui ne va pas<textarea id="corr-msg" placeholder="Mardi j'ai fait 10 h et pas 9 h…"></textarea></label>
    <div><button class="sm" data-act="corrAsk">Signaler une erreur au bureau</button></div></div>`;
}
function readHrs() { const d = S.draft; if (!d || d.kind !== 'hrs') return; document.querySelectorAll('[data-h]').forEach(el => { const [i, j, k] = el.dataset.h.split('-'); const l = d.days[+i].lignes[+j]; if (!l) return; if (k === 'c') l.chantierId = el.value; else if (k === 'h') l.heures = num(el.value); else l.note = el.value.trim(); }); }
function saveWeek(send) {
  readHrs(); const d = S.draft, st = weekState(d.tech, d.wk);
  if (st.locked) { toast('Semaine verrouillée : utilisez « Signaler une erreur ».', true); return; }
  if (d.days.some(x => x.lignes.some(l => num(l.heures) > 0 && !l.chantierId))) { toast('Choisissez le chantier de chaque ligne.', true); return; }
  envoyer('heures_semaine', { wk: d.wk, envoyer: !!send, jours: d.days.map(x => ({ date: x.date, lignes: x.lignes.map(l => ({ chantierId: l.chantierId, heures: num(l.heures), note: l.note, bonId: l.bonId })) })) }, send ? 'Semaine envoyée au bureau' : 'Heures enregistrées');
  S.draft = null; render();
}

/* ---------- bons ---------- */
function vBons() {
  const list = (terrain() ? L('bons').filter(b => (b.techIds || []).includes(S.moi.id)) : L('bons')).sort((a, b) => (b.date || '').localeCompare(a.date || '') || (b.createdAt || 0) - (a.createdAt || 0));
  return `<div class="row between"><h1>${terrain() ? 'Mes bons' : 'Bons & PV'}</h1><button class="primary" data-act="newBon">+ Nouveau bon / PV</button></div>
  ${list.length ? `<div class="card"><div class="list">${list.map(b => `<div class="li click" data-act="openBon" data-id="${esc(b.id)}"><span class="dot ${b.statut === 'signe' ? 'ok' : 'warn'}"></span>
    <div class="grow"><div class="t">${esc(b.chantierId ? chName(b.chantierId) : b.client)} <span class="mono small faint">${esc(b.numero || '')}</span></div>
    <div class="small muted">${fdate(b.date)} · ${b.type === 'pv' ? 'PV de réception' : 'Intervention'} · ${esc((b.techIds || []).map(t => prenom(techName(t))).join(', '))}</div></div>
    ${b.statut === 'signe' ? chip('Signé', 'ok') : chip('Brouillon', 'warn')}${(b.pieces || []).some(aPreciser) ? chip('Pièce à préciser', 'warn') : ''}${!terrain() && b.exporte ? chip('Exporté') : ''}${attente(b)}</div>`).join('')}</div></div>`
    : `<div class="empty"><p>Aucun bon pour l'instant. Un bon d'intervention liste les travaux faits et les pièces posées (avec la photo de l'étiquette), puis le client signe sur l'écran.</p></div>`}`;
}
function nextNumero() {
  const y = new Date().getFullYear().toString().slice(2), p = `BI${y}-${initiales(S.moi.nom)}-`;
  const n = L('bons').filter(b => (b.numero || '').startsWith(p)).length + 1;
  return p + String(n).padStart(3, '0');
}
function nouveauBon() { return { kind: 'bon', id: 'bn' + uid(), neuf: true, type: 'intervention', numero: nextNumero(), chantierId: '', client: '', adresse: '', date: iso(new Date()), techIds: estTech() && terrain() ? [S.moi.id] : [], heures: '', km: '', travaux: '', pieces: [], reserves: '', signataire: '', signature: null, statut: 'brouillon' }; }
function vBonEdit() {
  if (!S.draft || S.draft.kind !== 'bon') S.draft = nouveauBon();
  const d = S.draft, ch = byId('chantiers', d.chantierId), kmS = ch && ch.km != null && ch.km !== '' ? num(ch.km) : null;
  const liste = L('chantiers').filter(c => c.statut !== 'termine' || c.id === d.chantierId);
  const binome = estTech() ? (byId('personnes', S.moi.binome) || null) : null;
  return `<a class="back" href="#bons">${ico('left').replace('<svg', '<svg style="width:18px;height:18px"')} Bons</a>
  <form class="stack" id="fBon">
  <div class="card"><h1>${d.type === 'pv' ? 'PV de réception' : "Bon d'intervention"} <span class="mono muted" style="font-size:15px">${esc(d.numero)}</span></h1>
    ${d.restored ? `<div class="card warn row between"><span class="small">Bon pas encore enregistré, retrouvé tel que vous l'aviez laissé.</span><button type="button" class="sm" data-act="bonReset">Jeter ce brouillon</button></div>` : ''}
    <div class="seg"><label><input type="radio" name="bn-type" value="intervention" ${d.type !== 'pv' ? 'checked' : ''}>Bon d'intervention</label><label><input type="radio" name="bn-type" value="pv" ${d.type === 'pv' ? 'checked' : ''}>PV de réception</label></div>
    <div class="grid">
      <label class="f wide">Chantier<select id="bn-ch"><option value="">Hors chantier (préciser le client)</option>${liste.map(c => `<option value="${esc(c.id)}" ${d.chantierId === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></label>
      <label class="f">Client<input id="bn-cl" value="${esc(d.client)}" placeholder="Nom du client"></label>
      <label class="f">Adresse<input id="bn-ad" value="${esc(d.adresse)}" placeholder="Adresse d'intervention"></label>
      <label class="f">Date<input id="bn-date" type="date" value="${esc(d.date)}"></label>
      <label class="f">Heures sur place<input id="bn-h" type="number" min="0" step="0.25" inputmode="decimal" value="${esc(d.heures)}" placeholder="ex. 1,5"></label>
      <label class="f">Km déplacement (aller)<input id="bn-km" type="number" min="0" step="1" inputmode="numeric" value="${esc(d.km)}"></label>
    </div>
    <div class="row">
      <button type="button" class="sm" data-act="kmSiege">${ico('site')} ${kmS != null ? `Depuis le siège : ${fq(kmS)} km` : 'Depuis le siège'}</button>
      <button type="button" class="sm" data-act="kmIci">${ico('pin')} Me localiser maintenant</button>
      <button type="button" class="sm" data-act="kmPrec">${ico('truck')} Depuis le chantier précédent</button></div>
    <p class="tiny muted">« Me localiser » prend un seul point GPS au moment où vous appuyez, sans l'enregistrer : seul le nombre de km est gardé. Les heures du bon serviront à pré-remplir votre feuille d'heures.</p>
    <div class="f">Techniciens</div>
    <div class="seg">${L('personnes').filter(t => (t.role !== 'bureau' && t.actif !== false) || d.techIds.includes(t.id)).sort((a, b) => a.nom.localeCompare(b.nom)).map(t => `<label><input type="checkbox" name="bn-t" value="${esc(t.id)}" ${d.techIds.includes(t.id) ? 'checked' : ''}>${esc(t.nom)}</label>`).join('')}</div>
    ${binome && !d.techIds.includes(binome.id) ? `<p class="tiny muted">Cochez aussi ${esc(prenom(binome.nom))} s'il était là : sa feuille d'heures sera pré-remplie avec ce bon.</p>` : ''}
    <label class="f">${d.type === 'pv' ? 'Travaux réceptionnés' : 'Travaux réalisés'}<textarea id="bn-tr" rows="4" placeholder="Remplacement siphon lavabo, reprise joint…">${esc(d.travaux)}</textarea></label>
  </div>
  <div class="card"><div class="row between"><h2>Pièces posées</h2><button type="button" class="sm" data-act="padd">+ Ajouter une pièce</button></div>
    ${d.pieces.length ? d.pieces.map((p, i) => `<div class="pline">
      <input data-p="${i}-designation" value="${esc(p.designation)}" placeholder="Désignation (ou juste la photo)" aria-label="Désignation">
      <input class="pr" data-p="${i}-ref" value="${esc(p.ref || '')}" placeholder="Réf. / marque" aria-label="Référence">
      <input data-p="${i}-qte" type="number" min="0" step="any" value="${esc(p.qte)}" aria-label="Quantité">
      <select class="pu" data-p="${i}-unite" aria-label="Unité">${['u', 'm', 'lot', 'ens'].map(u => `<option ${p.unite === u ? 'selected' : ''}>${u}</option>`).join('')}</select>
      <span>${p.photo ? `<span class="ph" style="width:46px;height:46px">${imgPhoto(p.photo, 'Étiquette')}<button type="button" class="ed" style="width:22px;height:22px" data-act="phEdit" data-k="pc" data-i="${i}" aria-label="Entourer">${ico('pen')}</button></span>` : `<label class="btn sm" title="Photo de l'étiquette">${ico('camera')}<input type="file" accept="image/*" capture="environment" data-pphoto="${i}" hidden></label>`}</span>
      <button type="button" class="ghost icon" data-act="pdel" data-i="${i}" aria-label="Retirer">✕</button></div>`).join('') : `<p class="muted small">Ajoutez chaque pièce posée. Pas le temps ? Une photo de l'étiquette suffit : le bureau précisera.</p>`}
  </div>
  <div class="card"><h2>${d.type === 'pv' ? 'Réserves' : 'Observations'}</h2><textarea id="bn-res" placeholder="${d.type === 'pv' ? 'Aucune réserve / liste des réserves…' : 'À prévoir, conseils donnés au client…'}">${esc(d.reserves)}</textarea></div>
  <div class="card"><h2>Signature du client</h2>
    <label class="f">Nom du client qui signe<input id="bn-sn" value="${esc(d.signataire)}" placeholder="Prénom Nom"></label>
    ${d.signature ? `<img class="sigimg" data-photo="${esc(d.signature)}" alt="Signature"><div><button type="button" class="sm" data-act="sigclear">Refaire la signature</button></div>`
      : `<canvas class="sigpad" id="sigpad" aria-label="Zone de signature du client"></canvas><div class="row"><button type="button" class="sm" data-act="sigerase">Effacer</button><span class="small muted">Le client signe avec le doigt.</span></div>`}
  </div>
  <div class="row"><button type="button" data-act="bonSave">Enregistrer le brouillon</button><button type="submit" class="primary">Valider avec la signature</button></div>
  </form>`;
}
function readBon() {
  const d = S.draft; if (!d || d.kind !== 'bon' || !$('fBon')) return;
  d.type = document.querySelector('input[name="bn-type"]:checked')?.value || 'intervention'; d.chantierId = $('bn-ch').value; d.client = $('bn-cl').value.trim(); d.adresse = $('bn-ad').value.trim();
  d.date = $('bn-date').value; d.heures = $('bn-h').value; d.km = $('bn-km').value; d.travaux = $('bn-tr').value.trim(); d.reserves = $('bn-res').value.trim(); d.signataire = $('bn-sn').value.trim();
  d.techIds = [...document.querySelectorAll('input[name="bn-t"]:checked')].map(x => x.value);
  document.querySelectorAll('[data-p]').forEach(el => { const [i, k] = el.dataset.p.split('-'); const p = d.pieces[+i]; if (p) p[k] = k === 'qte' ? num(el.value) : el.value.trim(); });
}
async function saveBon(valider) {
  readBon(); const d = S.draft;
  if (!d.chantierId && !d.client) { toast('Choisissez un chantier ou indiquez le client.', true); return; }
  if (!d.techIds.length) { toast('Cochez au moins un technicien.', true); return; }
  const pad = OUTILS.pad;
  if (valider && !d.signature && !(pad && pad.used)) { toast('Faites signer le client avant de valider.', true); return; }
  if (valider && !d.signataire) { toast('Indiquez le nom du client qui signe.', true); return; }
  if (pad && pad.used && !d.signature) d.signature = await ajouterPhoto(await new Promise(r => pad.c.toBlob(r, 'image/png')));
  const bon = { id: d.id, type: d.type, numero: d.numero, chantierId: d.chantierId, client: d.client, adresse: d.adresse, date: d.date, techIds: d.techIds, heures: num(d.heures), km: num(d.km),
    travaux: d.travaux, pieces: d.pieces.filter(p => p.designation || p.photo || p.ref), reserves: d.reserves, signataire: d.signataire, signature: d.signature || null };
  envoyer('bon_enregistrer', { bon, valider: !!valider }, valider ? 'Bon validé et signé' : 'Brouillon enregistré');
  jeterDraft('bon'); S.sel = d.id; S.draft = null; location.hash = '#bon';
}
function vBon() {
  const b = byId('bons', S.sel); if (!b) return `<a class="back" href="#bons">← Bons</a><div class="empty"><p>Ce bon n'existe plus.</p></div>`;
  const bur = !terrain(), editable = b.statut !== 'signe';
  return `<a class="back" href="#bons">${ico('left').replace('<svg', '<svg style="width:18px;height:18px"')} Bons</a>
  <div class="card"><div class="row between"><div><h1>${b.type === 'pv' ? 'PV de réception' : "Bon d'intervention"} <span class="mono muted" style="font-size:15px">${esc(b.numero)}</span></h1>
    <p class="muted small">${esc(fdateL(b.date))} · ${esc((b.techIds || []).map(techName).join(', '))}</p></div>
    <div class="row">${b.statut === 'signe' ? chip('Signé', 'ok') : chip('Brouillon', 'warn')}${attente(b)}</div></div>
    <div class="row">${editable ? `<button data-act="editBon">Modifier / faire signer</button>` : ''}<button class="primary" data-act="pdfBon">${ico('download')} PDF</button>${bur ? `<span class="row" style="gap:6px"><select id="sage-taux" aria-label="Taux de main d'œuvre" style="width:auto"><option value="sav" ${b.chantierId ? '' : 'selected'}>Main d'œuvre SAV (${fq(R().mo_sav)} € HT/h)</option><option value="plomb" ${b.chantierId ? 'selected' : ''}>Main d'œuvre plomberie (${fq(R().mo_plomb)} € HT/h)</option></select><button data-act="sageBon">Export Sage (.xls)</button></span>` : ''}</div>
    <div class="grid"><div><span class="small muted">Chantier</span><div>${b.chantierId ? `<a href="#chantier" data-act="ouvrirChantier" data-id="${esc(b.chantierId)}">${esc(chName(b.chantierId))}</a>` : '—'}</div></div><div><span class="small muted">Client</span><div>${esc(b.client || '—')}</div></div>
      <div><span class="small muted">Adresse</span><div>${esc(b.adresse || '—')}</div></div><div><span class="small muted">Heures sur place</span><div class="mono">${fhm(b.heures)}</div></div><div><span class="small muted">Déplacement</span><div class="mono">${fq(b.km)} km</div></div></div>
    <div><span class="small muted">${b.type === 'pv' ? 'Travaux réceptionnés' : 'Travaux réalisés'}</span><p style="white-space:pre-wrap">${esc(b.travaux || '—')}</p></div>
  </div>
  <div class="card"><h2>Pièces posées</h2>${(b.pieces || []).length ? `<div class="tablewrap" style="box-shadow:none"><table><thead><tr><th>Désignation</th><th>Réf.</th><th class="n">Qté</th><th>Étiquette</th>${bur ? '<th class="n">Prix d\'achat HT</th>' : ''}</tr></thead><tbody>
    ${b.pieces.map((p, i) => `<tr><td>${bur ? `<input data-pd="${i}" value="${esc(p.designation || '')}" placeholder="à préciser d'après la photo" aria-label="Désignation" style="min-width:180px">` : esc(p.designation || '')}${aPreciser(p) ? ' ' + chip('À préciser', 'warn') : ''}</td><td class="mono small">${esc(p.ref || '')}</td>
    <td class="n">${bur ? `<input type="number" min="0" step="any" data-pq="${i}" value="${esc(p.qte ?? '')}" style="width:72px;text-align:right" aria-label="Quantité">` : fq(p.qte)} ${esc(p.unite || '')}</td>
    <td>${p.photo ? `<span class="ph" style="width:52px;height:52px">${imgPhoto(p.photo, 'Étiquette')}</span>` : ''}</td>
    ${bur ? `<td class="n"><input type="number" min="0" step="0.01" style="width:100px;text-align:right" data-pa="${i}" value="${esc(p.pa ?? '')}" placeholder="à compléter" aria-label="Prix d'achat HT"></td>` : ''}</tr>`).join('')}</tbody></table></div>
    ${bur ? `<p class="tiny muted">Le prix d'achat sert à l'export Sage, qui en déduit tout seul le prix de vente.</p>` : ''}` : `<p class="muted">Aucune pièce.</p>`}</div>
  <div class="card"><h2>${b.type === 'pv' ? 'Réserves' : 'Observations'}</h2><p style="white-space:pre-wrap">${esc(b.reserves || 'Aucune')}</p></div>
  <div class="card"><h2>Signature du client</h2>${b.signature ? `<img class="sigimg" data-photo="${esc(b.signature)}" alt="Signature du client"><p>${esc(b.signataire)} · <span class="muted">${fdt(b.signeLe)}</span></p>` : `<p class="muted">Pas encore signé.</p>`}</div>
  ${bur ? `<div>${S.confirm === 'bon' + b.id ? `<div class="confirm">Supprimer ce bon ? C'est définitif. <button class="sm" data-act="delBonYes" data-id="${esc(b.id)}">Oui, supprimer</button><button class="sm" data-act="cancelConfirm">Non</button></div>` : `<button class="ghost danger" data-act="delBon" data-id="${esc(b.id)}">Supprimer ce bon</button>`}</div>` : ''}`;
}

/* ---------- fiche chantier ---------- */
function vChantier() {
  const c = byId('chantiers', S.sel); if (!c) return `<a class="back" href="#${terrain() ? 'accueil' : 'chantiers'}">← Retour</a><div class="empty"><p>Chantier introuvable.</p></div>`;
  const bur = !terrain();
  const sigs = L('signalements').filter(s => s.chantierId === c.id).sort((a, b) => (a.statut === 'clos') - (b.statut === 'clos') || b.createdAt - a.createdAt);
  const bons = L('bons').filter(b => b.chantierId === c.id).sort((a, b) => (b.date || '').localeCompare(a.date || ''));
  const mat = L('materiel').filter(m => m.chantierId === c.id).sort((a, b) => (a.createdAt || 0) - (b.createdAt || 0));
  const parTech = {}; let totH = 0;
  L('heures').forEach(h => (h.lignes || []).forEach(l => { if (l.chantierId === c.id) { parTech[h.techId] = (parTech[h.techId] || 0) + num(l.heures); totH += num(l.heures); } }));
  const photos = [...sigs.flatMap(s => s.photos || []), ...bons.flatMap(b => (b.pieces || []).map(p => p.photo).filter(Boolean))];
  const maps = c.adresse ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(c.adresse)}` : '';
  return `<a class="back" href="#${terrain() ? 'accueil' : 'chantiers'}">${ico('left').replace('<svg', '<svg style="width:18px;height:18px"')} ${terrain() ? 'Accueil' : 'Chantiers'}</a>
  <div class="card"><div class="row between"><div><h1>${esc(c.nom)}</h1><p class="muted small">${esc([c.client, c.devis ? 'devis ' + c.devis : '', c.chef ? 'chef : ' + c.chef : ''].filter(Boolean).join(' · '))}</p></div>${c.statut === 'termine' ? chip('Terminé') : chip('En cours', 'brand')}</div>
    <div class="row">${c.adresse ? `<a class="btn sm" href="${maps}" target="_blank" rel="noopener">${ico('pin')} ${esc(c.adresse)}</a><a class="btn sm primary" href="${esc(itineraire(c))}" target="_blank" rel="noopener">Itinéraire</a>` : '<span class="small muted">Adresse non renseignée</span>'}${c.km != null && c.km !== '' ? chip(fq(c.km) + ' km du siège') : ''}</div>
    ${c.notes ? `<p class="small" style="white-space:pre-wrap">${esc(c.notes)}</p>` : ''}
    ${bur ? `<div><button class="sm" data-act="chEdit">Modifier le chantier</button></div>` : ''}</div>
  ${bur && S.confirm === 'chEdit' ? formChantier(c) : ''}
  <div class="sect"><h2>Matériel à prévoir</h2><span class="small faint">${mat.filter(m => m.charge).length}/${mat.length} chargé${mat.length > 1 ? 's' : ''}</span></div>
  <div class="card">${mat.length ? mat.map(m => `<label class="check ${m.charge ? 'done' : ''}"><input type="checkbox" data-mat="${esc(m.id)}" ${m.charge ? 'checked' : ''}><div class="grow"><div class="t">${esc(m.designation)}${m.qte ? ` <span class="muted mono small">× ${fq(m.qte)} ${esc(m.unite || '')}</span>` : ''}</div>
      ${m.charge ? `<div class="tiny muted">Chargé par ${esc(prenom(techName(m.chargePar)))} ${m.chargeLe ? ago(m.chargeLe) : ''}</div>` : m.note ? `<div class="tiny muted">${esc(m.note)}</div>` : ''}</div>${bur ? `<button type="button" class="ghost icon" data-act="matDel" data-id="${esc(m.id)}" aria-label="Retirer">✕</button>` : ''}</label>`).join('')
    : `<p class="small muted">${bur ? 'Préparez ici la liste de ce qu\'il faut à l\'équipe : elle la coche en chargeant le camion.' : 'Pas de liste de matériel pour ce chantier.'}</p>`}
    ${bur ? `<form id="fMat" class="row"><input id="mat-des" class="grow" placeholder="Ajouter : tube multicouche 16, receveur 90×120…" style="flex:1 1 220px"><input id="mat-q" type="number" min="0" step="any" placeholder="Qté" style="width:80px"><select id="mat-u" style="width:auto">${['u', 'm', 'lot', 'couronne', 'boîte'].map(u => `<option>${u}</option>`).join('')}</select><button class="sm primary" type="submit">Ajouter</button></form>` : ''}</div>
  <div class="sect"><h2>Signalements</h2><span class="small faint">${sigs.filter(s => s.statut !== 'clos').length} ouvert(s)</span></div>
  ${sigs.length ? sigs.map(s => sigCard(s, bur)).join('') : '<p class="small muted">Aucun signalement.</p>'}
  <div class="sect"><h2>Bons et PV</h2><span class="small faint">${bons.length}</span></div>
  <div class="card">${bons.length ? `<div class="list">${bons.map(b => `<div class="li click" data-act="openBon" data-id="${esc(b.id)}"><span class="dot ${b.statut === 'signe' ? 'ok' : 'warn'}"></span><div class="grow"><div class="t">${esc(b.numero)} · ${b.type === 'pv' ? 'PV' : 'Intervention'}</div><div class="small muted">${fdate(b.date)} · ${fhm(b.heures)}</div></div></div>`).join('')}</div>` : '<p class="small muted">Aucun bon.</p>'}</div>
  ${bur ? `<div class="sect"><h2>Heures passées</h2><span class="small faint">${fhm(totH)}</span></div>
  <div class="card">${Object.keys(parTech).length ? `<div class="list">${Object.entries(parTech).sort((a, b) => b[1] - a[1]).map(([t, h]) => `<div class="li"><div class="grow">${esc(techName(t))}</div><span class="mono">${fhm(h)}</span></div>`).join('')}</div>` : '<p class="small muted">Aucune heure saisie.</p>'}</div>` : ''}
  ${photos.length ? `<div class="sect"><h2>Photos</h2><span class="small faint">${photos.length}</span></div><div class="thumbs">${photos.map(id => `<span class="ph">${imgPhoto(id)}</span>`).join('')}</div>` : ''}`;
}
function formChantier(c) {
  c = c || {};
  return `<form class="card" id="fCh" data-id="${esc(c.id || '')}"><h2>${c.id ? 'Modifier le chantier' : 'Nouveau chantier'}</h2><div class="grid">
    <label class="f wide">Nom<input id="ch-nom" value="${esc(c.nom || '')}" placeholder="Rénovation SDB – M. Martin"></label>
    <label class="f">N° de devis<input id="ch-dev" value="${esc(c.devis || '')}" placeholder="DE26-0142"></label>
    <label class="f">Client<input id="ch-cl" value="${esc(c.client || '')}"></label>
    <label class="f wide">Adresse<input id="ch-ad" value="${esc(c.adresse || '')}" placeholder="N°, rue, code postal, ville"></label>
    <label class="f">Chef d'équipe<input id="ch-chef" value="${esc(c.chef || '')}"></label>
    <label class="f">Km depuis le siège (aller)<input id="ch-km" type="number" min="0" step="1" value="${esc(c.km ?? '')}"></label>
    ${c.id ? `<label class="f">Statut<select id="ch-st"><option value="encours">En cours</option><option value="termine" ${c.statut === 'termine' ? 'selected' : ''}>Terminé</option></select></label>` : ''}
    <label class="f wide">Notes (accès, code portail, contact sur place…)<textarea id="ch-notes">${esc(c.notes || '')}</textarea></label></div>
    <div class="row"><button class="primary" type="submit">${c.id ? 'Enregistrer' : 'Ajouter le chantier'}</button><button type="button" class="sm" data-act="chKm">${ico('site')} Calculer les km depuis le siège</button>${c.id ? '<button type="button" class="ghost" data-act="cancelConfirm">Annuler</button>' : ''}</div></form>`;
}

/* ---------- réglages ---------- */
function vReglages() {
  const th = localStorage.getItem('theme') || 'auto', p = S.moi;
  return `<h1>Réglages</h1>
  <div class="card"><h2>Thème</h2><div class="seg" id="themes">${[['auto', 'Comme le système'], ['light', 'Clair'], ['dark', 'Sombre']].map(([v, l]) => `<label><input type="radio" name="theme" value="${v}" ${th === v ? 'checked' : ''}>${l}</label>`).join('')}</div>
    <p class="tiny muted">« Comme le système » suit le réglage clair / sombre de l'appareil : iPhone, Android ou ordinateur (et passe en sombre le soir s'il le fait). Ce choix ne concerne que cet appareil.</p></div>
  ${p.role === 'chef' || estAdmin() ? `<div class="card"><h2>${estAdmin() ? "Voir l'appli comme…" : 'Affichage'}</h2><div class="seg">${[['terrain', estAdmin() ? 'Terrain (technicien, chef sur le chantier)' : 'Terrain (mes heures, mes bons)'], ['bureau', 'Bureau (suivi de l\'équipe)']].map(([v, l]) => `<label><input type="radio" name="mode" value="${v}" ${S.mode === v ? 'checked' : ''}>${l}</label>`).join('')}</div>
    ${estAdmin() ? `<p class="tiny muted">Pour essayer l'appli comme un technicien : passez en « Terrain ». Ce que vous saisissez reste à votre nom. Pour revenir, Réglages > Bureau.</p>` : ''}</div>` : ''}
  ${estAdmin() ? `<div class="card"><h2>Administration</h2>
    <p class="small">Vous êtes administrateur : vous seul(e) pouvez nommer d'autres administrateurs, changer les réglages des heures et de l'export Sage, et gérer les fiches du bureau et des chefs d'équipe.</p>
    <div class="row"><button class="sm" data-act="demo">Charger des exemples</button><button class="sm" data-act="demoOff">Effacer les exemples</button><a class="btn sm" href="#${terrain() ? 'reglages' : 'equipe'}" ${terrain() ? 'data-act="allerBureauEquipe"' : ''}>Équipe et réglages</a></div>
    <p class="tiny muted">Les exemples sont des chantiers, signalements et heures fictifs (marqués « Exemple ») pour essayer sans risque ; « Effacer » ne retire qu'eux.</p></div>` : ''}
  <div class="card"><h2>Mon compte</h2><div class="row"><div class="avatar">${esc(initiales(p.nom))}</div><div class="grow"><b>${esc(p.nom)}</b><div class="small muted">${{ technicien: 'Technicien', chef: "Chef d'équipe", bureau: 'Bureau' }[p.role] || p.role}</div></div></div>
    <div><button class="sm" data-act="logout">Se déconnecter de ce téléphone</button></div></div>
  <div class="card"><h2>Envoi des données</h2>
    <p class="small">${S.file.length ? `${S.file.length} saisie(s) en attente d'envoi. Elles partent toutes seules dès qu'il y a du réseau.` : 'Tout est envoyé.'} ${S.derniereSync ? `Dernière mise à jour : ${fdt(S.derniereSync)}.` : ''}</p>
    <div class="row"><button class="sm" data-act="syncNow">${ico('refresh')} Mettre à jour maintenant</button></div>
    ${S.echecs.length ? `<div class="card bad small"><b>Pas enregistré par le serveur (${S.echecs.length})</b>${S.echecs.slice(-5).map(x => `<span>${esc(x.erreur)}</span>`).join('')}<div><button class="sm" data-act="echecsVider">J'ai compris, effacer</button></div></div>` : ''}</div>
  <div class="card"><h2>Installer sur l'écran d'accueil</h2><p class="small">iPhone : bouton Partager ${'→'} « Sur l'écran d'accueil ». Android : menu ⋮ ${'→'} « Installer l'application ». L'appli s'ouvre alors même sans réseau.</p></div>
  <p class="tiny faint">Suivi chantiers PSD · appli ${esc(CONFIG.VERSION_APPLI)}</p>`;
}

/* ================= BUREAU ================= */
function sigCard(s, bureau) {
  const u = URG[s.urgence] || URG.normal, st = ST[s.statut] || ST.signale;
  const late = s.statut === 'signale' && Date.now() - s.createdAt > 2 * 86400000;
  const passSoon = s.passage && s.statut !== 'livre' && s.statut !== 'clos' && s.passage <= addDays(iso(new Date()), 2);
  const nx = NEXT[s.statut];
  return `<article class="card sig u-${esc(s.urgence)}${s.statut === 'clos' ? ' closed' : ''}">
    <div class="row between"><div class="row" style="gap:6px">${chip(s.type === 'probleme' ? 'Problème' : 'Manque')}${chip(u[0], u[1])}${chip(st[0], st[1])}${late ? chip('Non traité depuis +2 j', 'bad') : ''}${passSoon ? chip('Passage le ' + fdate(s.passage), 'bad') : ''}${attente(s)}</div><span class="small faint">${ago(s.createdAt)}</span></div>
    <div class="t">${esc(s.designation)}${s.type === 'manque' && s.qte ? ` <span class="mono muted small">× ${fq(s.qte)} ${esc(s.unite || '')}</span>` : ''}</div>
    <div class="small muted">${esc(s.chantierId && s.chantierId !== '_autre' ? chName(s.chantierId) : s.autre || 'Chantier non précisé')} · signalé par ${esc(techName(s.techId))} le ${fdt(s.createdAt)}${s.passage ? ` · prochain passage ${fdate(s.passage)}` : ''}</div>
    ${s.commentaire ? `<p class="small" style="white-space:pre-wrap">${esc(s.commentaire)}</p>` : ''}
    ${(s.photos || []).length ? `<div class="thumbs">${s.photos.map(id => `<span class="ph">${imgPhoto(id)}</span>`).join('')}</div>` : ''}
    ${(s.histo || []).length > 1 ? `<div class="histo">${s.histo.map(h => `<span>${fdt(h.at)} · ${esc((ST[h.statut] || [h.statut])[0])}${h.note ? ` — ${esc(h.note)}` : ''} <span class="faint">(${esc(prenom(techName(h.acteur)))})</span></span>`).join('')}</div>` : ''}
    ${bureau ? `<div class="row">${nx ? `<button class="sm ${s.statut === 'signale' ? 'primary' : ''}" data-act="sigNext" data-id="${esc(s.id)}">${nx[1]}</button>` : ''}
      ${s.statut !== 'clos' ? `<input style="flex:1 1 200px;width:auto;min-height:34px;padding:5px 10px;font-size:14px" id="note-${esc(s.id)}" placeholder="Note (fournisseur, date de livraison…)" aria-label="Note"><button class="sm" data-act="sigNote" data-id="${esc(s.id)}">Ajouter la note</button>` : `<button class="sm" data-act="sigReopen" data-id="${esc(s.id)}">Rouvrir</button>`}</div>` : ''}
  </article>`;
}
function vSignalements() {
  const open = openSigs(), bloq = open.filter(s => s.urgence === 'bloquant').length;
  const late = open.filter(s => s.statut === 'signale' && Date.now() - s.createdAt > 2 * 86400000).length;
  const soon = open.filter(s => s.passage && s.statut !== 'livre' && s.passage <= addDays(iso(new Date()), 2)).length;
  let list = S.filtre === 'tous' ? L('signalements') : S.filtre === 'ouverts' ? open : L('signalements').filter(s => s.statut === S.filtre);
  if (S.fChantier) list = list.filter(s => (s.chantierId || '') === S.fChantier);
  const ord = { bloquant: 0, semaine: 1, normal: 2 };
  list.sort((a, b) => (a.statut === 'clos') - (b.statut === 'clos') || (ord[a.urgence] ?? 3) - (ord[b.urgence] ?? 3) || a.createdAt - b.createdAt);
  const groups = {}; list.forEach(s => { const k = s.chantierId && s.chantierId !== '_autre' ? s.chantierId : '_autre'; (groups[k] = groups[k] || []).push(s); });
  const demo = L('personnes').some(p => p.demo) || L('chantiers').some(c => c.demo);
  return `<div class="row between"><h1>Suivi du terrain</h1>
    <div class="row"><select id="fSt" aria-label="Filtrer par statut" style="width:auto"><option value="ouverts">Tous les ouverts</option>${Object.entries(ST).map(([k, v]) => `<option value="${k}" ${S.filtre === k ? 'selected' : ''}>${v[0]}</option>`).join('')}<option value="tous" ${S.filtre === 'tous' ? 'selected' : ''}>Tout, clos compris</option></select>
    <select id="fChant" aria-label="Filtrer par chantier" style="width:auto"><option value="">Tous les chantiers</option>${L('chantiers').map(c => `<option value="${esc(c.id)}" ${S.fChantier === c.id ? 'selected' : ''}>${esc(c.nom)}</option>`).join('')}</select></div></div>
  <div class="kpis"><div class="kpi${open.length ? ' alert' : ''}"><div class="v">${open.length}</div><div class="l">Ouverts</div></div><div class="kpi${bloq ? ' alert' : ''}"><div class="v">${bloq}</div><div class="l">Bloquants</div></div>
    <div class="kpi${late ? ' alert' : ''}"><div class="v">${late}</div><div class="l">Non traités depuis +2 j</div></div><div class="kpi${soon ? ' alert' : ''}"><div class="v">${soon}</div><div class="l">Passage dans 48 h, pas livré</div></div></div>
  ${!L('chantiers').length && !L('personnes').filter(p => p.role !== 'bureau').length ? `<div class="empty"><h2>Bienvenue</h2><p>Ajoutez l'équipe (Équipe) et les chantiers (Chantiers)${estAdmin() ? ', ou chargez des exemples pour essayer' : ''}.</p>${estAdmin() ? '<button class="primary" data-act="demo">Charger des exemples</button>' : ''}</div>` : ''}
  ${demo && estAdmin() ? `<div class="card tint row between"><span class="small">Des données d'exemple sont affichées.</span><button class="sm" data-act="demoOff">Effacer les exemples</button></div>` : ''}
  ${list.length ? Object.keys(groups).map(k => `<section class="stack"><div class="sect"><h2>${k === '_autre' ? 'Autre chantier' : `<a href="#chantier" data-act="ouvrirChantier" data-id="${esc(k)}" style="color:inherit">${esc(chName(k))}</a>`}</h2><span class="small faint">${groups[k].length}</span></div>${groups[k].map(s => sigCard(s, true)).join('')}</section>`).join('')
    : `<div class="empty"><p>${S.filtre === 'ouverts' ? 'Rien en attente : tout ce qui a été signalé est clos.' : 'Aucun signalement dans ce filtre.'}</p></div>`}`;
}

/* ---------- récap du lundi (prêt dès le jeudi soir) ---------- */
function dernierJeudiSoir() { const d = new Date(); d.setHours(17, 0, 0, 0); const k = (d.getDay() + 7 - 4) % 7; d.setDate(d.getDate() - k); if (d > new Date()) d.setDate(d.getDate() - 7); return d.getTime(); }
function recapTexte(jeudi) {
  const open = openSigs(), auj = new Date().toLocaleDateString('fr-FR', { weekday: 'long', day: 'numeric', month: 'long' });
  const livres = L('signalements').filter(s => s.livreLe && s.livreLe > Date.now() - 7 * 86400000);
  if (!open.length) return `Récap du ${auj}\n\nAucun signalement ouvert.`;
  const g = {}; open.forEach(s => { const k = s.chantierId && s.chantierId !== '_autre' ? chName(s.chantierId) : s.autre || 'Autre chantier'; (g[k] = g[k] || []).push(s); });
  let t = `Récap du ${auj} : ${open.length} point${open.length > 1 ? 's' : ''} ouvert${open.length > 1 ? 's' : ''}\n`;
  Object.keys(g).sort().forEach(k => { t += `\n■ ${k}\n`; g[k].sort((a, b) => a.createdAt - b.createdAt).forEach(s => {
    const nv = (s.maj || s.createdAt) > jeudi ? ' [nouveau depuis jeudi]' : '';
    t += `  - [${(URG[s.urgence] || URG.normal)[0]}] ${s.type === 'probleme' ? 'Problème : ' : ''}${s.designation}${s.type === 'manque' && s.qte ? ` × ${fq(s.qte)} ${s.unite || ''}` : ''} — ${(ST[s.statut] || ST.signale)[0].toLowerCase()} (par ${techName(s.techId)}, ${ago(s.createdAt)})${s.passage ? `, passage prévu le ${fdate(s.passage)}` : ''}${nv}\n`; }); });
  if (livres.length) t += `\nLivré ces 7 derniers jours : ${livres.map(s => s.designation + ' (' + chName(s.chantierId) + ')').join(' ; ')}\n`;
  return t;
}
function vRecap() {
  const j = dernierJeudiSoir(), open = openSigs();
  const nouveaux = open.filter(s => (s.maj || s.createdAt) > j);
  return `<h1>Récap du lundi</h1>
  <div class="card tint small">Il est prêt dès le <b>jeudi soir</b> pour le point avec le patron. Le lundi matin, ce qui a changé depuis jeudi 17 h est marqué « nouveau » : ${nouveaux.length ? `<b>${nouveaux.length} point${nouveaux.length > 1 ? 's' : ''}</b> cette fois.` : 'rien de neuf pour l\'instant.'}</div>
  ${nouveaux.length ? `<div class="sect"><h2>Nouveau depuis jeudi soir</h2></div>${nouveaux.map(s => sigCard(s, true)).join('')}` : ''}
  <div class="row"><button class="primary" data-act="copyRecap">Copier le texte</button><span class="small muted">À coller dans un message ou un e-mail.</span></div>
  <div class="recap" id="recapTxt">${esc(recapTexte(j))}</div>`;
}

/* ---------- heures (bureau) ---------- */
function vHeures() {
  const wk = S.week, days = [...Array(6)].map((_, i) => addDays(wk, i));
  const T = L('personnes').filter(t => t.role !== 'bureau' && (t.actif !== false || L('heures').some(x => x.techId === t.id && x.date >= wk && x.date <= addDays(wk, 6)))).sort((a, b) => a.nom.localeCompare(b.nom));
  const sel = S.hTech && byId('personnes', S.hTech) ? S.hTech : null;
  let h = corrPanel() + `<div class="row between"><h1>Heures</h1><div class="wk"><button class="icon" data-act="hwk" data-n="-7" aria-label="Semaine précédente">${ico('left')}</button><span class="mono small">Sem. du ${fdate(wk)} au ${fdate(days[5])}</span><button class="icon" data-act="hwk" data-n="7" aria-label="Semaine suivante">${ico('right')}</button><button class="sm" data-act="hwk" data-n="0">Cette semaine</button></div></div>`;
  if (!T.length) return h + `<div class="empty"><p>Ajoutez les techniciens dans <a href="#equipe">Équipe</a>.</p></div>`;
  h += `<div class="tablewrap"><table><thead><tr><th>Technicien</th>${days.map((d, i) => `<th class="n">${J3[i]} ${d.slice(8)}</th>`).join('')}<th class="n">Total</th><th class="n">Norm.</th><th class="n">25 %</th><th class="n">Compteur</th><th class="n">Paniers</th><th>État</th></tr></thead><tbody>` +
    T.map(t => { const docs = weekDocs(t.id, wk), tots = days.map(d => { const x = docs.find(y => y.date === d); return x ? num(x.total) : 0; }), c = calcWeek(tots);
      const st = !docs.length ? (weekSent(t.id, wk) ? chip('Envoyée sans heures', 'ok') : chip('Rien saisi')) : docs.every(x => x.valide) ? chip('Validée', 'ok')
        : docs.some(x => x.envoye) ? `${chip('Envoyée', 'warn')} <button class="sm" data-act="hval" data-id="${esc(t.id)}">Valider</button>` : chip('En cours');
      return `<tr class="click" data-act="hsel" data-id="${esc(t.id)}"><td><b>${esc(t.nom)}</b></td>${tots.map(v => `<td class="n">${v ? fhm(v) : '<span class="faint">·</span>'}</td>`).join('')}
        <td class="n"><b>${fhm(c.total)}</b></td><td class="n">${fhm(c.normales)}</td><td class="n">${fhm(c.maj25)}</td><td class="n">${fhm(c.compteur)}</td><td class="n">${c.paniers}</td><td>${st}</td></tr>`; }).join('') + `</tbody></table></div>`;
  if (sel) {
    const docs = weekDocs(sel, wk).sort((a, b) => a.date.localeCompare(b.date));
    h += `<div class="card"><div class="row between"><h2>Détail · ${esc(techName(sel))}</h2><div class="row"><button class="sm" data-act="pdfTech" data-id="${esc(sel)}">${ico('download')} Sa feuille du mois</button><button class="sm ghost" data-act="hsel" data-id="">Fermer</button></div></div>
    ${docs.length ? `<div class="tablewrap" style="box-shadow:none"><table><thead><tr><th>Jour</th><th>Chantier</th><th class="n">Heures</th><th>Travail fait</th></tr></thead><tbody>${docs.flatMap(x => (x.lignes || []).map((l, i) => `<tr><td>${i ? '' : esc(fdateL(x.date))}</td><td>${esc(chName(l.chantierId))}</td><td class="n">${fhm(l.heures)}</td><td>${esc(l.note || '')}</td></tr>`)).join('')}</tbody></table></div>` : `<p class="muted">Rien saisi cette semaine.</p>`}</div>`;
  }
  const months = [...new Set([S.month, iso(new Date()).slice(0, 7), prevMonth(iso(new Date()).slice(0, 7)), ...L('heures').map(x => x.date.slice(0, 7))])].sort().reverse();
  h += `<div class="card"><h2>Feuilles d'heures du mois</h2><p class="small muted">Même présentation que le récapitulatif mensuel actuel : semaines dont le lundi tombe dans le mois, heures normales, majorées, compteur et paniers, avec le détail par chantier. Une page par technicien.</p>
    <div class="row"><select id="hMonth" aria-label="Mois" style="width:auto">${months.map(m => `<option value="${m}" ${m === S.month ? 'selected' : ''}>${monthLabel(m)}</option>`).join('')}</select>
    <button class="primary" data-act="pdfMonth">${ico('download')} Feuilles d'heures (PDF)</button><button data-act="csvMonth">Export CSV</button></div></div>`;
  return h + retardPanel(T);
}
function corrPanel() {
  const list = L('corrections').filter(c => c.statut === 'demande').sort((a, b) => a.createdAt - b.createdAt); if (!list.length) return '';
  return `<div class="card warn"><h2>Erreurs d'heures signalées (${list.length})</h2>${list.map(c => `<div class="stack" style="gap:6px;padding-top:8px;border-top:1px solid var(--line)"><div><b>${esc(techName(c.techId))}</b> · semaine du ${fdate(c.wk)} <span class="small muted">${ago(c.createdAt)}</span></div>
    <p style="white-space:pre-wrap">${esc(c.message)}</p><div class="row"><input id="corr-rep-${esc(c.id)}" placeholder="Réponse (facultatif)" style="flex:1 1 200px;width:auto">
    <button class="sm primary" data-act="corrOk" data-id="${esc(c.id)}">Rouvrir la semaine</button><button class="sm" data-act="corrNo" data-id="${esc(c.id)}">Refuser</button></div></div>`).join('')}</div>`;
}
function retardPanel(T) {
  const t = iso(new Date()), cur = t.slice(0, 7), rows = [];
  for (const m of [prevMonth(cur), cur]) { const dl = deadlineOf(m), late = t > dl;
    for (const p of T.filter(x => x.actif !== false)) { const miss = dueWeeks(m).filter(w => w >= mondayOf(p.createdAt || 0) && !weekSent(p.id, w)); if (miss.length) rows.push({ p, m, miss, late, dl }); } }
  if (!rows.length) return `<div class="card"><h2>Heures en retard</h2><p class="muted small">Tout le monde a envoyé ses semaines passées.</p></div>`;
  return `<div class="card"><h2>Heures en retard</h2><p class="small muted">Semaines terminées pas encore envoyées. Date limite : le ${R().butoir} du mois suivant. Le technicien voit un rappel aimable sur son accueil.</p>
    <div class="tablewrap" style="box-shadow:none"><table><thead><tr><th>Technicien</th><th>Mois</th><th>Semaines manquantes</th><th>Date limite</th></tr></thead><tbody>
    ${rows.map(r => `<tr><td>${esc(r.p.nom)}</td><td>${esc(monthLabel(r.m))}</td><td class="mono">${r.miss.map(fdate).join(', ')}</td><td>${r.late ? chip('Dépassée (' + fdate(r.dl) + ')', 'bad') : fdate(r.dl)}</td></tr>`).join('')}</tbody></table></div></div>`;
}

/* ---------- chantiers, équipe, journal, plus ---------- */
function vChantiers() {
  const list = L('chantiers').sort((a, b) => (a.statut === 'termine') - (b.statut === 'termine') || a.nom.localeCompare(b.nom));
  return `<div class="row between"><h1>Chantiers</h1><button class="primary" data-act="chNew">+ Nouveau chantier</button></div>
  ${S.confirm === 'chNew' ? formChantier(null) : ''}
  ${blocCarte()}
  ${list.length ? `<div class="card"><div class="list">${list.map(c => { const o = openSigs().filter(s => s.chantierId === c.id).length, m = L('materiel').filter(x => x.chantierId === c.id);
    return `<div class="li click" data-act="ouvrirChantier" data-id="${esc(c.id)}"><div class="grow"><div class="t">${esc(c.nom)} ${c.devis ? `<span class="mono small faint">${esc(c.devis)}</span>` : ''}</div><div class="small muted">${esc([c.client, c.adresse].filter(Boolean).join(' · '))}</div></div>
      ${o ? chip(o + ' ouvert' + (o > 1 ? 's' : ''), 'bad') : ''}${m.length ? chip(`Matériel ${m.filter(x => x.charge).length}/${m.length}`) : ''}${c.statut === 'termine' ? chip('Terminé') : ''}</div>`; }).join('')}</div></div>` : `<div class="empty"><p>Aucun chantier.</p></div>`}`;
}
function vEquipe() {
  const r = R(), P = L('personnes').sort((a, b) => (a.actif === false) - (b.actif === false) || a.nom.localeCompare(b.nom));
  const role = x => ({ technicien: 'Technicien', chef: "Chef d'équipe", bureau: 'Bureau' }[x] || x);
  const peutModifier = p => estAdmin() || p.id === S.moi.id || (!p.admin && p.role === 'technicien');
  return `<h1>Équipe & réglages</h1>
  <div class="card"><h2>L'équipe</h2>
    <div class="list">${P.map(p => `<div class="li"><div class="avatar" style="width:36px;height:36px;font-size:13px">${esc(initiales(p.nom))}</div><div class="grow"><div class="t">${esc(p.nom)}</div><div class="small muted">${role(p.role)}${p.niveau ? ' · ' + esc(p.niveau) : ''}${p.binome ? ' · binôme : ' + esc(prenom(techName(p.binome))) : ''}</div></div>
      ${p.admin ? chip('Admin', 'brand') : ''}${p.actif === false ? chip('Inactif') : p.pinDefini ? chip('Code PIN ✓', 'ok') : chip('Pas de code PIN', 'warn')}${peutModifier(p) ? `<button class="sm" data-act="persEdit" data-id="${esc(p.id)}">Modifier</button>` : ''}</div>
      ${S.confirm === 'pers' + p.id ? formPersonne(p) : ''}`).join('')}</div>
    ${S.confirm === 'persNew' ? formPersonne(null) : `<div><button class="sm primary" data-act="persNew">+ Ajouter une personne</button></div>`}
    <p class="tiny muted">Chaque personne a son propre code PIN à 6 chiffres. Il est tapé ici une fois, puis gardé chiffré sur le serveur : il n'est affiché nulle part. Un technicien désactivé garde son historique.${estAdmin() ? '' : " Les fiches du bureau et des chefs d'équipe se gèrent par un administrateur."}</p></div>
  ${estAdmin() ? '' : `<div class="card"><h2>Réglages</h2><p class="small">Heures : ${fq(r.base)} h normales, majorées à 25 % jusqu'à ${fq(r.seuil25)} h, panier au-delà de ${fq(r.panierH)} h par jour, date limite le ${r.butoir} du mois suivant.<br>Export Sage : main d'œuvre SAV ${fq(r.mo_sav)} € HT/h, plomberie ${fq(r.mo_plomb)} € HT/h, déplacement ${fq(r.km_pv)} € HT/km.</p><p class="tiny muted">Seul un administrateur peut les modifier.</p></div>`}
  ${!estAdmin() ? '' : `<form class="card" id="fRegles"><h2>Heures</h2><div class="grid">
    <label class="f">Heures normales / semaine<input id="r-base" type="number" step="0.5" value="${r.base}"></label>
    <label class="f">Majorées 25 % jusqu'à<input id="r-s25" type="number" step="0.5" value="${r.seuil25}"></label>
    <label class="f">Panier si journée de plus de (h)<input id="r-pan" type="number" step="0.5" value="${r.panierH}"></label>
    <label class="f">Date limite (jour du mois suivant)<input id="r-but" type="number" min="1" max="28" value="${r.butoir}"></label></div>
    <p class="tiny muted">Après la date limite, le mois précédent est verrouillé : un technicien qui voit une erreur la signale, et le bureau accepte (la semaine se rouvre) ou refuse.</p>
    <h2>Déplacements</h2><label class="f">Adresse du siège (départ des km)<input id="r-siege" value="${esc(r.siege)}"></label>
    <h2>Export Sage : prix de vente HT</h2>
    <div class="grid"><label class="f">Main d'œuvre SAV (€ HT / h)<input id="r-mos" type="number" step="0.01" value="${r.mo_sav}"></label>
    <label class="f">Main d'œuvre plomberie (€ HT / h)<input id="r-mop" type="number" step="0.01" value="${r.mo_plomb}"></label>
    <label class="f">Déplacement (€ HT / km)<input id="r-km" type="number" step="0.01" value="${r.km_pv}"></label></div>
    <p class="tiny muted">Ce sont les prix que Sage affichera. Le calcul interne (frais généraux ${fq(r.tauxFG)} %, bénéfice ${fq(r.benef)} %) est fait tout seul ; le prix des pièces part du prix d'achat saisi sur le bon.</p>
    <div><button class="primary" type="submit">Enregistrer les réglages</button></div></form>`}`;
}
function formPersonne(p) {
  p = p || {};
  return `<form class="card flat" id="fPers" data-id="${esc(p.id || '')}"><div class="grid">
    <label class="f">Prénom et nom<input id="p-nom" value="${esc(p.nom || '')}"></label>
    <label class="f">Rôle<select id="p-role">${[['technicien', 'Technicien'], ['chef', "Chef d'équipe (terrain + bureau)"], ['bureau', 'Bureau']].filter(([v]) => estAdmin() || v === 'technicien' || v === p.role).map(([v, l]) => `<option value="${v}" ${p.role === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="f">Niveau<select id="p-niv">${['', 'Confirmé', 'Novice', 'Apprenti'].map(n => `<option ${p.niveau === n ? 'selected' : ''}>${n}</option>`).join('')}</select></label>
    <label class="f">Binôme habituel<select id="p-bin"><option value="">—</option>${techs().filter(t => t.id !== p.id).map(t => `<option value="${esc(t.id)}" ${p.binome === t.id ? 'selected' : ''}>${esc(t.nom)}</option>`).join('')}</select></label>
    ${p.id ? `<label class="f">État<select id="p-act"><option value="1">Actif</option><option value="0" ${p.actif === false ? 'selected' : ''}>Désactivé</option></select></label>` : ''}</div>
    ${estAdmin() ? `<label class="check" style="border:0"><input type="checkbox" id="p-admin" ${p.admin ? 'checked' : ''} ${p.id === S.moi.id ? 'disabled' : ''}><div class="grow"><div class="t">Administrateur</div><div class="tiny muted">${p.id === S.moi.id ? 'Vos propres droits ne peuvent être retirés que par un autre administrateur.' : 'Peut nommer des administrateurs, changer les réglages et gérer les fiches du bureau.'}</div></div></label>` : ''}
    <div class="row"><button class="primary sm" type="submit">${p.id ? 'Enregistrer' : 'Ajouter'}</button><button type="button" class="sm ghost" data-act="cancelConfirm">Annuler</button></div>
    ${p.id ? `<div class="row"><input id="p-pin" type="password" inputmode="numeric" autocomplete="new-password" maxlength="6" placeholder="Nouveau code PIN (6 chiffres)" style="width:240px"><button type="button" class="sm" data-act="persPin" data-id="${esc(p.id)}">Définir le code PIN</button></div>
      <p class="tiny muted">Choisissez le code avec la personne, ou laissez-la le taper. Demande du réseau. Le changer déconnecte ses téléphones.</p>` : ''}</form>`;
}
/* ---------- voyant « État de santé » : le détail ---------- */
function depuisCourt(ms) { const m = Math.round((Date.now() - ms) / 60000); return m < 1 ? 'à l\'instant' : m < 60 ? `il y a ${m} min` : m < 1440 ? `il y a ${Math.floor(m / 60)} h` : `il y a ${Math.floor(m / 1440)} j`; }
function vSante() {
  const s = santeActuelle() || {}, e = etatSante(), gris = e.c === 'gris', obs = s.observation > Date.now();
  const testEnCours = (s.controles || []).some(c => c.id === 'test');
  const LIB = { vert: 'Tout va bien', orange: 'À surveiller', rouge: 'À traiter vite', gris: 'Impossible de vérifier' };
  const COUL = n => n == null ? 'gris' : ['vert', 'orange', 'rouge'][n];
  const ctrl = (s.controles || []).map(c => {
    const k = gris ? 'gris' : COUL(c.niveau); // contrôle trop vieux : on n'affiche pas ses couleurs (jamais un vieux vert)
    return `<div class="card sante-ctrl ${k}"><div class="row"><span class="pt ${k}"></span><div class="grow"><b>${esc(c.nom)}</b><div class="small muted">${esc(c.mesure || '')}</div></div>${gris ? '' : chip(LIB[k], { vert: 'ok', orange: 'warn', rouge: 'bad', gris: '' }[k])}</div>
      <p class="small">${esc(c.explication || '')}</p>
      ${c.conseil && !gris ? `<p class="small"><b>${c.niveau === 2 ? 'Plan de secours' : 'À prévoir'} :</b> ${esc(c.conseil)}</p>` : ''}
      ${c.aide ? `<p class="tiny muted">${esc(c.aide)}</p>` : ''}</div>`;
  }).join('');
  const h = s.histo || [];
  return `<div class="row between"><h1>État de santé</h1></div>
  <div class="card sante-tete ${e.c}"><div class="row"><span class="pt big ${e.c}"></span><div class="grow"><b style="font-size:18px">${LIB[e.c]}</b>
    <div class="small muted">${s.at ? `Dernier contrôle ${depuisCourt(s.at)} (${esc(fdt(s.at))})` : 'Aucun contrôle pour l\'instant'}</div></div></div>
    ${e.raison ? `<p class="small">${esc(e.raison)}</p>` : ''}
    ${obs ? `<p class="small tint" style="padding:8px 10px;border-radius:10px">Période d'observation jusqu'au ${esc(fdate(iso(new Date(s.observation))))} : le voyant mesure et enregistre, et reste discret. Ensuite, on règle les seuils sur les vrais chiffres.</p>` : ''}</div>
  ${ctrl}
  ${h.length ? `<div class="sect"><h2>Relevés des derniers jours</h2><span class="small faint">pour régler les seuils</span></div><div class="tablewrap"><table><thead><tr><th>Jour</th><th>Rapidité</th><th>Lignes</th><th>Erreurs</th><th>Drive</th></tr></thead>
    <tbody>${h.map(x => `<tr><td>${esc(fdate(x.j))}</td><td>${esc((x.r || '').replace('Médiane sur 24 h : ', '').split(' (')[0])}</td><td>${esc(x.l || '')}</td><td>${esc(x.e || '')}</td><td>${esc(x.d || '')}</td></tr>`).join('')}</tbody></table></div>` : ''}
  ${estAdmin() ? `<div class="card"><h2>Administration</h2><div class="row wrap">${testEnCours ? '<button class="sm" data-act="santeArret">Arrêter le test</button>' : '<button class="sm" data-act="santeTest">Tester l\'alerte</button>'}<button class="sm" data-act="santeControle">Relancer le contrôle maintenant</button></div>
    <p class="tiny muted">« Tester l'alerte » met la pastille à l'orange pendant 15 minutes et envoie un mail de test au propriétaire du classeur : de quoi vérifier que tout marche.</p></div>` : ''}
  <p class="tiny muted">Ce voyant surveille la santé de l'outil (rapidité, place, sauvegardes, erreurs), pas l'exactitude des calculs : les heures et les montants se vérifient comme d'habitude. Un mail part au propriétaire du classeur quand un point passe au rouge (une seule fois par problème), et un point chaque lundi.</p>`;
}

function vJournal() {
  if (!S.journal) { chargerJournal(); return `<h1>Journal</h1><p class="muted">Chargement…</p>`; }
  return `<div class="row between"><h1>Journal</h1><button class="sm" data-act="journalMaj">${ico('refresh')} Actualiser</button></div><p class="muted small">Chaque action est horodatée : qui a signalé, qui a commandé, qui a validé les heures. Les 300 dernières.</p>
  ${S.journal.length ? `<div class="card"><div class="list">${S.journal.map(j => `<div class="li" style="align-items:flex-start"><span class="mono small faint" style="width:92px;flex:none">${fdt(j.at)}</span><div class="grow"><b>${esc(j.action)}</b>${j.chantier ? ` · ${esc(j.chantier)}` : ''}<div class="small muted">${esc(j.qui)}${j.detail ? ' — ' + esc(j.detail) : ''}</div></div></div>`).join('')}</div></div>` : `<div class="empty"><p>Aucune action pour l'instant.</p></div>`}`;
}
async function chargerJournal() {
  try { const r = await api('journal'); S.journal = r.ok ? r.lignes : []; if (!r.ok) toast(r.erreur, true); } catch (e) { S.journal = []; toast('Le journal demande du réseau.', true); }
  if (S.view === 'journal') render();
}
function vPlus() {
  return `<h1>Plus</h1><div class="menu-plus">${[['chantiers', 'Chantiers', 'site'], ['equipe', 'Équipe & réglages', 'users'], ['journal', 'Journal', 'journal'], ['reglages', 'Thème et compte', 'settings']].map(([v, l, i]) => `<a class="tile t-brand" href="#${v}" style="text-decoration:none;color:inherit">${ico(i)}<b>${l}</b></a>`).join('')}</div>`;
}

/* ================= événements ================= */
async function photoDepuisFichier(f) { return ajouterPhoto(await OUTILS.compress(f)); }
async function kmVers(depart, label) {
  readBon(); const d = S.draft, ch = byId('chantiers', d.chantierId), arrivee = d.adresse || (ch && ch.adresse);
  if (!arrivee) { toast("Indiquez d'abord l'adresse (ou choisissez un chantier qui en a une).", true); return; }
  if (!navigator.onLine) { toast('Calcul impossible sans réseau : tapez les km à la main.', true); return; }
  toast('Calcul de l\'itinéraire…');
  try { const r = await api('distance', { depart, arrivee }); if (!r.ok) { toast(r.erreur, true); return; } d.km = r.km; garderDraft(); render(); toast(`${r.km} km par la route ${label}`); }
  catch (e) { toast('Calcul impossible pour le moment : tapez les km à la main.', true); }
}
document.addEventListener('click', async e => {
  const b = e.target.closest('[data-act]'); if (!b) return;
  const a = b.dataset.act, id = b.dataset.id;
  switch (a) {
    case 'go': S.sigType = b.dataset.type; S.draft = null; location.hash = '#' + b.dataset.v; return;
    case 'ouvrirChantier': e.preventDefault(); e.stopPropagation(); S.sel = id; if (location.hash === '#chantier') render(); else location.hash = '#chantier'; return;
    case 'demo': try { toast('Chargement des exemples…'); const r = await api('demo_charger'); if (!r.ok) return toast(r.erreur, true); await synchroniser(true); toast('Exemples chargés'); } catch (x) { toast('Demande du réseau.', true); } return;
    case 'santeTest': case 'santeControle': case 'santeArret': {
      b.disabled = true;
      try {
        const r = await api(a === 'santeControle' ? 'sante_controle' : 'sante_test', a === 'santeArret' ? { arret: true } : {});
        if (!r.ok) { b.disabled = false; return toast(r.erreur, true); }
        S.sante = r.sante || S.sante; S.net = 'ok';
        toast(a === 'santeControle' ? 'Contrôle relancé' : a === 'santeArret' ? 'Test arrêté' : r.mail ? 'Test lancé : pastille orange 15 min, mail envoyé au propriétaire du classeur' : 'Test lancé, mais le mail n\'est pas parti (autorisation à donner dans le Google Sheet ?)', a === 'santeTest' && !r.mail);
      } catch (x) { toast('Demande du réseau.', true); }
      majSante(); return render();
    }
    case 'demoOff': try { const r = await api('demo_effacer'); if (!r.ok) return toast(r.erreur, true); await synchroniser(true); toast('Exemples effacés'); } catch (x) { toast('Demande du réseau.', true); } return;
    case 'sigReset': jeterDraft('sig'); S.draft = null; return render();
    case 'phDel': {
      if (b.dataset.k === 'sg') { readSig(); S.draft.photos.splice(+b.dataset.i, 1); garderDraft(); $('sg-thumbs').innerHTML = thumbsEdit(S.draft.photos, 'sg'); hydraterPhotos($('sg-thumbs')); }
      return;
    }
    case 'phEdit': {
      const k = b.dataset.k, i = +b.dataset.i;
      if (k === 'sg') readSig(); else readBon();
      const old = k === 'sg' ? S.draft.photos[i] : S.draft.pieces[i].photo;
      const blob = await OUTILS.annoter(old); if (!blob) return;
      const nid = await remplacerPhoto(old, blob);
      if (k === 'sg') S.draft.photos[i] = nid; else S.draft.pieces[i].photo = nid;
      garderDraft(); render(); return;
    }
    case 'hwk': { const n = +b.dataset.n; if (S.view === 'mes-heures') { readHrs(); S.draft = null; } S.week = n ? addDays(S.week, n) : mondayOf(new Date()); return render(); }
    case 'hadd': { readHrs(); const d = S.draft, i = +b.dataset.i, prev = d.days[i].lignes.at(-1) || (d.days[i - 1] || { lignes: [] }).lignes.at(-1) || {}; d.days[i].lignes.push({ chantierId: prev.chantierId || '', heures: '', note: '' }); return render(); }
    case 'hdel': readHrs(); S.draft.days[+b.dataset.i].lignes.splice(+b.dataset.j, 1); return render();
    case 'hsend': return saveWeek(true);
    case 'hsel': S.hTech = id || null; return render();
    case 'hval': e.stopPropagation(); envoyer('heures_valider', { techId: id, wk: S.week }, 'Semaine validée'); return;
    case 'corrAsk': { const m = ($('corr-msg')?.value || '').trim(); if (!m) { toast('Expliquez en quelques mots ce qui est faux.', true); return; } envoyer('corr_demander', { id: 'co' + uid(), wk: S.week, message: m }, 'Demande envoyée au bureau'); S.draft = null; return render(); }
    case 'corrOk': case 'corrNo': envoyer('corr_traiter', { id, accepter: a === 'corrOk', reponse: ($('corr-rep-' + id)?.value || '').trim() }, a === 'corrOk' ? 'Semaine rouverte' : 'Demande refusée'); return;
    case 'pdfMine': return OUTILS.pdfMonth(S.moi.id);
    case 'pdfTech': e.stopPropagation(); return OUTILS.pdfMonth(id);
    case 'pdfMonth': return OUTILS.pdfMonth();
    case 'csvMonth': return OUTILS.csvMonth();
    case 'newBon': { const sv = lireDraft('bon'); S.draft = sv && sv.neuf ? Object.assign(sv, { restored: true }) : nouveauBon(); if (S.view === 'bon-edit') render(); else location.hash = '#bon-edit'; return; }
    case 'bonReset': jeterDraft('bon'); S.draft = nouveauBon(); return render();
    case 'openBon': S.sel = id; location.hash = '#bon'; return;
    case 'editBon': { const x = byId('bons', S.sel), sv = lireDraft('bon'); S.draft = sv && sv.id === x.id ? Object.assign(sv, { restored: true }) : Object.assign({ kind: 'bon' }, JSON.parse(JSON.stringify(x)), { heures: x.heures || '', km: x.km || '' }); location.hash = '#bon-edit'; return; }
    case 'padd': readBon(); S.draft.pieces.push({ designation: '', ref: '', qte: 1, unite: 'u', photo: null }); garderDraft(); render(); { const ins = document.querySelectorAll('[data-p$="-designation"]'); ins[ins.length - 1]?.focus(); } return;
    case 'pdel': readBon(); S.draft.pieces.splice(+b.dataset.i, 1); garderDraft(); return render();
    case 'sigerase': if (OUTILS.pad) OUTILS.pad.effacer(); if (S.draft) { S.draft.sigData = null; garderDraft(); } return;
    case 'sigclear': readBon(); S.draft.signature = null; garderDraft(); return render();
    case 'bonSave': return saveBon(false);
    case 'kmSiege': { readBon(); const ch = byId('chantiers', S.draft.chantierId); if (ch && ch.km != null && ch.km !== '') { S.draft.km = num(ch.km); garderDraft(); return render(); } return kmVers(R().siege, 'depuis le siège'); }
    case 'kmIci': {
      if (!navigator.geolocation) { toast('Localisation indisponible sur ce téléphone.', true); return; }
      toast('Localisation (un seul point)…');
      navigator.geolocation.getCurrentPosition(p => kmVers({ lat: p.coords.latitude, lng: p.coords.longitude }, 'depuis votre position'), () => toast('Localisation refusée ou impossible : tapez les km à la main.', true), { enableHighAccuracy: false, timeout: 15000, maximumAge: 60000 });
      return;
    }
    case 'kmPrec': {
      readBon(); const d = S.draft;
      const prec = L('bons').filter(x => x.id !== d.id && (x.techIds || []).includes(S.moi.id) && x.date === d.date && x.adresse).sort((x, y) => (y.createdAt || 0) - (x.createdAt || 0))[0];
      let adr = prec && prec.adresse;
      if (!adr) { const h = L('heures').find(x => x.techId === S.moi.id && x.date === d.date); const l = h && (h.lignes || []).find(l => l.chantierId !== d.chantierId && byId('chantiers', l.chantierId)); adr = l && byId('chantiers', l.chantierId).adresse; }
      if (!adr) { toast('Pas de chantier précédent trouvé ce jour-là : utilisez une autre option.', true); return; }
      return kmVers(adr, 'depuis le chantier précédent');
    }
    case 'pdfBon': return OUTILS.pdfBon(byId('bons', S.sel));
    case 'sageBon': { const x = byId('bons', S.sel); await OUTILS.sageBon(x, ($('sage-taux') || {}).value); if (!x.exporte) envoyer('bon_exporte', { id: x.id }); return; }
    case 'delBon': S.confirm = 'bon' + id; return render();
    case 'delBonYes': S.confirm = null; envoyer('bon_supprimer', { id }, 'Bon supprimé'); location.hash = '#bons'; return;
    case 'cancelConfirm': S.confirm = null; return render();
    case 'sigNext': { const s = byId('signalements', id), nx = NEXT[s.statut]; if (!nx) return; envoyer('sig_etape', { id, de: s.statut, vers: nx[0], note: ($('note-' + id)?.value || '').trim() }, ST[nx[0]][0]); return; }
    case 'sigNote': { const note = ($('note-' + id)?.value || '').trim(); if (!note) return; envoyer('sig_etape', { id, vers: 'note', note }, 'Note ajoutée'); return; }
    case 'sigReopen': envoyer('sig_etape', { id, vers: 'rouvrir' }, 'Rouvert'); return;
    case 'copyRecap': { const t = $('recapTxt').textContent; try { await navigator.clipboard.writeText(t); toast('Récap copié'); } catch (x) { const rg = document.createRange(); rg.selectNodeContents($('recapTxt')); const sl = getSelection(); sl.removeAllRanges(); sl.addRange(rg); toast('Texte sélectionné : copiez-le'); } return; }
    case 'chNew': S.confirm = S.confirm === 'chNew' ? null : 'chNew'; return render();
    case 'chEdit': S.confirm = S.confirm === 'chEdit' ? null : 'chEdit'; return render();
    case 'chKm': { const adr = $('ch-ad').value.trim(); if (!adr) { toast("Indiquez d'abord l'adresse.", true); return; } try { toast('Calcul…'); const r = await api('distance', { depart: R().siege, arrivee: adr }); if (!r.ok) return toast(r.erreur, true); $('ch-km').value = r.km; toast(`${r.km} km par la route depuis le siège`); } catch (x) { toast('Demande du réseau.', true); } return; }
    case 'matDel': e.preventDefault(); envoyer('materiel_supprimer', { id }); return;
    case 'persNew': S.confirm = 'persNew'; return render();
    case 'persEdit': S.confirm = S.confirm === 'pers' + id ? null : 'pers' + id; return render();
    case 'persPin': {
      const pin = ($('p-pin')?.value || '').trim();
      if (!/^\d{6}$/.test(pin)) { toast('Le code PIN doit faire exactement 6 chiffres.', true); return; }
      try { const r = await api('personne_pin', { id, pin }); $('p-pin').value = ''; if (!r.ok) return toast(r.erreur, true); toast('Code PIN enregistré'); await synchroniser(true); S.confirm = null; render(); }
      catch (x) { toast('Définir un code demande du réseau.', true); }
      return;
    }
    case 'allerBureauEquipe': e.preventDefault(); localStorage.setItem('mode', 'bureau'); S.mode = 'bureau'; S.draft = null; location.hash = '#equipe'; return;
    case 'journalMaj': S.journal = null; return render();
    case 'syncNow': await synchroniser(true); toast(S.net === 'off' ? 'Pas de réseau pour le moment' : 'À jour'); return render();
    case 'echecsVider': S.echecs = []; persister(); return render();
    case 'logout': return deconnecter();
  }
});
document.addEventListener('change', async e => {
  const t = e.target;
  if (t.name === 'theme') { localStorage.setItem('theme', t.value); appliquerTheme(); return; }
  if (t.name === 'mode') { localStorage.setItem('mode', t.value); S.mode = t.value; S.draft = null; return render(); }
  if (t.id === 'fSt') { S.filtre = t.value; return render(); }
  if (t.id === 'fChant') { S.fChantier = t.value; return render(); }
  if (t.id === 'hMonth' || t.id === 'myMonth') { S.month = t.value; return; }
  if (t.name === 'sg-type') { readSig(); $('sg-q-w').hidden = S.draft.type !== 'manque'; $('sg-des-l').textContent = S.draft.type === 'manque' ? 'Ce qui manque' : 'Le problème en quelques mots'; garderDraft(); return; }
  if (t.id === 'sg-ch') { $('sg-autre-w').hidden = t.value !== '_autre'; return; }
  if (t.name === 'bn-type') { readBon(); garderDraft(); return render(); }
  if (t.id === 'bn-ch') { readBon(); const c = byId('chantiers', S.draft.chantierId); if (c) { if (!S.draft.client) S.draft.client = c.client || ''; if (!S.draft.adresse) S.draft.adresse = c.adresse || ''; if (!S.draft.km && c.km != null && c.km !== '') S.draft.km = num(c.km); } garderDraft(); return render(); }
  if (t.dataset.mat) { const m = byId('materiel', t.dataset.mat); envoyer('materiel_enregistrer', { item: Object.assign({}, m, { charge: t.checked }) }); return; }
  if (t.dataset.pa !== undefined) { envoyer('bon_pieces', { id: S.sel, i: +t.dataset.pa, champs: { pa: t.value === '' ? null : num(t.value) } }); return; }
  if (t.dataset.pd !== undefined) { envoyer('bon_pieces', { id: S.sel, i: +t.dataset.pd, champs: { designation: t.value.trim() } }); return; }
  if (t.dataset.pq !== undefined) { envoyer('bon_pieces', { id: S.sel, i: +t.dataset.pq, champs: { qte: num(t.value) } }); return; }
  if (t.id === 'sg-photo' && t.files.length) { readSig(); const files = [...t.files]; t.value = ''; for (const f of files) S.draft.photos.push(await photoDepuisFichier(f)); garderDraft(); $('sg-thumbs').innerHTML = thumbsEdit(S.draft.photos, 'sg'); hydraterPhotos($('sg-thumbs')); return; }
  if (t.dataset.pphoto !== undefined && t.files.length) { readBon(); const i = +t.dataset.pphoto, f = t.files[0]; t.value = ''; S.draft.pieces[i].photo = await photoDepuisFichier(f); garderDraft(); return render(); }
});
let autoT = null;
document.addEventListener('input', () => { if (S.view !== 'signaler' && S.view !== 'bon-edit') return; clearTimeout(autoT); autoT = setTimeout(() => { if (S.view === 'signaler') readSig(); else readBon(); garderDraft(); }, 400); });
document.addEventListener('submit', e => {
  const f = e.target; e.preventDefault();
  if (f.id === 'fSig') {
    readSig(); const d = S.draft;
    if (!d.chantierId) { toast('Choisissez le chantier.', true); return; }
    if (!d.designation) { toast('Décrivez ce qui manque ou le problème.', true); return; }
    const sig = { id: d.id, type: d.type, chantierId: d.chantierId === '_autre' ? '' : d.chantierId, autre: d.chantierId === '_autre' ? d.autre : '', designation: d.designation, qte: d.type === 'manque' ? d.qte : null, unite: d.unite, urgence: d.urgence, passage: d.passage || null, commentaire: d.commentaire, photos: d.photos, createdAt: Date.now() };
    envoyer('sig_enregistrer', { sig }, 'Envoyé au bureau');
    jeterDraft('sig'); S.draft = null; location.hash = '#accueil'; return;
  }
  if (f.id === 'fHrs') return saveWeek(false);
  if (f.id === 'fBon') return saveBon(true);
  if (f.id === 'fCh') {
    const nom = $('ch-nom').value.trim(); if (!nom) { toast('Donnez un nom au chantier.', true); return; }
    const ex = byId('chantiers', f.dataset.id) || {};
    const chantier = Object.assign({}, ex, { id: f.dataset.id || 'ch' + uid(), nom, devis: $('ch-dev').value.trim(), client: $('ch-cl').value.trim(), adresse: $('ch-ad').value.trim(), chef: $('ch-chef').value.trim(), km: $('ch-km').value === '' ? null : num($('ch-km').value), statut: $('ch-st') ? $('ch-st').value : 'encours', notes: $('ch-notes').value.trim() });
    envoyer('chantier_enregistrer', { chantier }, f.dataset.id ? 'Chantier enregistré' : 'Chantier ajouté'); S.confirm = null; return render();
  }
  if (f.id === 'fMat') {
    const des = $('mat-des').value.trim(); if (!des) return;
    envoyer('materiel_enregistrer', { item: { id: 'mt' + uid(), chantierId: S.sel, designation: des, qte: $('mat-q').value === '' ? null : num($('mat-q').value), unite: $('mat-u').value, charge: false, createdAt: Date.now() } });
    render(); $('mat-des')?.focus(); return;
  }
  if (f.id === 'fPers') {
    const nom = $('p-nom').value.trim(); if (!nom) { toast('Nom manquant.', true); return; }
    const ex = byId('personnes', f.dataset.id) || {};
    const personne = Object.assign({}, ex, { id: f.dataset.id || 'p' + uid(), nom, role: $('p-role').value, niveau: $('p-niv').value, binome: $('p-bin').value, actif: $('p-act') ? $('p-act').value === '1' : true, admin: $('p-admin') ? $('p-admin').checked : !!ex.admin });
    envoyer('personne_enregistrer', { personne }, f.dataset.id ? 'Enregistré' : 'Ajouté : définissez maintenant son code PIN (Modifier)'); S.confirm = null; return render();
  }
  if (f.id === 'fRegles') {
    const g = i => num($(i).value);
    envoyer('params_enregistrer', { params: { base: g('r-base'), seuil25: g('r-s25'), panierH: g('r-pan'), butoir: g('r-but') || 3, siege: $('r-siege').value.trim(), mo_sav: g('r-mos'), mo_plomb: g('r-mop'), km_pv: g('r-km') } }, 'Réglages enregistrés');
    render();
  }
});

/* ---------- tableau des écrans ---------- */
const VUES = {
  accueil: vAccueil, signaler: vSignaler, 'mes-heures': vMesHeures, bons: vBons, bon: vBon, 'bon-edit': vBonEdit, chantier: vChantier, reglages: vReglages,
  signalements: vSignalements, recap: vRecap, heures: vHeures, chantiers: vChantiers, equipe: vEquipe, journal: vJournal, plus: vPlus, sante: vSante,
  _apres() { if (S.view === 'bon-edit') OUTILS.setupPad(S.draft, () => garderDraft()); else OUTILS.pad = null; monterCarte(); },
  _quitter(de, vers) {
    if (de === 'signaler') { readSig(); garderDraft(); }
    if (de === 'bon-edit') { readBon(); garderDraft(); }
    if (de === 'accueil') { openSigs().filter(s => s.techId === S.moi.id && s.statut === 'livre').forEach(s => { S.vusLivres[s.id] = 1; }); persister(); }
    if (de === 'journal') S.journal = null;
    if (!['signaler', 'mes-heures', 'bon-edit'].includes(vers)) S.draft = null;
    if (vers === 'signaler' && S.draft && S.draft.kind !== 'sig') S.draft = null;
    if (vers === 'bon-edit' && S.draft && S.draft.kind !== 'bon') S.draft = null;
  },
};
