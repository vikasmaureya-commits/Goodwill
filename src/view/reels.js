/* Ansicht: Vollbild-Videos zum Durchwischen (wie Reels).
   Clips von mixkit.co (Mixkit License) und pixabay.com (327376, Pixabay Content License), lokal in assets/videos – so bleibt die CSP bei 'self'.
   Die Clips sind stumm; mit Ton an läuft darunter "Dreaming Big" von Ahjay Stelino (Mixkit, assets/audio).
   Texte stehen auf Deutsch im DOM; Englisch kommt über DICT in i18n.js (translateDOM). */
(function(){
  const $ = id => document.getElementById(id);
  const VIDEOS = [
    {id:'33019',  who:'Ehrenamt', text:'Eine warme Mahlzeit, geteilt mit Menschen in Not.'},
    {id:'327376', who:'Hilfe im Alltag', text:'Zeit schenken – ein Besuch bei älteren Nachbarn macht den Tag hell.'},
    {id:'46003',  who:'Gemeinschaft', text:'Gemeinsam geschafft – Ehrenamt verbindet.'},
    {id:'45532',  who:'Umwelt', text:'Junge Freiwillige räumen die Natur auf – jede Hand zählt.'},
    {id:'35959',  who:'Gemeinschaft', text:'Ein Team, ein Ziel: Helfen in Ihrer Nachbarschaft.'},
    {id:'33621',  who:'Umwelt', text:'Flaschen sammeln, richtig trennen – kleine Schritte, große Wirkung.'},
    {id:'34718',  who:'Umwelt', text:'Ein Nachmittag draußen – und die Natur ist wieder sauber.'},
    {id:'33081',  who:'Ehrenamt', text:'Mitmachen statt zuschauen – beim nächsten Aufräumtag sind Sie dabei.'}
  ];
  const music = new Audio('assets/audio/dreaming-big.mp3'); music.loop = true; music.volume = .5;
  // Musik nur, wenn Ton an ist und gerade ein Clip läuft (verlässt man die Ansicht, pausiert der Clip und damit die Musik)
  const tune = () => !muted && [...feed.querySelectorAll('video.mx')].some(v => !v.paused) ? music.play().catch(()=>{}) : music.pause();
  const ACTS =
    '<button type="button" data-a="like" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="M12 20.5s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.7c0 5.6-7.5 10.2-7.5 10.2z"/></svg><span>Gefällt mir</span></button>' +
    '<button type="button" data-a="share"><svg viewBox="0 0 24 24"><path d="M21 3L3 10.5l7 2.5 2.5 7L21 3z"/><path d="M10 13l11-10"/></svg><span>Teilen</span></button>' +
    '<button type="button" data-a="sub" aria-pressed="false"><svg viewBox="0 0 24 24"><circle cx="10" cy="8" r="3.6"/><path d="M3 20c.7-3.7 3.4-5.6 7-5.6 1.3 0 2.5.3 3.5.7"/><path d="M18 13v6M15 16h6"/></svg><span>Abonnieren</span></button>';

  const feed = $('reels'), sound = $('reelSound');
  const calm = matchMedia('(prefers-reduced-motion:reduce)').matches; // dann kein Autoplay, Antippen startet
  let muted = true, saved = {};
  try{ saved = JSON.parse(localStorage.getItem('gw-reels-v1')) || {}; }catch(e){}
  const keep = () => { try{ localStorage.setItem('gw-reels-v1', JSON.stringify(saved)); }catch(e){} };

  function sync(){
    feed.querySelectorAll('.reel').forEach(el => [['like','like:'+el.dataset.id],['sub','sub:'+el.dataset.who]].forEach(([a,k]) => {
      const b = el.querySelector(`[data-a="${a}"]`); b.classList.toggle('on', !!saved[k]); b.setAttribute('aria-pressed', String(!!saved[k]));
    }));
  }
  const io = new IntersectionObserver(es => es.forEach(e => {
    const v = e.target.querySelector('video');
    if(e.isIntersecting && !calm){ v.muted = muted; v.play().catch(()=>{}); } else v.pause();
  }), {root:feed, threshold:.6});

  function card(v){
    const el = document.createElement('article');
    el.className = 'reel'; el.dataset.id = v.id; el.dataset.who = v.who;
    el.innerHTML = '<video playsinline loop muted preload="none"></video><div class="rl-cap"><b></b><p></p></div><div class="rl-acts">'+ACTS+'</div>';
    const vid = el.querySelector('video');
    vid.src = v.src || 'assets/videos/'+v.id+'.mp4';
    if(!v.src){ vid.className = 'mx'; vid.onplay = vid.onpause = tune; } // eigene Videos haben eigenen Ton, darunter keine Musik
    el.querySelector('b').textContent = v.who; el.querySelector('p').textContent = v.text;
    io.observe(el);
    return el;
  }
  VIDEOS.forEach(v => feed.append(card(v)));
  sync();

  feed.onclick = e => {
    const el = e.target.closest('.reel'); if(!el) return;
    const b = e.target.closest('[data-a]'), v = el.querySelector('video');
    if(!b){ v.muted = muted; if(v.paused) v.play().catch(()=>{}); else v.pause(); return; } // Antippen: Pause / Weiter
    if(b.dataset.a === 'share'){
      const text = el.dataset.who+': '+el.querySelector('p').textContent+' – Goodwill';
      if(navigator.share) navigator.share({text}).catch(()=>{});
      else if(navigator.clipboard) navigator.clipboard.writeText(text).then(() => GWApp.toast(L('Text kopiert – jetzt einfügen und teilen.','Text copied – paste it to share.')), () => {});
      return;
    }
    const k = b.dataset.a === 'like' ? 'like:'+el.dataset.id : 'sub:'+el.dataset.who;
    if(saved[k]) delete saved[k]; else saved[k] = 1;
    keep(); sync();
  };
  sound.onclick = () => {
    muted = !muted; sound.classList.toggle('on', !muted); sound.setAttribute('aria-pressed', String(!muted));
    feed.querySelectorAll('video').forEach(v => v.muted = muted);
    tune();
  };

  $('reelPost').onclick = () => $('reelFile').click();
  $('reelFile').onchange = e => {
    const f = e.target.files[0]; e.target.value = '';
    if(!f) return;
    if(!f.type.startsWith('video/')) return GWApp.toast(L('Bitte wählen Sie eine Videodatei.','Please choose a video file.'));
    // shortcut: das Video bleibt nur in diesem Tab (blob-URL) und ist nach dem Neuladen weg; mit einem Server durch echten Upload ersetzen
    feed.prepend(card({id:'own'+Date.now(), who:'Ihr Video', text:'Gerade von Ihnen gepostet.', src:URL.createObjectURL(f)}));
    sync(); feed.scrollTo({top:0});
    if(LANG === 'en') GWApp.applyLang('en'); // übersetzt die neue Karte
    GWApp.toast(L('Ihr Video ist jetzt in der Ansicht.','Your video is now in the feed.'));
  };
})();
