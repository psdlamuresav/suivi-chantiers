// Suivi chantiers PSD — outils : photos (compression, annotation), signature, PDF, export Sage et CSV.
/* global S, R, L, $, esc, iso, addDays, fdate, fdateL, fdt, num, fhm, fq, slug, monthLabel, chName, techName, weekDocs, calcWeek,
   monthWeeks, aPreciser, urlPhoto, toast, SPECIAUX, jspdf, XLSX */
'use strict';

const OUTILS = (() => {
  const BLEU = [44, 85, 160], BLEU2 = [61, 147, 211], GRIS = [90, 100, 110];

  /* ---------- fichiers ---------- */
  function enregistrer(nom, blob) {
    const u = URL.createObjectURL(blob), a = document.createElement('a');
    a.href = u; a.download = nom; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 30000);
  }
  async function logoData() {
    if (logoData.v !== undefined) return logoData.v;
    try { // logo réduit (sinon chaque PDF pèserait 1 Mo)
      const bmp = await createImageBitmap(await (await fetch('img/logo-psd.png')).blob()), c = document.createElement('canvas');
      c.width = 360; c.height = Math.round(360 * bmp.height / bmp.width); const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      logoData.v = c.toDataURL('image/jpeg', 0.9);
    }
    catch (e) { logoData.v = null; }
    return logoData.v;
  }
  function pdfLib() { if (!window.jspdf) { toast("Le module PDF n'a pas pu se charger.", true); return null; } return window.jspdf.jsPDF; }
  async function entete(doc, titre, sous, largeur) {
    const lg = await logoData(), W = largeur || 210;
    if (lg) { try { doc.addImage(lg, 'JPEG', 14, 9, 27, 9); } catch (e) { /* logo illisible */ } }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(13); doc.setTextColor(20, 30, 40); doc.text(titre, 46, 15);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); doc.setTextColor(...GRIS); if (sous) doc.text(sous, 46, 20.5);
    doc.setDrawColor(...BLEU); doc.setLineWidth(0.6); doc.line(14, 25, W - 14, 25); doc.setTextColor(20, 30, 40);
  }

  /* ---------- photos ---------- */
  async function compress(file) {
    try {
      const bmp = await createImageBitmap(file), s = Math.min(1, 1600 / Math.max(bmp.width, bmp.height));
      const c = document.createElement('canvas'); c.width = Math.round(bmp.width * s); c.height = Math.round(bmp.height * s);
      c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
      return await new Promise(r => c.toBlob(b => r(b || file), 'image/jpeg', 0.82));
    } catch (e) { return file; }
  }
  // Éditeur plein écran : entourer, flécher ou écrire au doigt sur une photo. Renvoie la nouvelle image (ou null).
  function annoter(id) {
    return new Promise(async fin => {
      const src = await urlPhoto(id);
      if (!src) { toast('Photo pas encore disponible sur ce téléphone.', true); fin(null); return; }
      const img = new Image(); img.src = src; await img.decode().catch(() => {});
      const ov = document.createElement('div'); ov.className = 'editor';
      ov.innerHTML = `<div class="bar"><button data-e="annuler">Annuler</button><div class="row" style="gap:6px">
        <button data-e="cercle" class="on" aria-label="Entourer">◯</button><button data-e="fleche" aria-label="Flèche">↗</button><button data-e="trait" aria-label="Dessiner">✎</button><button data-e="texte" aria-label="Texte">T</button>
        <button data-e="couleur" aria-label="Couleur"><span class="sw" style="background:#e0262b"></span></button><button data-e="retour" aria-label="Défaire">↶</button></div><button data-e="ok" class="primary">OK</button></div>
        <div class="zone"><canvas></canvas></div><p class="tiny" style="color:#bbb;text-align:center;padding:8px;margin:0">Entourez la fuite ou la pièce avec le doigt.</p>`;
      document.body.appendChild(ov);
      const cv = ov.querySelector('canvas'), g = cv.getContext('2d');
      cv.width = img.naturalWidth; cv.height = img.naturalHeight;
      const COUL = ['#e0262b', '#ffd400', '#ffffff', '#1f6fd1'];
      let outil = 'cercle', ci = 0, formes = [], cur = null;
      const ep = () => Math.max(4, cv.width / 160);
      function dessiner() {
        g.drawImage(img, 0, 0);
        for (const f of [...formes, cur].filter(Boolean)) {
          g.strokeStyle = g.fillStyle = f.c; g.lineWidth = ep(); g.lineCap = g.lineJoin = 'round';
          if (f.t === 'trait') { g.beginPath(); f.p.forEach(([x, y], i) => i ? g.lineTo(x, y) : g.moveTo(x, y)); g.stroke(); }
          else if (f.t === 'cercle') { const cx = (f.a[0] + f.b[0]) / 2, cy = (f.a[1] + f.b[1]) / 2; g.beginPath(); g.ellipse(cx, cy, Math.abs(f.b[0] - f.a[0]) / 2 + 1, Math.abs(f.b[1] - f.a[1]) / 2 + 1, 0, 0, 7); g.stroke(); }
          else if (f.t === 'fleche') { const [x1, y1] = f.a, [x2, y2] = f.b, an = Math.atan2(y2 - y1, x2 - x1), L2 = ep() * 5;
            g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.lineTo(x2 - L2 * Math.cos(an - 0.5), y2 - L2 * Math.sin(an - 0.5)); g.moveTo(x2, y2); g.lineTo(x2 - L2 * Math.cos(an + 0.5), y2 - L2 * Math.sin(an + 0.5)); g.stroke(); }
          else if (f.t === 'texte') { g.font = `bold ${Math.round(ep() * 7)}px system-ui, sans-serif`; g.lineWidth = ep() / 1.5; g.strokeStyle = '#000'; g.strokeText(f.s, f.a[0], f.a[1]); g.fillText(f.s, f.a[0], f.a[1]); }
        }
      }
      dessiner();
      const pt = e => { const b = cv.getBoundingClientRect(); return [(e.clientX - b.left) * cv.width / b.width, (e.clientY - b.top) * cv.height / b.height]; };
      cv.onpointerdown = e => {
        e.preventDefault(); const p = pt(e);
        if (outil === 'texte') { const s = prompt('Texte à écrire sur la photo :'); if (s) { formes.push({ t: 'texte', c: COUL[ci], a: p, s }); dessiner(); } return; }
        cv.setPointerCapture(e.pointerId); cur = outil === 'trait' ? { t: 'trait', c: COUL[ci], p: [p] } : { t: outil, c: COUL[ci], a: p, b: p };
      };
      cv.onpointermove = e => { if (!cur) return; const p = pt(e); if (cur.t === 'trait') cur.p.push(p); else cur.b = p; dessiner(); };
      cv.onpointerup = cv.onpointercancel = () => { if (cur) { formes.push(cur); cur = null; dessiner(); } };
      const fermer = v => { ov.remove(); fin(v); };
      ov.querySelector(".bar").onclick = e => {
        const b = e.target.closest('[data-e]'); if (!b) return; const k = b.dataset.e;
        if (['cercle', 'fleche', 'trait', 'texte'].includes(k)) { outil = k; ov.querySelectorAll('[data-e]').forEach(x => x.classList.toggle('on', x === b)); }
        else if (k === 'couleur') { ci = (ci + 1) % COUL.length; b.querySelector('.sw').style.background = COUL[ci]; }
        else if (k === 'retour') { formes.pop(); dessiner(); }
        else if (k === 'annuler') fermer(null);
        else if (k === 'ok') { if (!formes.length) return fermer(null); cv.toBlob(bl => fermer(bl), 'image/jpeg', 0.85); }
      };
    });
  }

  /* ---------- signature du client ---------- */
  function setupPad(draft, auChangement) {
    const c = $('sigpad'); if (!c) { api.pad = null; return; }
    const r = c.getBoundingClientRect(), dpr = window.devicePixelRatio || 1;
    c.width = Math.round(r.width * dpr); c.height = Math.round(r.height * dpr);
    const g = c.getContext('2d'); g.scale(dpr, dpr); g.lineWidth = 2.2; g.lineCap = 'round'; g.lineJoin = 'round'; g.strokeStyle = '#111';
    let enCours = false, dernier = null;
    const pad = api.pad = { c, used: false, effacer() { g.clearRect(0, 0, c.width, c.height); pad.used = false; } };
    const pt = e => { const b = c.getBoundingClientRect(); return [e.clientX - b.left, e.clientY - b.top]; };
    c.onpointerdown = e => { enCours = true; dernier = pt(e); c.setPointerCapture(e.pointerId); };
    c.onpointermove = e => { if (!enCours) return; const p = pt(e); g.beginPath(); g.moveTo(...dernier); g.lineTo(...p); g.stroke(); dernier = p; pad.used = true; };
    c.onpointerup = c.onpointercancel = () => { if (enCours && pad.used && draft) { draft.sigData = c.toDataURL('image/png'); auChangement && auChangement(); } enCours = false; };
    if (draft && draft.sigData) { const im = new Image(); im.onload = () => { g.drawImage(im, 0, 0, r.width, r.height); pad.used = true; }; im.src = draft.sigData; }
  }

  /* ---------- PDF du bon ---------- */
  async function pdfBon(b) {
    const J = pdfLib(); if (!J || !b) return; const doc = new J({ unit: 'mm', format: 'a4', compress: true });
    await entete(doc, (b.type === 'pv' ? 'Procès-verbal de réception' : "Bon d'intervention") + '  ' + b.numero, 'PSD · Sanitaire – Chauffage – Électricité · La Mure');
    doc.autoTable({ startY: 30, theme: 'grid', styles: { fontSize: 9.5 }, columnStyles: { 0: { fontStyle: 'bold', cellWidth: 45, fillColor: [238, 243, 250] } }, body: [
      ['Date', fdateL(b.date)], ['Client', b.client || '—'], ['Adresse', b.adresse || '—'], ['Chantier', b.chantierId ? chName(b.chantierId) : '—'],
      ['Technicien(s)', (b.techIds || []).map(techName).join(', ')], ['Temps sur place', fhm(b.heures)], ['Déplacement', fq(b.km) + ' km']] });
    let y = doc.lastAutoTable.finalY + 7;
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(b.type === 'pv' ? 'Travaux réceptionnés' : 'Travaux réalisés', 14, y);
    doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5); const tl = doc.splitTextToSize(b.travaux || '—', 182); doc.text(tl, 14, y + 5); y += 5 + tl.length * 4.4 + 4;
    if ((b.pieces || []).length) {
      doc.autoTable({ startY: y, theme: 'striped', headStyles: { fillColor: BLEU }, styles: { fontSize: 9 }, head: [['Pièce posée', 'Réf.', 'Qté']], body: b.pieces.map(p => [p.designation || 'À préciser (voir photo)', p.ref || '', fq(p.qte) + ' ' + (p.unite || '')]) });
      y = doc.lastAutoTable.finalY + 5;
      const ph = b.pieces.filter(p => p.photo);
      if (ph.length) {
        doc.setFontSize(9); doc.setTextColor(...GRIS); doc.text('Photos des étiquettes', 14, y + 3); doc.setTextColor(20, 30, 40); let x = 14; y += 5;
        for (const p of ph) { const du = await urlPhoto(p.photo); if (!du) continue; if (x > 160) { x = 14; y += 42; } if (y > 240) { doc.addPage(); y = 20; }
          try { doc.addImage(du, 'JPEG', x, y, 36, 36); doc.setFontSize(7); doc.text(doc.splitTextToSize(p.designation || 'À préciser', 36), x, y + 39); x += 42; } catch (e) { /* image illisible */ } }
        y += 46;
      }
    }
    if (y > 235) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold'); doc.setFontSize(11); doc.text(b.type === 'pv' ? 'Réserves' : 'Observations', 14, y); doc.setFont('helvetica', 'normal'); doc.setFontSize(9.5);
    const rl = doc.splitTextToSize(b.reserves || (b.type === 'pv' ? 'Réception prononcée sans réserve.' : 'Aucune'), 182); doc.text(rl, 14, y + 5); y += 5 + rl.length * 4.4 + 6;
    if (y > 230) { doc.addPage(); y = 20; }
    doc.setFont('helvetica', 'bold'); doc.text('Signature du client', 14, y); doc.setFont('helvetica', 'normal'); doc.text((b.signataire || '') + (b.signeLe ? ' · ' + fdt(b.signeLe) : ''), 14, y + 5);
    const sg = b.signature ? await urlPhoto(b.signature) : null;
    if (sg) { try { doc.addImage(sg, 'PNG', 14, y + 8, 60, 22); } catch (e) { /* signature illisible */ } } else doc.text('Non signé', 14, y + 12);
    enregistrer(`${b.numero}-${slug(b.client || chName(b.chantierId))}.pdf`, doc.output('blob'));
  }

  /* ---------- feuilles d'heures du mois (même présentation que le récap papier) ---------- */
  async function pdfMonth(seul) {
    const J = pdfLib(); if (!J) return;
    const m = S.month, weeks = monthWeeks(m), label = monthLabel(m), r = R();
    const T0 = L('personnes').filter(t => (!seul || t.id === seul) && L('heures').some(x => x.techId === t.id && !x.vide && weeks.some(w => x.date >= w && x.date <= addDays(w, 6)))).sort((a, b) => a.nom.localeCompare(b.nom));
    if (!T0.length) { toast('Aucune heure saisie sur ' + label + '.', true); return; }
    const doc = new J({ unit: 'mm', format: 'a4', orientation: 'landscape', compress: true });
    for (const [ti, t] of T0.entries()) {
      if (ti) doc.addPage();
      const T = { total: 0, normales: 0, maj25: 0, compteur: 0, paniers: 0 };
      const rows = weeks.map(w => { const docs = weekDocs(t.id, w), tots = [...Array(6)].map((_, i) => { const x = docs.find(y => y.date === addDays(w, i)); return x ? num(x.total) : 0; }), c = calcWeek(tots);
        Object.keys(T).forEach(k => { T[k] += c[k]; }); const nonval = docs.length && !docs.every(x => x.valide);
        return [`${fdate(w)} - ${fdate(addDays(w, 4))}${nonval ? ' *' : ''}`, ...tots.slice(0, 5).map(v => v ? fhm(v) : 'Non trav.'), tots[5] ? fhm(tots[5]) : '', fhm(c.total), fhm(c.normales), fhm(c.maj25), fhm(c.compteur), String(c.paniers)]; });
      await entete(doc, 'Récapitulatif mensuel des heures', `${label.charAt(0).toUpperCase() + label.slice(1)} · ${t.nom}${t.niveau ? ' - ' + t.niveau : ''}`, 297);
      doc.autoTable({ startY: 30, theme: 'grid', styles: { fontSize: 10, halign: 'center' }, headStyles: { fillColor: BLEU }, head: [['Total travaillé', 'Heures normales', 'Majorées 25 %', 'Compteur', 'Paniers']], body: [[fhm(T.total), fhm(T.normales), fhm(T.maj25), fhm(T.compteur), String(T.paniers)]] });
      doc.autoTable({ startY: doc.lastAutoTable.finalY + 5, theme: 'grid', styles: { fontSize: 9.5, halign: 'center' }, columnStyles: { 0: { halign: 'left' } }, headStyles: { fillColor: BLEU2 },
        head: [['Semaine', 'Lun', 'Mar', 'Mer', 'Jeu', 'Ven', 'Sam', 'Total', 'Normales', 'Maj. 25 %', 'Compteur', 'Paniers']], body: rows,
        foot: [['TOTAL ' + label.split(' ')[0].toUpperCase(), '', '', '', '', '', '', fhm(T.total), fhm(T.normales), fhm(T.maj25), fhm(T.compteur), String(T.paniers)]], footStyles: { fillColor: [232, 238, 246], textColor: [20, 30, 40] } });
      let y = doc.lastAutoTable.finalY + 6; doc.setFontSize(9); doc.setFont('helvetica', 'bold'); doc.text('Règles appliquées', 14, y); doc.setFont('helvetica', 'normal');
      [`${r.base} h par semaine au taux normal ; de ${r.base} h à ${r.seuil25} h majorées à 25 % ; au-delà de ${r.seuil25} h, report au compteur d'heures.`,
        `Un panier par journée de plus de ${r.panierH} h de travail.`, `Semaines dont le lundi tombe en ${label.split(' ')[0]} ; les jours des autres semaines figurent sur la feuille du mois voisin.`,
        "* semaine pas encore validée par le bureau au moment de l'édition."].forEach((s, i) => doc.text('• ' + s, 16, y + 5 + i * 4.5));
      y += 27;
      const det = []; weeks.forEach(w => weekDocs(t.id, w).sort((a, b) => a.date.localeCompare(b.date)).forEach(x => (x.lignes || []).forEach((l, i) => det.push([i ? '' : fdateL(x.date), chName(l.chantierId), fhm(l.heures), l.note || '']))));
      if (det.length) doc.autoTable({ startY: y, theme: 'striped', styles: { fontSize: 8.5 }, headStyles: { fillColor: GRIS }, head: [['Jour', 'Chantier', 'Heures', 'Travail fait']], body: det });
      y = (det.length ? doc.lastAutoTable.finalY : y) + 12; if (y > 185) { doc.addPage(); y = 20; }
      doc.setFontSize(10); doc.text('Signature du salarié :', 14, y); doc.text('Visa direction :', 150, y);
    }
    enregistrer(`feuilles-heures-${m}${seul ? '-' + slug(techName(seul)) : ''}.pdf`, doc.output('blob'));
  }
  function csvMonth() {
    const weeks = monthWeeks(S.month), rows = [['Technicien', 'Date', 'Chantier', 'Heures', 'Travail fait', 'Panier jour', 'Validé']];
    L('heures').filter(x => !x.vide && weeks.some(w => x.date >= w && x.date <= addDays(w, 6))).sort((a, b) => techName(a.techId).localeCompare(techName(b.techId)) || a.date.localeCompare(b.date))
      .forEach(x => (x.lignes || []).forEach(l => rows.push([techName(x.techId), x.date, chName(l.chantierId), String(l.heures).replace('.', ','), l.note || '', x.panier ? 'oui' : 'non', x.valide ? 'oui' : 'non'])));
    const txt = '﻿' + rows.map(r => r.map(v => { const s = String(v ?? ''); return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }).join(';')).join('\r\n');
    enregistrer(`heures-${S.month}.csv`, new Blob([txt], { type: 'text/csv;charset=utf-8' }));
  }

  /* ---------- export Sage Batigest (feuille DPGF, 11 colonnes) ---------- */
  // taux : 'sav' (main d'œuvre SAV, 70 € HT) ou 'plomb' (plomberie, 60 € HT).
  // Main d'œuvre et km : prix de vente HT imposé ; le déboursé est recalculé à l'envers avec les frais généraux
  // et le bénéfice, pour que Sage retombe exactement sur ce prix. Pièces : prix d'achat × frais généraux × bénéfice.
  function sageBon(b, taux) {
    if (!window.XLSX) { toast("Le module Excel n'a pas pu se charger.", true); return; }
    const r = R(), fg = num(r.tauxFG), ben = num(r.benef), coef = (1 + fg / 100) * (1 + ben / 100);
    const f4 = n => (Math.round(n * 10000) / 10000).toFixed(4), FG = String(fg), BEN = String(ben);
    const ligne = (type, lab, unite, qte, pvu) => ['', 1, type, lab, unite, f4(qte), pvu ? f4(pvu / coef) : '', FG, BEN, pvu ? (type === 'O' ? pvu.toFixed(2) : f4(pvu)) : '', '0'];
    const moPv = num(taux === 'plomb' ? r.mo_plomb : r.mo_sav), moNom = taux === 'plomb' ? "Main d'oeuvre plomberie" : "Main d'oeuvre SAV";
    const lieu = [b.chantierId ? chName(b.chantierId) : b.client, b.adresse].filter(Boolean).join(' - '), vide = ['', '', '', '', '', '', '', '', '', '', ''];
    const rows = [[1, 0, 'T', `${b.type === 'pv' ? 'Réception' : 'Intervention'} ${b.numero} - ${lieu} - ${fdate(b.date)}/${b.date.slice(0, 4)}`, 'ens', '1.0000', '', '', '', '', '']];
    if (num(b.heures) > 0) rows.push(ligne('O', b.travaux || moNom, 'h', num(b.heures), moPv), ligne('F', moNom, 'h', 1, moPv));
    const pieces = (b.pieces || []).filter(p => p.designation || p.photo || p.ref);
    if (pieces.length) {
      rows.push(vide, [1, 0, 'T', 'Fournitures', 'ens', '1.0000', '', '', '', '', '']);
      pieces.forEach(p => { const pa = num(p.pa), lab = (p.designation || 'Pièce à préciser (voir photo)') + (p.ref ? ' - réf. ' + p.ref : '');
        rows.push(ligne('O', lab, p.unite || 'u', num(p.qte) || 1, pa ? pa * coef : 0), ligne('F', lab, p.unite || 'u', 1, pa ? pa * coef : 0)); });
    }
    if (num(b.km) > 0) {
      rows.push(vide, [1, 0, 'T', 'Déplacement', 'ens', '1.0000', '', '', '', '', '']);
      rows.push(ligne('O', `Déplacement La Mure - ${b.adresse || lieu}`, 'km', num(b.km), num(r.km_pv)), ligne('F', 'Déplacement au km', 'km', 1, num(r.km_pv)));
    }
    const wb = XLSX.utils.book_new(); XLSX.utils.book_append_sheet(wb, XLSX.utils.aoa_to_sheet(rows), 'DPGF');
    enregistrer(`IMPORT-SAGE_${b.numero}_${slug(b.client || chName(b.chantierId))}.xls`, new Blob([XLSX.write(wb, { bookType: 'biff8', type: 'array' })], { type: 'application/vnd.ms-excel' }));
    if (pieces.some(aPreciser)) toast('Exporté. Des pièces sont « à préciser » : à corriger dans Sage.');
    else if (pieces.some(p => !num(p.pa))) toast("Exporté. Des pièces n'ont pas de prix : à compléter dans Sage.");
    else toast('Fichier Sage téléchargé');
  }

  const api = { pad: null, compress, annoter, setupPad, pdfBon, pdfMonth, csvMonth, sageBon };
  return api;
})();
