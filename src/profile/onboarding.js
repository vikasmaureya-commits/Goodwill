/* ============ BEGRÜSSUNG: Anmelden per SMS-Code (mit Backend), dann Rolle wählen ============ */
(function(){
  const $ = id => document.getElementById(id);
  const esc = GWSec.esc;
  const en = () => LANG === 'en';
  const A = window.GWApp, RO = window.GWRole, API = window.GWApi;
  const KEY = 'gw-onboarded-v1';
  if(!RO) return;
  const live = !!(API && API.on);

  let done = false;
  try{ done = localStorage.getItem(KEY) === '1'; }catch(e){}
  let typed = {name:'', street:''};
  let pick = null, step = live && !API.loggedIn() ? 'phone' : 'role', phone = '', err = '', busy = false;
  const ROLE_API = {recv:'receiver', help:'helper', guard:'guardian'};

  /* Profil im Backend speichern: Rolle, Stadtteil, Sprache (und Straße, nur wenn eingegeben) */
  function syncProfile(street, role, name){
    if(!live || !API.loggedIn()) return Promise.resolve();
    let area = 'altstadt'; try{ area = JSON.parse(localStorage.getItem('gw-flow-v1')).area || area; }catch(e){}
    return API.call('/me', {role: ROLE_API[role || RO.role()] || 'receiver', district: area, lang: LANG, street: street || null, name: name || ''});
  }

  function body(){
    if(step === 'phone') return `
      <h1 id="obTitle">${L('Willkommen bei Goodwill','Welcome to Goodwill')}</h1>
      <p class="ob-sub">${L('Melden Sie sich mit Ihrer Handynummer an. Sie bekommen einen Code per SMS – ein Passwort brauchen Sie nicht.','Sign in with your mobile number. You will get a code by text message – no password needed.')}</p>
      <label class="ob-field"><span>${L('Handynummer','Mobile number')}</span><input id="obPhone" type="tel" inputmode="tel" autocomplete="tel" placeholder="0151 23456789" value="${esc(phone)}"></label>`;
    if(step === 'code') return `
      <h1 id="obTitle">${L('Code eingeben','Enter the code')}</h1>
      <p class="ob-sub">${L('Wir haben einen 6-stelligen Code an '+esc(phone)+' geschickt.','We sent a 6-digit code to '+esc(phone)+'.')}</p>
      <label class="ob-field"><span>${L('Code aus der SMS','Code from the text message')}</span><input id="obCode" type="text" inputmode="numeric" autocomplete="one-time-code" maxlength="6" pattern="[0-9]*"></label>
      <button class="ob-link" type="button" data-back>${L('Andere Nummer eingeben','Use a different number')}</button>`;
    return `
      <h1 id="obTitle">${L('Willkommen bei Goodwill','Welcome to Goodwill')}</h1>
      <p class="ob-sub">${L('Wählen Sie Ihre Rolle. So zeigen wir Ihnen, was für Sie wichtig ist.','Choose your role. Then we show you what matters to you.')}</p>
      <div class="rolepick" role="radiogroup" aria-labelledby="obTitle">${RO.ROLES.map(r => `<button class="rcard${pick===r.id?' on':''}" type="button" role="radio" aria-checked="${pick===r.id}" data-pick="${r.id}">
        <span class="ric r-${r.icon}">${RO.I[r.icon]}</span>
        <span><b>${esc(en()?r.en:r.de)}</b><small>${esc(en()?r.den:r.dde)}</small></span><span class="rck">${pick===r.id?RO.I.check:''}</span></button>`).join('')}</div>
      ${live && pick ? `<label class="ob-field"><span>${L('Ihr Name','Your name')}</span><input id="obName" type="text" autocomplete="name" maxlength="80" value="${esc(typed.name)}" placeholder="${L('z. B. Margarete Weber','e.g. Margarete Weber')}"><small>${L('So sehen Helfer und Angehörige, wer Sie sind.','This is how helpers and relatives see who you are.')}</small></label>` : ''}
      ${live && pick === 'recv' ? `<label class="ob-field"><span>${L('Ihre Straße und Hausnummer','Your street and house number')}</span><input id="obStreet" type="text" autocomplete="street-address" maxlength="120" value="${esc(typed.street)}"><small>${L('Sieht nur der Helfer, der Ihre Anfrage übernimmt.','Only seen by the helper who accepts your request.')}</small></label>` : ''}`;
  }
  function render(){
    const go = step === 'phone' ? L('Code senden','Send code') : step === 'code' ? L('Anmelden','Sign in') : L('Weiter','Continue');
    $('onboard').innerHTML = `<div class="ob">
      <div class="ob-top"><span></span><div class="ob-lang" role="radiogroup" aria-label="${L('Sprache','Language')}">
        <button type="button" role="radio" aria-checked="${!en()}" class="${en()?'':'on'}" data-lang-set="de">DE</button>
        <button type="button" role="radio" aria-checked="${en()}" class="${en()?'on':''}" data-lang-set="en">EN</button></div></div>
      <img class="ob-logo" src="${window.GW && GW.LOGO ? GW.LOGO : ''}" alt="Goodwill – Neighbors · Small acts · Bigger tomorrows">
      ${body()}
      ${err ? `<p class="ob-err" role="alert">${esc(err)}</p>` : ''}
      <button class="ob-go" type="button" data-go ${(step==='role' && !pick) || busy ? 'disabled' : ''}>${busy ? L('Bitte warten …','Please wait …') : go}</button>
      ${step === 'role' ? `<p class="ob-note">${L('Sie können Ihre Rolle jederzeit im Profil unter „Ansicht“ ändern.','You can change your role at any time in your profile under “View”.')}</p>` : ''}
    </div>`;
    const f = $('obPhone') || $('obCode'); if(f) f.focus();
  }
  function open(){
    pick = null; err = ''; render();
    $('onboard').classList.remove('hidden');
    document.documentElement.classList.add('ob-open'); document.body.classList.add('ob-open');
    $('onboard').scrollTop = 0;
  }
  function finish(){
    const street = ($('obStreet') || {}).value;
    const name = (($('obName') || {}).value || '').trim();
    if(live && !name) return A.toast(L('Bitte geben Sie Ihren Namen ein.','Please enter your name.'));
    if(live && API.loggedIn()) RO.afterSync(syncProfile(street && street.trim(), pick, name));
    RO.set(pick);
    try{ localStorage.setItem(KEY, '1'); }catch(e){}
    $('onboard').classList.add('hidden');
    document.documentElement.classList.remove('ob-open'); document.body.classList.remove('ob-open');
    A.state.nav = ['home']; A.show('home', false); window.scrollTo(0,0);
  }
  /* 0151 23456789 -> +4915123456789 (German numbers; a number starting with + is kept) */
  const e164 = s => { const d = s.replace(/[^\d+]/g, ''); return d.startsWith('+') ? d : '+49' + d.replace(/^0+/, ''); };

  async function next(){
    err = '';
    if(step === 'role'){ if(pick) finish(); return; }
    busy = true; render();
    try{
      if(step === 'phone'){
        phone = e164($('obPhone').value);
        if(!/^\+\d{8,15}$/.test(phone)) throw new Error(L('Bitte geben Sie eine gültige Handynummer ein.','Please enter a valid mobile number.'));
        await API.sendCode(phone); step = 'code';
      } else {
        const code = $('obCode').value.trim();
        if(!/^\d{6}$/.test(code)) throw new Error(L('Der Code hat 6 Ziffern.','The code has 6 digits.'));
        await API.verifyCode(phone, code); step = 'role';
      }
    }catch(e){ err = e.message || L('Das hat nicht geklappt. Bitte noch einmal versuchen.','That did not work. Please try again.'); }
    busy = false; render();
  }

  $('onboard').onclick = e => {
    const l = e.target.closest('[data-lang-set]');
    if(l){ if(l.dataset.langSet !== LANG) A.applyLang(l.dataset.langSet); RO.render(); return render(); }
    if(e.target.closest('[data-back]')){ step = 'phone'; err = ''; return render(); }
    const p = e.target.closest('[data-pick]');
    if(p){ typed = {name: ($('obName')||{}).value || typed.name, street: ($('obStreet')||{}).value || typed.street}; pick = p.dataset.pick; render(); const g = $('onboard').querySelector('[data-go]'); if(g) g.scrollIntoView({block:'nearest'}); return; }
    if(e.target.closest('[data-go]') && !busy) next();
  };
  $('onboard').onkeydown = e => { if(e.key === 'Enter' && (e.target.id === 'obPhone' || e.target.id === 'obCode')) next(); };

  if(!done || step !== 'role') open();   // with the backend on, a logged-out user always sees the login first
  window.GWOnboard = {open, syncProfile};
})();
