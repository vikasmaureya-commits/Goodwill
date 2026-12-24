/* ============ ANSICHT: EMPFÄNGER · HELFER · BETREUER ============
   Die gewählte Rolle bestimmt die Startseite. Wird gespeichert.
   Helfer verdienen Goodwill-Credits (10 Credits = 1 €). */
(function(){
  const $ = id => document.getElementById(id);
  const esc = GWSec.esc;
  const en = () => LANG === 'en';
  const A = window.GWApp;
  const KEY = 'gw-role-v2';
  const EUR_PER_CREDIT = 0.10;

  const fresh = () => ({
    role:'recv', approvals:{}, limit:20,
    tasks:{},                                   // id -> 'accepted' | 'done'
    trip:null,                                  // {shop:[de,en], ts, until}: der Helfer ist gerade dort einkaufen
    h:{balance:1240, lifetime:3864, month:480, helps:26, week:3, log:[
      {ts:Date.now()-2*864e5,  de:'Lieferung für Frau Klein',   en:'Delivery for Mrs Klein',   c:40},
      {ts:Date.now()-4*864e5,  de:'Apothekengang für Herrn Roth',en:'Pharmacy run for Mr Roth', c:30},
      {ts:Date.now()-6*864e5,  de:'Wochenbonus (5 Hilfen)',     en:'Weekly bonus (5 helps)',   c:50},
      {ts:Date.now()-9*864e5,  de:'Auszahlung aufs Konto',      en:'Payout to bank account',   c:-1000}
    ]}
  });
  let R = fresh();
  try{
    const x = JSON.parse(localStorage.getItem(KEY));
    if(x && typeof x === 'object' && x.h && typeof x.h.balance === 'number') R = Object.assign(fresh(), x);
    else { const old = JSON.parse(localStorage.getItem('gw-role-v1')); if(old && old.role) R.role = old.role; }
  }catch(e){}
  const save = () => { try{ localStorage.setItem(KEY, JSON.stringify(R)); }catch(e){} };

  const num = n => n.toLocaleString(en()?'en-GB':'de-DE');
  const eur = n => n.toLocaleString(en()?'en-GB':'de-DE',{style:'currency',currency:'EUR'});
  const cEur = c => eur(c * EUR_PER_CREDIT);
  const dShort = ts => new Date(ts).toLocaleDateString(en()?'en-GB':'de-DE',{weekday:'short',day:'numeric',month:'short'});

  const I = {
    recv:'<svg viewBox="0 0 24 24"><path d="M4 11.5L12 5l8 6.5"/><path d="M6 10.5V19h12v-8.5"/><path d="M10 19v-5h4v5"/></svg>',
    help:'<svg viewBox="0 0 24 24"><path d="M5.2 8.5h13.6l-1.1 10.6a1.6 1.6 0 0 1-1.6 1.4H7.9a1.6 1.6 0 0 1-1.6-1.4L5.2 8.5z"/><path d="M8.8 8.5V7a3.2 3.2 0 0 1 6.4 0v1.5"/></svg>',
    guard:'<svg viewBox="0 0 24 24"><path d="M12 3l7 3v5c0 4.5-3 8-7 10-4-2-7-5.5-7-10V6l7-3z"/><path d="M9.5 12.5a2.5 2.5 0 0 1 5 0"/><circle cx="12" cy="9.5" r="1.6"/></svg>',
    check:'<svg viewBox="0 0 24 24"><path d="M4.5 12.8l5 5L19.5 7"/></svg>',
    eye:'<svg viewBox="0 0 24 24"><path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12z"/><circle cx="12" cy="12" r="3"/></svg>',
    coin:'<svg viewBox="0 0 24 24"><ellipse cx="12" cy="6.5" rx="7" ry="2.8"/><path d="M5 6.5v5.2c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8V6.5"/><path d="M5 11.7v5.5c0 1.6 3.1 2.8 7 2.8s7-1.2 7-2.8v-5.5"/></svg>'
  };
  const ROLES = [
    {id:'recv',  icon:'recv',  de:'Empfänger', en:'Receiver',
     dde:'Ich bekomme Hilfe beim Einkaufen und im Alltag.', den:'I get help with shopping and everyday tasks.'},
    {id:'help',  icon:'help',  de:'Helfer',    en:'Helper',
     dde:'Ich helfe Menschen in meiner Nachbarschaft und sammle Goodwill-Credits.', den:'I help people in my neighbourhood and earn Goodwill credits.'},
    {id:'guard', icon:'guard', de:'Betreuer',  en:'Guardian',
     dde:'Ich kümmere mich um einen Angehörigen und gebe Bestellungen frei.', den:'I look after a relative and approve their orders.'}
  ];
  const role = () => ROLES.find(r => r.id === R.role) || ROLES[0];
  const rName = r => en() ? r.en : r.de;

  /* ---------- Demo-Daten ---------- */
  const OPEN = [
    {id:'weber',  who:'Margarete Weber', ini:'MW', area:'Altstadt',      km:0.4, c:40, mins:25,
     de:'Milch, Brot, Äpfel',             en:'Milk, bread, apples',                    wde:'Heute · sobald möglich', wen:'Today · as soon as possible'},
    {id:'schulz', rx:true, who:'Herr Schulz',     ini:'S',  area:'Stadtfeld Ost', km:1.2, c:30, mins:20,
     de:'Rezept in der Apotheke abholen', en:'Pick up a prescription at the pharmacy', wde:'Morgen · Vormittag',     wen:'Tomorrow · morning'},
    {id:'yilmaz', who:'Frau Yilmaz',     ini:'Y',  area:'Sudenburg',     km:2.0, c:70, mins:50,
     de:'Wocheneinkauf (7 Artikel)',      en:'Weekly shop (7 items)',                  wde:'Fr. · Nachmittag',       wen:'Fri · afternoon'}
  ];
  /* Demo: Anfragen aus der Senioren-Ansicht kommen hier als offene Anfrage an (30 Credits, +5 je weiterem Artikel, höchstens 70) */
  const orders = () => (A.state.reqs || []).slice(GWFlow.info().approval === 'pending' ? 1 : 0).map(r => {   // wartet noch auf Freigabe: Helfer sehen sie nicht
    const names = r.items.map(x => iName(x.it)).join(', '), day = r.slot ? GWFlow.slotText(r.slot) : L('Heute','Today');
    return {id:'req-'+r.ts, who:'Margarete Weber', ini:'MW', area:'Altstadt', km:0.4, c:Math.min(70, 25 + 5*r.items.length), mins:25, de:names, en:names, wde:day, wen:day, isNew:true};
  }).concat(OPEN);
  const WEEK_GOAL = 5, WEEK_BONUS = 50;
  const PENDING = [
    {id:'ap1', de:'Kaffee, Butter, Joghurt', en:'Coffee, butter, yoghurt', price:14.80, who:'Akash', wde:'Heute, 09:12', wen:'Today, 9:12 am'},
    {id:'ap2', de:'Wocheneinkauf (9 Artikel)', en:'Weekly shop (9 items)', price:46.30, who:'Daniel', wde:'Heute, 10:05', wen:'Today, 10:05 am'}
  ];
  const ORDER_EUR = [18.40, 9.90, 12.75, 21.60, 38.20];
  const nextTuesday = () => { const d = new Date(); d.setDate(d.getDate() + ((9 - d.getDay()) % 7 || 7)); return d; };

  /* ---------- Startseite je Rolle ---------- */
  const homeTitle = $('s-home').querySelector('h1.display'), homeLead = $('s-home').querySelector('p.lead');
  let host = $('roleHome');
  if(!host){ host = document.createElement('div'); host.id = 'roleHome'; $('s-home').querySelector('.tiles').after(host); }

  /* Umgekehrte Anfrage: der Helfer meldet seinen Einkauf, Senioren in der Nähe werden benachrichtigt (notifications.js) */
  // shortcut: demo mode only, both roles share this browser; needs a trips table, endpoint and push once the backend is live
  const SHOP_GROUPS = [
    {de:'Supermärkte', en:'Supermarkets', shops:['Combi','Edeka','Famila','Globus','Hit','Kaufland','Konsum','Marktkauf','Nahkauf','Rewe','Tegut']},
    {de:'Discounter', en:'Discount stores', shops:['Aldi','Lidl','Netto','Norma','NP','Penny']},
    {de:'Biomärkte', en:'Organic shops', shops:['Alnatura','Bio Company','Denns BioMarkt']},
    {de:'Drogerie & Apotheke', en:'Drugstore & pharmacy', shops:['dm','Müller','Rossmann',['Apotheke','Pharmacy']]},
    {de:'Sonstige', en:'Other', shops:[['Anderes Geschäft','Another shop']]}
  ];
  const SHOPS = SHOP_GROUPS.flatMap(g => g.shops).map(s => [].concat(s, s).slice(0,2));   // Name -> [de, en]
  const TRIP_MS = 60 * 60000;
  let shop = '';
  const trip = () => !live() && R.trip && Date.now() < R.trip.until ? R.trip : null;
  const clock = ts => new Date(ts).toLocaleTimeString(en()?'en-GB':'de-DE',{hour:'2-digit',minute:'2-digit'});
  /* übernommene Anfragen, nächste Adresse zuerst; während eines Einkaufs sind sie die Stopps der Tour */
  // shortcut: sorted by distance from the helper, use real routing once addresses have coordinates
  const tour = () => orders().filter(o => R.tasks[o.id] === 'accepted').sort((a,b) => a.km - b.km);
  function tripCard(){
    const t = trip(); let i = 0;
    if(!t) return `<p class="rh-sec">${L('Ich gehe einkaufen','I’m going shopping')}</p><div class="rh-card">
      <div class="rh-items">${L('Wo sind Sie gerade? Senioren in Ihrer Nähe erfahren es und können etwas mitbestellen.','Where are you right now? Seniors near you are told and can ask you to bring something.')}</div>
      <select class="finput" id="tripShop" aria-label="${L('Geschäft','Shop')}"><option value="">${L('Geschäft wählen …','Choose a shop …')}</option>${SHOP_GROUPS.map(g => `<optgroup label="${esc(L(g.de, g.en))}">${g.shops.map(() => { const v = String(i++); return `<option value="${v}"${v===shop?' selected':''}>${esc(L(...SHOPS[v]))}</option>`; }).join('')}</optgroup>`).join('')}</select>
      <div class="rh-acts"><button class="rh-btn pri" type="button" data-r="trip">${L('Nachbarn Bescheid geben','Tell my neighbours')}</button></div></div>`;
    const stops = tour(), who = [...new Set(stops.map(o => o.who))], c = stops.reduce((s,o) => s + o.c, 0);
    return `<p class="rh-sec">${L('Mein Einkauf','My shopping trip')}<em>${L('bis '+clock(t.until)+' Uhr','until '+clock(t.until))}</em></p><div class="rh-card">
      <span class="rh-status"><i></i>${L('Einkauf gemeldet: ','Trip posted: ')+esc(L(...t.shop))}</span>
      ${stops.length ? `<div class="rh-meta"><span class="rh-tag green">${who.length} ${who.length===1 ? L('Stopp','stop') : L('Stopps','stops')}</span><span class="rh-tag green">+${c} Credits · ${cEur(c)}</span></div>` : ''}
      <div class="rh-items">${stops.length ? L('Ihre Tour, die nächste Adresse zuerst. Sie können unten weitere Anfragen mitnehmen.','Your tour, nearest address first. You can add more requests below.')
        : L('Senioren in Ihrer Nähe wurden informiert. Nehmen Sie unten mehrere Anfragen auf eine Tour mit.','Seniors near you have been told. Take several requests below on one tour.')}</div>
      <div class="rh-acts"><button class="rh-btn sec" type="button" data-r="tripend">${L('Einkauf beenden','End trip')}</button></div></div>` + stops.map(o => reqCard(o, true, who.indexOf(o.who) + 1)).join('');
  }

  function helperHome(){
    const H = R.h, sc = window.GWHon && GWHon.score ? GWHon.score('akash') : 82;
    const mine = trip() ? [] : tour();   // während eines Einkaufs zeigt tripCard() sie als Stopps
    const open = orders().filter(o => !R.tasks[o.id]);
    const wk = Math.min(H.week, WEEK_GOAL);
    let h = `<div class="cr">
      <span class="lab">${I.coin}${L('Goodwill-Credits','Goodwill credits')}</span>
      <div class="big">${num(H.balance)}<small>Credits</small></div>
      <div class="eur">≈ ${cEur(H.balance)} ${L('verfügbar','available')}</div>
      <div class="split">
        <div><b>${cEur(H.lifetime)}</b><small>${L('Insgesamt verdient','Total earned')}</small></div>
        <div><b>${cEur(H.month)}</b><small>${L('Diesen Monat','This month')}</small></div>
      </div>
      <div class="acts"><button class="w" type="button" data-r="payout">${L('Auszahlen','Pay out')}</button></div>
    </div>`;
    h += tripCard();
    h += `<div class="rh-stats">
      <div class="rh-stat"><b>${H.helps}</b><small>${L('Hilfen gesamt','Total helps')}</small></div>
      <div class="rh-stat"><b>${sc}</b><small>${L('Ehrlichkeit','Honesty')}</small></div>
      <div class="rh-stat"><b>4,9 ★</b><small>${L('Bewertung','Rating')}</small></div></div>`;
    h += `<div class="rh-card"><div class="rh-pl"><b>${L('Wochenziel','Weekly goal')}</b><span>${wk} / ${WEEK_GOAL} ${L('Hilfen','helps')}</span></div>
      <div class="rh-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${WEEK_GOAL}" aria-valuenow="${wk}"><i style="width:${wk/WEEK_GOAL*100}%"></i></div>
      <div class="rh-when">${wk >= WEEK_GOAL ? L('Geschafft! Wochenbonus erhalten.','Done! Weekly bonus received.') : L('Noch '+(WEEK_GOAL-wk)+' bis zum Wochenbonus (+'+WEEK_BONUS+' Credits)', (WEEK_GOAL-wk)+' more for the weekly bonus (+'+WEEK_BONUS+' credits)')}</div></div>`;
    if(mine.length){
      h += `<p class="rh-sec">${L('Meine Aufgaben','My tasks')}<em>${mine.length}</em></p>`;
      h += mine.map(o => reqCard(o, true)).join('');
    }
    h += `<p class="rh-sec">${L('Anfragen in Ihrer Nähe','Requests near you')}<em>${open.length}</em></p>`;
    h += open.length ? open.map(o => reqCard(o, false)).join('')
      : `<div class="rh-card"><div class="rh-items">${L('Gerade keine offenen Anfragen. Danke für Ihre Hilfe!','No open requests right now. Thanks for helping!')}</div><div class="rh-acts"><button class="rh-btn sec" type="button" data-r="resetreq">${L('Beispiele erneut zeigen','Show examples again')}</button></div></div>`;
    h += `<p class="rh-sec">${L('Credit-Verlauf','Credit history')}</p><div class="rh-card">` +
      H.log.slice(0,6).map(x => `<div class="rh-row"><span class="rh-ok">${x.c > 0 ? '+' : '€'}</span><span class="m">${esc(en()?x.en:x.de)}<small>${dShort(x.ts)}</small></span><span class="amt ${x.c>0?'plus':'minus'}">${x.c>0?'+':'−'}${num(Math.abs(x.c))}</span></div>`).join('') + '</div>';
    return h;
  }
  function reqCard(o, mine, stop){
    const t = !mine && trip(), other = t && !!o.rx !== (t.shop[0] === 'Apotheke');
    const km = en() ? o.km.toFixed(1) : o.km.toFixed(1).replace('.', ',');
    return `<div class="rh-card"><div class="rh-top"><span class="rh-av">${esc(o.ini)}</span><span class="t"><b>${stop ? L('Stopp ','Stop ')+stop+' · ' : ''}${esc(o.who)}</b><small>${esc(o.area)} · ${km} km</small></span></div>
      <div class="rh-items">${esc(en()?o.en:o.de)}</div>
      <div class="rh-meta"><span class="rh-tag green">+${o.c} Credits · ${cEur(o.c)}</span><span class="rh-tag">≈ ${o.mins} Min.</span><span class="rh-tag${mine?' warm':''}">${esc(en()?o.wen:o.wde)}</span>${o.isNew && !mine ? `<span class="rh-tag green">${L('Neu','New')}</span>` : ''}${other ? `<span class="rh-tag">${L('Anderes Geschäft nötig','Needs another shop')}</span>` : ''}</div>
      <div class="rh-acts">${mine
        ? `<button class="rh-btn pri" type="button" data-r="deliver" data-id="${o.id}">${L('Als geliefert markieren','Mark as delivered')}</button><button class="rh-btn sec" type="button" data-r="undo" data-id="${o.id}">${L('Zurückgeben','Give back')}</button>`
        : `<button class="rh-btn pri" type="button" data-r="accept" data-id="${o.id}">${t ? L('Auf die Tour mitnehmen','Add to my tour') : L('Übernehmen','Accept')}</button>`}</div></div>`;
  }

  function guardianHome(){
    const orders = (A.ORDERS || []).slice(0,5);
    const spent = orders.reduce((s,o,i) => s + (ORDER_EUR[i] || 0), 0);
    const open = PENDING.filter(p => !R.approvals[p.id]);
    const auto = p => R.limit > 0 && p.price < R.limit;
    const nt = nextTuesday().toLocaleDateString(en()?'en-GB':'de-DE',{weekday:'short',day:'numeric',month:'short'});
    let h = `<div class="rh-card"><div class="rh-top"><span class="rh-av lg">MW</span><span class="t"><b>Margarete Weber</b><small>${L('Altstadt, Magdeburg · 82 Jahre','Altstadt, Magdeburg · 82 years')}</small><span class="rh-status"><i></i>${L('Alles in Ordnung · zuletzt aktiv heute, 09:40','All good · last active today, 9:40 am')}</span></span></div>
      <div class="rh-acts"><button class="rh-btn sec" type="button" data-r="call">${L('Anrufen','Call')}</button><button class="rh-btn sec" type="button" data-r="msg">${L('Nachricht','Message')}</button></div>
      <div class="rh-acts"><button class="rh-btn pri" type="button" data-r="orderfor">${L('Für sie bestellen','Order for her')}</button></div></div>`;
    h += `<div class="rh-stats">
      <div class="rh-stat"><b>${orders.length}</b><small>${L('Bestellungen im Monat','Orders this month')}</small></div>
      <div class="rh-stat"><b>${en() ? '€'+Math.round(spent) : Math.round(spent)+' €'}</b><small>${L('Ausgaben','Spent')}</small></div>
      <div class="rh-stat"><b>4</b><small>${L('Vertraute Helfer','Trusted helpers')}</small></div></div>`;
    h += `<p class="rh-sec">${L('Freigaben','Approvals')}<em>${open.length ? open.length + L(' offen',' open') : ''}</em></p>`;
    h += open.length ? open.map(p => `<div class="rh-card"><div class="rh-pl"><b>${L('Neue Bestellung','New order')}</b><span class="amt">≈ ${eur(p.price)}</span></div>
        <div class="rh-items">${esc(en()?p.en:p.de)}</div>
        <div class="rh-meta"><span class="rh-tag">${L('Helfer: ','Helper: ')}${esc(p.who)}</span><span class="rh-tag">${esc(en()?p.wen:p.wde)}</span>${auto(p)?`<span class="rh-tag green">${L('Unter Ihrem Limit','Under your limit')}</span>`:`<span class="rh-tag warm">${L('Über Ihrem Limit','Over your limit')}</span>`}</div>
        <div class="rh-acts"><button class="rh-btn pri" type="button" data-r="approve" data-id="${p.id}">${L('Freigeben','Approve')}</button><button class="rh-btn sec" type="button" data-r="decline" data-id="${p.id}">${L('Ablehnen','Decline')}</button></div></div>`).join('')
      : `<div class="rh-card"><div class="rh-items">${L('Keine offenen Freigaben. Alles erledigt.','No open approvals. All done.')}</div><div class="rh-acts"><button class="rh-btn sec" type="button" data-r="resetap">${L('Beispiele erneut zeigen','Show examples again')}</button></div></div>`;
    h += `<p class="rh-sec">${L('Freigabe-Regel','Approval rule')}</p><div class="rh-card">
      <div class="rh-items">${L('Bestellungen brauchen Ihre Freigabe ab:','Orders need your approval from:')}</div>
      <div class="rh-chips" role="radiogroup">${[0,20,50].map(v => `<button type="button" role="radio" aria-checked="${R.limit===v}" class="${R.limit===v?'on':''}" data-r="limit" data-v="${v}">${v===0?L('Immer','Always'):eur(v).replace(/[,.]00/,'')}</button>`).join('')}</div>
      <div class="rh-when">${R.limit===0?L('Jede Bestellung wird Ihnen vorgelegt.','Every order is sent to you first.'):L('Kleinere Einkäufe gehen direkt an die Helfer.','Smaller orders go straight to the helpers.')}</div></div>`;
    h += `<p class="rh-sec">${L('Regelmäßige Hilfe','Regular support')}</p><div class="rh-card"><div class="rh-row"><span class="rh-ok">${I.check}</span><span class="m">${L('Wocheneinkauf · jeden Dienstag, Vormittag','Weekly shop · every Tuesday, morning')}<small>${L('Nächster Termin: ','Next: ')+nt} · Akash</small></span></div></div>`;
    h += `<p class="rh-sec">${L('Vertraute Helfer','Trusted helpers')}</p><div class="rh-card">` +
      [['akash','Akash'],['daniel','Daniel'],['sophia','Sophia'],['thomas','Thomas']].map(([id,n]) => {
        const s = window.GWHon && GWHon.score ? GWHon.score(id) : 90;
        return `<div class="rh-row"><span class="rh-ok">${n[0]}</span><span class="m">${n}<small>${L('Ehrlichkeit ','Honesty ')+s}/100</small></span><span class="rh-tag ${s>=80?'green':'warm'}">${s>=92?L('Held','Hero'):s>=80?L('Sehr zuverlässig','Very reliable'):L('Zuverlässig','Reliable')}</span></div>`;
      }).join('') + '</div>';
    h += `<p class="rh-sec">${L('Letzte Bestellungen','Recent orders')}</p><div class="rh-card">` +
      orders.map((o,i) => `<div class="rh-row"><span class="rh-ok">${I.check}</span><span class="m">${L('Geliefert von ','Delivered by ')+esc(o.who)}<small>${esc(en()?o.en:o.de)} · ${o.items.length} ${L('Artikel','items')}</small></span><span class="amt">${eur(ORDER_EUR[i]||0)}</span></div>`).join('') + '</div>';
    return h;
  }

  /* ============ Mit Backend: echte Daten und Knöpfe für Helfer und Betreuer ============ */
  const live = () => !!(window.GWApi && GWApi.on && GWApi.loggedIn());
  let LV = null, loading = false, senior = null;
  function refresh(){
    if(loading || !live() || (R.role !== 'help' && R.role !== 'guard')) return;
    loading = true;
    const r = R.role, get = p => GWApi.call(p);
    const jobs = r === 'help' ? [get('/me'), get('/credits'), get('/orders/open'), get('/orders/mine')] : [get('/me'), get('/guardian'), get('/orders/mine')];
    Promise.all(jobs)
      .then(x => { LV = r === 'help' ? {role:r, me:x[0], log:x[1], open:x[2], mine:x[3]} : {role:r, me:x[0], links:x[1], orders:x[2]}; })
      .catch(() => { LV = {role:r, err:true}; })
      .finally(() => { loading = false; renderHome(); });
  }
  /* the server must know the new role before we load that role's data */
  function afterSync(p){
    loading = true; LV = null;
    p.catch(() => A.toast(L('Rolle konnte nicht gespeichert werden','Role could not be saved')))
     .finally(() => { loading = false; refresh(); });
  }
  // shortcut: refreshes every 30 s while the app is open; switch to Supabase Realtime when the pilot grows
  setInterval(() => { if(!document.hidden) refresh(); }, 30000);

  const sum = (a, f) => a.reduce((s, x) => s + f(x), 0);
  const since = d => x => new Date(x.at) >= d;
  const monday = () => { const d = new Date(); d.setHours(0,0,0,0); d.setDate(d.getDate() - (d.getDay() + 6) % 7); return d; };
  const firstOfMonth = () => { const d = new Date(); d.setHours(0,0,0,0); d.setDate(1); return d; };
  const itemsTxt = o => (o.items || []).map(i => i.name).join(', ');
  const whenTxt = o => window.GWFlow && GWFlow.slotText ? GWFlow.slotText(o.slot) : '';

  function liveHelper(){
    const me = LV.me, log = LV.log, earned = log.filter(x => x.kind === 'earned');
    const mine = LV.mine.filter(o => o.helper_id === me.id && (o.state === 'accepted' || o.state === 'shopping'));
    const wk = Math.min(earned.filter(since(monday())).length, WEEK_GOAL);
    let h = `<div class="cr">
      <span class="lab">${I.coin}${L('Goodwill-Credits','Goodwill credits')}</span>
      <div class="big">${num(me.credits)}<small>Credits</small></div>
      <div class="eur">≈ ${cEur(me.credits)} ${L('verfügbar','available')}</div>
      <div class="split">
        <div><b>${cEur(sum(log.filter(x => x.credits > 0), x => x.credits))}</b><small>${L('Insgesamt verdient','Total earned')}</small></div>
        <div><b>${cEur(sum(log.filter(x => x.credits > 0).filter(since(firstOfMonth())), x => x.credits))}</b><small>${L('Diesen Monat','This month')}</small></div>
      </div>
      <div class="acts">${me.verified ? `<button class="w" type="button" data-r="payout">${L('Auszahlen','Pay out')}</button>` : `<button class="w" type="button" data-r="onboard">${L('Konto einrichten','Set up account')}</button>`}</div>
    </div>`;
    if(!me.verified) h += `<div class="rh-card"><div class="rh-items">${L('Bevor Sie Anfragen übernehmen können: Konto bei Stripe einrichten (Ausweis und Bankkonto) und Führungszeugnis an Goodwill schicken.','Before you can accept requests: set up your Stripe account (ID and bank account) and send Goodwill your certificate of good conduct.')}</div></div>`;
    h += `<div class="rh-stats">
      <div class="rh-stat"><b>${earned.length}</b><small>${L('Hilfen gesamt','Total helps')}</small></div>
      <div class="rh-stat"><b>${me.honesty_score}</b><small>${L('Ehrlichkeit','Honesty')}</small></div>
      <div class="rh-stat"><b>${LV.open.length}</b><small>${L('Offene Anfragen','Open requests')}</small></div></div>`;
    h += `<div class="rh-card"><div class="rh-pl"><b>${L('Wochenziel','Weekly goal')}</b><span>${wk} / ${WEEK_GOAL} ${L('Hilfen','helps')}</span></div>
      <div class="rh-prog" role="progressbar" aria-valuemin="0" aria-valuemax="${WEEK_GOAL}" aria-valuenow="${wk}"><i style="width:${wk/WEEK_GOAL*100}%"></i></div>
      <div class="rh-when">${wk >= WEEK_GOAL ? L('Geschafft! Wochenbonus erhalten.','Done! Weekly bonus received.') : L('Noch '+(WEEK_GOAL-wk)+' bis zum Wochenbonus (+'+WEEK_BONUS+' Credits)', (WEEK_GOAL-wk)+' more for the weekly bonus (+'+WEEK_BONUS+' credits)')}</div></div>`;
    const card = (o, isMine) => `<div class="rh-card"><div class="rh-top"><span class="rh-av">${esc((isMine ? o.receiver_name : o.district || '?').slice(0,2).toUpperCase())}</span><span class="t"><b>${esc(isMine ? o.receiver_name || L('Ihre Aufgabe','Your task') : L('Anfrage','Request'))}</b><small>${esc(o.district)}</small></span></div>
      <div class="rh-items">${esc(itemsTxt(o))}</div>
      <div class="rh-meta"><span class="rh-tag green">+${o.credits} Credits · ${cEur(o.credits)}</span><span class="rh-tag${isMine?' warm':''}">${esc(whenTxt(o))}</span></div>
      <div class="rh-acts">${isMine
        ? `<button class="rh-btn pri" type="button" data-r="receipt" data-id="${o.id}">${L('Kassenbon hochladen','Upload receipt')}</button><button class="rh-btn sec" type="button" data-r="chat" data-id="${o.id}">${L('Nachricht','Message')}</button></div><div class="rh-acts"><button class="rh-btn sec" type="button" data-r="release" data-id="${o.id}">${L('Zurückgeben','Give back')}</button>`
        : `<button class="rh-btn pri" type="button" data-r="accept" data-id="${o.id}" ${me.verified ? '' : 'disabled'}>${L('Übernehmen','Accept')}</button>`}</div></div>`;
    if(mine.length) h += `<p class="rh-sec">${L('Meine Aufgaben','My tasks')}<em>${mine.length}</em></p>` + mine.map(o => card(o, true)).join('');
    h += `<p class="rh-sec">${L('Anfragen in Ihrer Nähe','Requests near you')}<em>${LV.open.length}</em></p>`;
    h += LV.open.length ? LV.open.map(o => card(o, false)).join('') : `<div class="rh-card"><div class="rh-items">${L('Gerade keine offenen Anfragen. Danke für Ihre Hilfe!','No open requests right now. Thanks for helping!')}</div></div>`;
    const label = x => x.kind === 'earned' ? L('Lieferung für ','Delivery for ') + (x.receiver_name || '') : x.kind === 'bonus' ? L('Wochenbonus','Weekly bonus') : L('Auszahlung aufs Konto','Payout to bank account');
    if(log.length) h += `<p class="rh-sec">${L('Credit-Verlauf','Credit history')}</p><div class="rh-card">` +
      log.slice(0,6).map(x => `<div class="rh-row"><span class="rh-ok">${x.credits > 0 ? '+' : '€'}</span><span class="m">${esc(label(x))}<small>${dShort(new Date(x.at))}</small></span><span class="amt ${x.credits>0?'plus':'minus'}">${x.credits>0?'+':'−'}${num(Math.abs(x.credits))}</span></div>`).join('') + '</div>';
    return h;
  }

  function liveGuardian(){
    const links = LV.links.filter(l => l.guardian_id === LV.me.id);
    if(!links.length) return `<div class="rh-card"><div class="rh-items">${L('Noch niemand hat Sie als Vertrauensperson eingetragen. Bitten Sie Ihre Angehörige oder Ihren Angehörigen, in der Goodwill-App unter Profil → Vertrauensperson Ihre Handynummer einzutragen.','Nobody has added you as their trusted person yet. Ask your relative to enter your mobile number in the Goodwill app under Profile → Trusted person.')}</div></div>`;
    const s = links.find(l => l.senior_id === senior) || links[0]; senior = s.senior_id;
    const orders = LV.orders.filter(o => o.receiver_id === s.senior_id), month = orders.filter(o => new Date(o.created_at) >= firstOfMonth());
    const waiting = orders.filter(o => o.state === 'waiting_guardian'), done = orders.filter(o => o.state === 'paid');
    const lim = s.spending_limit_cents / 100;
    let h = links.length > 1 ? `<div class="rh-chips" role="radiogroup">${links.map(l => `<button type="button" role="radio" aria-checked="${l===s}" class="${l===s?'on':''}" data-r="senior" data-id="${l.senior_id}">${esc(l.senior_name || '?')}</button>`).join('')}</div>` : '';
    h += `<div class="rh-card"><div class="rh-top"><span class="rh-av lg">${esc((s.senior_name || '?').slice(0,2).toUpperCase())}</span><span class="t"><b>${esc(s.senior_name || '')}</b><small>${esc(s.district)}</small></span></div>
      ${s.senior_phone ? `<div class="rh-acts"><button class="rh-btn sec" type="button" data-r="call">${L('Anrufen','Call')}</button><button class="rh-btn sec" type="button" data-r="msg">${L('Nachricht','Message')}</button></div>` : ''}
      ${s.can_order ? `<div class="rh-acts"><button class="rh-btn pri" type="button" data-r="orderfor">${L('Für sie bestellen','Order for her')}</button></div>` : ''}</div>`;
    h += `<div class="rh-stats">
      <div class="rh-stat"><b>${month.length}</b><small>${L('Bestellungen im Monat','Orders this month')}</small></div>
      <div class="rh-stat"><b>${eur(sum(month.filter(o => o.state === 'paid'), o => o.receipt_cents || 0) / 100)}</b><small>${L('Ausgaben','Spent')}</small></div>
      <div class="rh-stat"><b>${new Set(orders.map(o => o.helper_id).filter(Boolean)).size}</b><small>${L('Vertraute Helfer','Trusted helpers')}</small></div></div>`;
    h += `<p class="rh-sec">${L('Freigaben','Approvals')}<em>${waiting.length ? waiting.length + L(' offen',' open') : ''}</em></p>`;
    h += waiting.length ? waiting.map(o => `<div class="rh-card"><div class="rh-pl"><b>${L('Neue Bestellung','New order')}</b><span class="amt">${L('bis ','up to ')}${eur(o.budget_cents/100)}</span></div>
        <div class="rh-items">${esc(itemsTxt(o))}</div>
        <div class="rh-meta"><span class="rh-tag">${esc(whenTxt(o))}</span>${o.budget_cents < s.spending_limit_cents ? `<span class="rh-tag green">${L('Unter Ihrem Limit','Under your limit')}</span>` : `<span class="rh-tag warm">${L('Über Ihrem Limit','Over your limit')}</span>`}</div>
        <div class="rh-acts"><button class="rh-btn pri" type="button" data-r="approve" data-id="${o.id}">${L('Freigeben','Approve')}</button><button class="rh-btn sec" type="button" data-r="decline" data-id="${o.id}">${L('Ablehnen','Decline')}</button></div></div>`).join('')
      : `<div class="rh-card"><div class="rh-items">${L('Keine offenen Freigaben. Alles erledigt.','No open approvals. All done.')}</div></div>`;
    h += `<p class="rh-sec">${L('Freigabe-Regel','Approval rule')}</p><div class="rh-card">
      <div class="rh-items">${L('Bestellungen brauchen Ihre Freigabe ab:','Orders need your approval from:')}</div>
      <div class="rh-chips" role="radiogroup">${[0,20,50].map(v => `<button type="button" role="radio" aria-checked="${lim===v}" class="${lim===v?'on':''}" data-r="limit" data-v="${v}">${v===0?L('Immer','Always'):eur(v).replace(/[,.]00/,'')}</button>`).join('')}</div>
      <div class="rh-when">${!s.needs_approval ? L(esc(s.senior_name||'')+' hat die Freigabe ausgeschaltet.', esc(s.senior_name||'')+' has switched approval off.') : lim===0 ? L('Jede Bestellung wird Ihnen vorgelegt.','Every order is sent to you first.') : L('Kleinere Einkäufe gehen direkt an die Helfer.','Smaller orders go straight to the helpers.')}</div></div>`;
    if(done.length) h += `<p class="rh-sec">${L('Letzte Bestellungen','Recent orders')}</p><div class="rh-card">` +
      done.slice(0,5).map(o => `<div class="rh-row"><span class="rh-ok">${I.check}</span><span class="m">${L('Geliefert von ','Delivered by ')+esc(o.helper_name||'')}<small>${esc(itemsTxt(o))}</small></span><span class="amt">${eur((o.receipt_cents||0)/100)}</span></div>`).join('') + '</div>';
    return h;
  }

  /* Kassenbon: Betrag und Foto, im Ansicht-Dialog (rsheet) */
  function receiptSheet(id){
    $('rsheet').innerHTML = `<div class="grab"></div><h3 class="r-title" id="rTitle">${L('Kassenbon hochladen','Upload receipt')}</h3>
      <p class="r-sub">${L('Betrag laut Kassenbon und ein Foto davon. Danach bestätigt die Person die Lieferung.','The total on the receipt and a photo of it. Then the person confirms the delivery.')}</p>
      <label class="ob-field" style="display:flex;flex-direction:column;gap:6px;font-weight:600">${L('Betrag in Euro','Amount in euros')}<input class="finput" id="rcAmt" type="text" inputmode="decimal" placeholder="23,45"></label>
      <label class="ob-field" style="display:flex;flex-direction:column;gap:6px;font-weight:600">${L('Foto vom Kassenbon','Photo of the receipt')}<input id="rcPhoto" type="file" accept="image/jpeg,image/png,image/webp" capture="environment"></label>
      <div class="rh-acts"><button class="rh-btn pri" type="button" data-a="rc-send" data-id="${id}">${L('Hochladen','Upload')}</button><button class="rh-btn sec" type="button" data-a="close">${L('Abbrechen','Cancel')}</button></div>`;
    opener = document.activeElement;
    $('rscrim').classList.remove('hidden'); $('rsheet').classList.remove('hidden'); $('rsheet').focus({preventScroll:true});
  }
  function sendReceipt(id, btn){
    const cents = Math.round(parseFloat(($('rcAmt').value || '').replace(',', '.')) * 100), f = $('rcPhoto').files[0];
    if(!(cents > 0) || !f) return A.toast(L('Bitte Betrag und Foto angeben.','Please enter the amount and add a photo.'));
    const fd = new FormData(); fd.append('total_cents', cents); fd.append('photo', f);
    btn.disabled = true;
    GWApi.call('/orders/'+id+'/receipt', fd)
      .then(() => { close(); A.toast(L('Kassenbon gesendet – danke!','Receipt sent – thank you!')); refresh(); })
      .catch(e => { btn.disabled = false; A.toast(/above the budget/.test(e.message) ? L('Der Betrag ist höher als vereinbart. Bitte schreiben Sie der Person.','The amount is higher than agreed. Please message the person.') : L('Hochladen hat nicht geklappt.','Upload failed.')); });
  }

  function liveClick(a, b){
    const id = b.dataset.id, s = LV && LV.links ? LV.links.find(l => l.senior_id === senior) : null;
    const act = (p, body, ok) => GWApi.call(p, body).then(r => { if(ok) A.toast(typeof ok === 'function' ? ok(r) : ok); refresh(); })
      .catch(e => A.toast(L('Das hat nicht geklappt: ','That did not work: ') + e.message));
    if(a === 'accept') return act('/orders/'+id+'/accept', {}, r => L('Übernommen! Adresse: ','Accepted! Address: ') + (r.street || r.district));
    if(a === 'release') return act('/orders/'+id+'/release', {}, L('Anfrage zurückgegeben','Request given back'));
    if(a === 'receipt') return receiptSheet(id);
    if(a === 'chat') return window.GWFlow && GWFlow.openChat(id);
    if(a === 'payout') return act('/credits/payout', {}, r => L('Auszahlung von ','Payout of ') + eur(r.paid_cents/100) + L(' ist unterwegs',' is on its way'));
    if(a === 'onboard') return GWApi.call('/helpers/onboard', {}).then(r => { location.href = r.url; }).catch(() => A.toast(L('Stripe ist gerade nicht erreichbar.','Stripe is not reachable right now.')));
    if(a === 'senior'){ senior = id; return renderHome(); }
    if(a === 'approve' || a === 'decline') return act('/orders/'+id+'/approve', {approve: a === 'approve'}, a === 'approve' ? L('Bestellung freigegeben – Helfer werden informiert','Order approved – helpers are being informed') : L('Bestellung abgelehnt','Order declined'));
    if(a === 'limit') return act('/guardian/limit', {senior_id: senior, limit_cents: +b.dataset.v * 100});
    if(a === 'call' && s) location.href = 'tel:+' + s.senior_phone;
    if(a === 'msg' && s) location.href = 'sms:+' + s.senior_phone;
    if(a === 'orderfor'){ A.state.nav = ['home']; A.startRequest(null); A.toast(L('Sie bestellen für ','You are ordering for ') + ((s && s.senior_name) || '')); }
  }

  function renderHome(){
    const r = R.role;
    document.body.classList.toggle('role-helper', r === 'help');
    document.body.classList.toggle('role-guardian', r === 'guard');
    const liveHTML = () => !LV || LV.role !== r ? (refresh(), `<div class="rh-card"><div class="rh-items">${L('Wird geladen …','Loading …')}</div></div>`)
      : LV.err ? `<div class="rh-card"><div class="rh-items">${L('Die Daten konnten nicht geladen werden.','The data could not be loaded.')}</div><div class="rh-acts"><button class="rh-btn sec" type="button" data-r="reload">${L('Erneut versuchen','Try again')}</button></div></div>`
      : r === 'help' ? liveHelper() : liveGuardian();
    if(r === 'help'){
      homeTitle.innerHTML = L('Danke, dass Sie helfen.','Thank you for helping.');
      homeLead.textContent = L('Ihre Credits, Aufgaben und Nachbarn, die gerade Hilfe brauchen.','Your credits, tasks and neighbours who need help right now.');
      host.innerHTML = live() ? liveHTML() : helperHome();
    } else if(r === 'guard'){
      homeTitle.innerHTML = L('Gut umsorgt – auch aus der Ferne.','Well cared for – even from afar.');
      homeLead.textContent = L('Behalten Sie die Einkäufe Ihrer Angehörigen im Blick.','Keep an eye on your relative’s shopping.');
      host.innerHTML = live() ? liveHTML() : guardianHome();
    } else {
      heroCap();
      host.innerHTML = '';
    }
  }
  /* Text je Bild im Start-Banner, gleiche Reihenfolge wie die .slide-Elemente in index.html: [Titel de, en, Zeile de, en] */
  const HERO_CAPS = [
    ['Gemeinsam für ein besseres Morgen.','Together for a better tomorrow.','Alltagshilfe von Menschen aus Ihrer Nachbarschaft.','Everyday help from people in your neighbourhood.'],
    ['Ihr Einkauf, bis an die Tür.','Your shopping, right to your door.','Ein Nachbar bringt, was Sie brauchen.','A neighbour brings what you need.'],
    ['Jung und Alt, Tür an Tür.','Young and old, door to door.','Hier hilft die ganze Nachbarschaft mit.','The whole neighbourhood lends a hand.'],
    ['Bleiben Sie ruhig sitzen.','Stay comfortably seated.','Der Einkauf kommt zu Ihnen nach Hause.','Your shopping comes to your home.'],
    ['Gemeinsam trägt es sich leichter.','Lighter when carried together.','Kleine Hilfe, große Freude – für alle.','A little help, a lot of joy – for everyone.'],
    ['Ein freundliches Gesicht an der Tür.','A friendly face at the door.','Hilfe von Menschen, die gleich nebenan wohnen.','Help from people who live right next door.']
  ];
  function heroCap(){
    if(R.role === 'help' || R.role === 'guard') return; // diese Rollen haben ihren eigenen festen Text
    const c = HERO_CAPS[[...document.querySelectorAll('#hero .slide')].findIndex(s => s.classList.contains('on'))] || HERO_CAPS[0];
    homeTitle.textContent = L(c[0], c[1]); homeLead.textContent = L(c[2], c[3]);
  }
  window.GWHeroCap = heroCap;

  host.onchange = e => { if(e.target.id === 'tripShop') shop = e.target.value; };
  host.onclick = e => {
    const b = e.target.closest('[data-r]'); if(!b) return;
    if(live()){ if(b.dataset.r === 'reload'){ LV = null; return renderHome(); } return liveClick(b.dataset.r, b); }
    const a = b.dataset.r, id = b.dataset.id, o = orders().find(x => x.id === id), H = R.h;
    if(a === 'accept'){ R.tasks[id] = 'accepted'; A.toast(L('Übernommen! '+o.who+' wurde informiert.','Accepted! '+o.who+' has been informed.')); }
    else if(a === 'undo'){ delete R.tasks[id]; A.toast(L('Anfrage zurückgegeben','Request given back')); }
    else if(a === 'deliver'){
      R.tasks[id] = 'done';
      let c = o.c; H.helps++; H.week++;
      H.log.unshift({ts:Date.now(), de:'Lieferung für '+o.who, en:'Delivery for '+o.who, c:o.c});
      if(H.week === WEEK_GOAL){ c += WEEK_BONUS; H.log.unshift({ts:Date.now(), de:'Wochenbonus ('+WEEK_GOAL+' Hilfen)', en:'Weekly bonus ('+WEEK_GOAL+' helps)', c:WEEK_BONUS}); }
      H.balance += c; H.lifetime += c; H.month += c;
      A.toast(L('+'+c+' Credits gutgeschrieben – danke!','+'+c+' credits added – thank you!'));
    }
    else if(a === 'payout'){
      if(H.balance < 100){ A.toast(L('Auszahlung ab 100 Credits möglich','Payout possible from 100 credits')); return; }
      const amt = H.balance;
      H.log.unshift({ts:Date.now(), de:'Auszahlung aufs Konto', en:'Payout to bank account', c:-amt});
      H.balance = 0;
      A.toast(L('Auszahlung von '+cEur(amt)+' angefordert','Payout of '+cEur(amt)+' requested'));
    }
    else if(a === 'trip'){
      if(!shop){ A.toast(L('Bitte wählen Sie zuerst ein Geschäft.','Please choose a shop first.')); $('tripShop').focus(); return; }
      R.trip = {shop:SHOPS[shop], ts:Date.now(), until:Date.now() + TRIP_MS}; A.toast(L('Senioren in Ihrer Nähe wurden informiert','Seniors near you have been told'));
    }
    else if(a === 'tripend'){ R.trip = null; A.toast(L('Einkauf beendet','Trip ended')); }
    else if(a === 'resetreq'){ R.tasks = {}; }
    else if(a === 'approve'){ R.approvals[id] = 'ok'; A.toast(L('Bestellung freigegeben – Helfer wird informiert','Order approved – helper is being informed')); }
    else if(a === 'decline'){ R.approvals[id] = 'no'; A.toast(L('Bestellung abgelehnt – Margarete wird benachrichtigt','Order declined – Margarete will be notified')); }
    else if(a === 'resetap'){ R.approvals = {}; }
    else if(a === 'limit'){ R.limit = +b.dataset.v; }
    else if(a === 'call'){ A.toast(L('Anruf bei Margarete wird gestartet …','Calling Margarete …')); return; }
    else if(a === 'msg'){ A.toast(L('Nachrichten kommen bald','Messages coming soon')); return; }
    else if(a === 'orderfor'){ A.startRequest(null); return; }
    save(); renderHome();
  };

  /* ---------- Profil-Zeile ---------- */
  let prow = $('roleRow');
  if(!prow){
    prow = document.createElement('button');
    prow.type = 'button'; prow.id = 'roleRow'; prow.className = 'prow glass';
    $('careBanner').before(prow);
    prow.onclick = open;
  }
  function renderRow(){
    prow.innerHTML = `<span class="ci">${I.eye}</span><span class="tx">${L('Ansicht','View')}</span><em class="val">${esc(rName(role()))}</em><svg class="r" viewBox="0 0 24 24"><path d="M9 5l7 7-7 7"/></svg>`;
  }

  /* ---------- Auswahl-Dialog ---------- */
  let opener = null;
  function renderSheet(){
    $('rsheet').innerHTML = `<div class="grab"></div><h3 class="r-title" id="rTitle">${L('Ansicht wählen','Choose your view')}</h3>
      <p class="r-sub">${L('Wie möchten Sie Goodwill nutzen? Sie können das jederzeit ändern.','How would you like to use Goodwill? You can change this at any time.')}</p>
      <div class="rolepick" role="radiogroup" aria-labelledby="rTitle">${ROLES.map(r => `<button class="rcard${r.id===R.role?' on':''}" type="button" role="radio" aria-checked="${r.id===R.role}" data-role="${r.id}">
        <span class="ric r-${r.icon}">${I[r.icon]}</span>
        <span><b>${esc(rName(r))}</b><small>${esc(en()?r.den:r.dde)}</small></span><span class="rck">${r.id===R.role?I.check:''}</span></button>`).join('')}</div>
      <div class="n-foot"><button type="button" data-a="close">${L('Schließen','Close')}</button></div>`;
  }
  function open(){
    opener = document.activeElement; renderSheet();
    $('rscrim').classList.remove('hidden'); $('rsheet').classList.remove('hidden');
    $('rsheet').scrollTop = 0; $('rsheet').focus({preventScroll:true});
  }
  function close(){
    $('rscrim').classList.add('hidden'); $('rsheet').classList.add('hidden');
    if(opener && opener.focus) opener.focus({preventScroll:true});
  }
  $('rsheet').onclick = e => {
    if(e.target.closest('[data-a=close]')) return close();
    const rc = e.target.closest('[data-a=rc-send]'); if(rc) return sendReceipt(rc.dataset.id, rc);
    const c = e.target.closest('[data-role]'); if(!c) return;
    R.role = c.dataset.role; save();
    if(live() && window.GWOnboard) afterSync(GWOnboard.syncProfile());
    render(); close();
    A.state.nav = ['home']; A.show('home', false);
    A.toast(L('Ansicht: ','View: ') + rName(role()));
  };
  $('rscrim').onclick = close;
  document.addEventListener('keydown', e => { if(e.key === 'Escape' && !$('rsheet').classList.contains('hidden')) close(); });

  function render(){ renderHome(); renderRow(); }
  /* Sprache wird per Tippen geändert: danach neu zeichnen */
  let lastLang = LANG;
  document.addEventListener('click', () => setTimeout(() => { if(LANG !== lastLang){ lastLang = LANG; render(); } }, 0));

  render();
  window.GWRole = {open, render, trip, role:() => R.role, set:r => { R.role = r; save(); render(); }, ROLES, I, forSenior:() => senior, refresh, afterSync};
  if(window.GWNotif) GWNotif.render();   // Zähler kennt erst jetzt Rolle und gemeldeten Einkauf
})();
