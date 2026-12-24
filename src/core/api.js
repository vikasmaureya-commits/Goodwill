/* Connection to the Goodwill backend and Supabase phone login. Off (demo mode) while config.js is empty. */
(function(){
  const C = window.GW_CFG || {};
  const on = !!(C.API_URL && C.SUPABASE_URL && C.SUPABASE_KEY);
  const KEY = 'gw-session-v1';
  let S = null;   // {access_token, refresh_token, expires_at}
  try{ S = JSON.parse(localStorage.getItem(KEY)); }catch(e){}
  const keep = s => { S = s; try{ s ? localStorage.setItem(KEY, JSON.stringify(s)) : localStorage.removeItem(KEY); }catch(e){} };

  async function auth(path, body){
    const r = await fetch(C.SUPABASE_URL + '/auth/v1/' + path, {method:'POST', headers:{apikey:C.SUPABASE_KEY, 'Content-Type':'application/json'}, body:JSON.stringify(body)});
    const j = await r.json().catch(()=>({}));
    if(!r.ok) throw new Error(j.msg || j.error_description || 'login failed');
    return j;
  }
  const session = j => keep({access_token:j.access_token, refresh_token:j.refresh_token, expires_at:Date.now() + j.expires_in*1000});
  async function token(){
    if(S && S.expires_at - Date.now() < 60e3) session(await auth('token?grant_type=refresh_token', {refresh_token:S.refresh_token}));
    return S && S.access_token;
  }

  /* fetch to our API with the login token; body may be FormData (files) or a plain object (JSON) */
  async function call(path, body){
    const t = await token(), form = body instanceof FormData;
    const r = await fetch(C.API_URL + path, {method: body ? 'POST' : 'GET',
      headers: Object.assign({Authorization:'Bearer ' + t}, body && !form ? {'Content-Type':'application/json'} : {}),
      body: body ? (form ? body : JSON.stringify(body)) : undefined});
    const j = await r.json().catch(()=>({}));
    if(r.status === 401) keep(null);
    if(!r.ok) throw new Error(j.detail || ('HTTP ' + r.status));
    return j;
  }

  /* Catalogue from GET /items: same shape as catalog.js, swapped in place so the rest of the app keeps working */
  async function loadItems(){
    const rows = await fetch(C.API_URL + '/items').then(r => r.json());
    if(!Array.isArray(rows) || !rows.length) return;
    ITEMS.length = 0; [ITEM_BY_ID, SYN, SYN_EN].forEach(o => Object.keys(o).forEach(k => delete o[k]));
    rows.forEach(({data, en}) => {
      ITEMS.push(data); ITEM_BY_ID[data.id] = data; data.syn.forEach(s => SYN[s] = data);
      if(en){ EN_ITEMS[data.id] = en; en.syn.forEach(s => SYN_EN[s] = data); }
    });
    if(window.GWApp) GWApp.renderAll();
  }

  /* Card form from Stripe, loaded only when needed; the card number goes straight to Stripe */
  let stripeLib = null;
  function stripe(){
    if(stripeLib) return stripeLib;
    return stripeLib = new Promise((ok, fail) => {
      const s = document.createElement('script'); s.src = 'https://js.stripe.com/v3/';
      s.onload = () => ok(window.Stripe(C.STRIPE_KEY)); s.onerror = fail; document.head.appendChild(s);
    });
  }

  window.GWApi = {
    on, call, stripe, loadItems,
    loggedIn: () => !!S,
    sendCode: phone => auth('otp', {phone}),
    verifyCode: async (phone, code) => session(await auth('verify', {phone, token:code, type:'sms'})),
    logout: () => keep(null)
  };
  if(on) loadItems().catch(() => {});   // on failure the built-in list from catalog.js stays
})();
