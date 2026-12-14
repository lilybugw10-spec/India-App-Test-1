'use strict';

// ---------- Settings ----------
const PRESETS = {
  delhi: { lat: 28.6139, lon: 77.2090, label: 'New Delhi' },
  agra:  { lat: 27.1751, lon: 78.0421, label: 'Agra (Taj Mahal area)' },
};
const MAJOR_HOSPITALS = [
  'AIIMS New Delhi',
  'Indraprastha Apollo Hospital, Sarita Vihar, New Delhi',
  'Max Super Speciality Hospital, Saket, New Delhi',
  'Sir Ganga Ram Hospital, New Delhi',
  'Fortis Escorts Heart Institute, Okhla, New Delhi',
  'Sarojini Naidu Medical College Hospital, Agra',
];
// Several public OpenStreetMap servers: any one answering is enough.
const OVERPASS = [
  'https://overpass-api.de/api/interpreter',
  'https://overpass.private.coffee/api/interpreter',
  'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
  'https://overpass.kumi.systems/api/interpreter',
];
const NEWS_QUERY = '(Delhi OR Agra) (protest OR curfew OR strike OR bandh OR "traffic advisory" OR clashes OR "section 144") when:3d';

// ---------- Small helpers ----------
const $ = (id) => document.getElementById(id);
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

function store(key, value) {
  try { localStorage.setItem('it:' + key, JSON.stringify({ t: Date.now(), v: value })); } catch {}
}
function load(key) {
  try { const r = localStorage.getItem('it:' + key); return r ? JSON.parse(r) : null; } catch { return null; }
}
function ago(t) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return m + ' min ago';
  const h = Math.round(m / 60);
  if (h < 24) return h + ' h ago';
  return Math.round(h / 24) + ' d ago';
}
async function getJSON(url, opts = {}, timeoutMs = 15000) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctl.signal });
    if (!res.ok) {
      let reason = '';
      try { const body = await res.text(); try { reason = JSON.parse(body).reason || ''; } catch { reason = body.slice(0, 100); } } catch {}
      throw new Error('HTTP ' + res.status + (reason ? ': ' + reason : ''));
    }
    return await res.json();
  } finally { clearTimeout(timer); }
}
function why(e) {
  if (!e) return 'unknown error';
  if (e.name === 'AbortError') return 'timed out after 15 seconds';
  return (e.name && e.name !== 'Error' ? e.name + ': ' : '') + (e.message || String(e));
}
const miles = (km) => km * 0.621371;
const fmtMiles = (km) => {
  const v = miles(km) < 10 ? miles(km).toFixed(1) : String(Math.round(miles(km)));
  return v === '1.0' ? '1 mile' : v + ' miles';
};
function km(a, b) {
  const R = 6371, rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad, dLon = (b.lon - a.lon) * rad;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}
const mapsLink = (lat, lon, name) =>
  `https://maps.apple.com/?daddr=${lat},${lon}${name ? '&q=' + encodeURIComponent(name) : ''}`;

// ---------- Online / offline ----------
function updateNet() {
  const on = navigator.onLine;
  $('net').textContent = on ? 'Online' : 'Offline: showing saved data';
  $('net').classList.toggle('off', !on);
}
addEventListener('online', () => { updateNet(); if (state.loc) refreshAll(); loadNews(); loadFx(); });
addEventListener('offline', updateNet);

// ---------- State ----------
const state = { loc: null, hospitals: [] };

// Highlight whichever location choice is active: 'gps', 'delhi', 'agra' or 'addr' (typed address).
function markLocation(src) {
  const buttons = { gps: $('gps'), delhi: document.querySelector('[data-preset="delhi"]'), agra: document.querySelector('[data-preset="agra"]'), addr: document.querySelector('#addrForm button') };
  for (const [key, b] of Object.entries(buttons)) {
    b.classList.toggle('selected', key === src);
    b.setAttribute('aria-pressed', key === src ? 'true' : 'false');
  }
}
function setLocation(loc, { refresh = true } = {}) {
  state.loc = loc;
  store('loc', loc);
  markLocation(loc.src);
  $('place').textContent = loc.label || `${loc.lat.toFixed(4)}, ${loc.lon.toFixed(4)}`;
  $('shareLoc').disabled = false;
  if (refresh) refreshAll();
}

// ---------- Location ----------
$('gps').addEventListener('click', () => {
  if (!navigator.geolocation) { $('locMsg').textContent = 'This browser cannot share location.'; return; }
  $('locMsg').textContent = 'Finding you…';
  navigator.geolocation.getCurrentPosition(
    async (p) => {
      const loc = { lat: p.coords.latitude, lon: p.coords.longitude, label: 'Current location', src: 'gps' };
      $('locMsg').textContent = `Accurate to about ${Math.round(p.coords.accuracy)} m.`;
      setLocation(loc);
      try {
        const r = await getJSON(`https://nominatim.openstreetmap.org/reverse?format=jsonv2&zoom=16&lat=${loc.lat}&lon=${loc.lon}`);
        if (r && r.display_name) {
          loc.label = r.display_name.split(',').slice(0, 3).join(',');
          setLocation(loc, { refresh: false });
        }
      } catch {}
    },
    (err) => {
      $('locMsg').textContent = err.code === 1
        ? 'Location permission was denied. On iPhone: Settings › Privacy & Security › Location Services › Safari Websites › While Using.'
        : 'Could not get your location. Try again, or type an address.';
    },
    { enableHighAccuracy: true, timeout: 20000, maximumAge: 60000 }
  );
});

document.querySelectorAll('[data-preset]').forEach((b) =>
  b.addEventListener('click', () => { $('locMsg').textContent = ''; setLocation({ ...PRESETS[b.dataset.preset], src: b.dataset.preset }); })
);

$('addrForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const q = $('addr').value.trim();
  if (!q) return;
  $('locMsg').textContent = 'Searching…';
  try {
    const r = await getJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=in&q=${encodeURIComponent(q)}`);
    if (!r.length) { $('locMsg').textContent = 'Address not found. Try adding the area or city name.'; return; }
    $('locMsg').textContent = '';
    setLocation({ lat: +r[0].lat, lon: +r[0].lon, label: r[0].display_name.split(',').slice(0, 3).join(','), src: 'addr' });
  } catch (e) {
    $('locMsg').textContent = navigator.onLine ? 'Address search failed: ' + why(e) : 'You are offline. Address search needs a connection.';
  }
});

async function share(title, text) {
  if (navigator.share) {
    try { await navigator.share({ title, text }); } catch {}
  } else {
    try { await navigator.clipboard.writeText(text); alert('Copied. Paste it into a message.'); }
    catch { prompt('Copy this:', text); }
  }
}

$('shareLoc').addEventListener('click', () => {
  const { lat, lon, label } = state.loc;
  share('My location', `I'm here: ${label || ''}\nApple Maps: https://maps.apple.com/?ll=${lat},${lon}&q=Here\nGoogle Maps: https://maps.google.com/?q=${lat},${lon}`);
});

// ---------- Weather ----------
const WMO = {
  0: ['☀️', 'Clear'], 1: ['🌤️', 'Mostly clear'], 2: ['⛅', 'Partly cloudy'], 3: ['☁️', 'Overcast'],
  45: ['🌫️', 'Fog'], 48: ['🌫️', 'Freezing fog'],
  51: ['🌦️', 'Light drizzle'], 53: ['🌦️', 'Drizzle'], 55: ['🌧️', 'Heavy drizzle'],
  61: ['🌧️', 'Light rain'], 63: ['🌧️', 'Rain'], 65: ['🌧️', 'Heavy rain'],
  80: ['🌦️', 'Showers'], 81: ['🌧️', 'Heavy showers'], 82: ['⛈️', 'Violent showers'],
  95: ['⛈️', 'Thunderstorm'], 96: ['⛈️', 'Thunderstorm, hail'], 99: ['⛈️', 'Thunderstorm, hail'],
};
const wmo = (c) => WMO[c] || ['🌡️', 'Weather'];

async function loadWeather() {
  const { lat, lon } = state.loc;
  try {
    const d = await getJSON(`https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
      '&current=temperature_2m,apparent_temperature,relative_humidity_2m,weather_code,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min,precipitation_probability_max' +
      '&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=Asia%2FKolkata&forecast_days=3');
    store('wx', d);
    renderWeather(d, Date.now());
  } catch (e) {
    const c = load('wx');
    if (c) renderWeather(c.v, c.t); else $('weather').textContent = 'Weather unavailable right now. (' + why(e) + ')';
  }
}
function renderWeather(d, t) {
  const c = d.current, [icon, text] = wmo(c.weather_code);
  const toC = (f) => Math.round((f - 32) * 5 / 9);
  const fog = c.weather_code === 45 || c.weather_code === 48 || false;
  const days = d.daily.time.map((day, i) => {
    const name = i === 0 ? 'Today' : new Date(day + 'T12:00:00+05:30').toLocaleDateString('en-US', { weekday: 'short', timeZone: 'Asia/Kolkata' });
    return `<div class="wx-day"><b>${name}</b>${wmo(d.daily.weather_code[i])[0]}<br>${Math.round(d.daily.temperature_2m_max[i])}° / ${Math.round(d.daily.temperature_2m_min[i])}°<br><span class="muted">${d.daily.precipitation_probability_max[i] ?? 0}% rain</span></div>`;
  }).join('');
  $('weather').className = '';
  $('weather').innerHTML = `
    <div class="wx-now">
      <div class="wx-temp">${Math.round(c.temperature_2m)}°F</div>
      <div>${icon} ${text}<br><span class="muted small">${toC(c.temperature_2m)}°C · feels ${Math.round(c.apparent_temperature)}°F · humidity ${c.relative_humidity_2m}% · wind ${Math.round(c.wind_speed_10m)} mph</span></div>
    </div>
    ${fog ? '<p class="aqi-tip"><b>Low visibility:</b> fog can delay trains and flights and make road travel slow. Check before setting out.</p>' : ''}
    <div class="wx-days">${days}</div>`;
  $('wxStamp').textContent = 'Updated ' + ago(t);
}

// ---------- Air quality ----------
const AQI_BANDS = [
  [50, 'Good', '#4ade80', 'Air quality is fine for outdoor activity.'],
  [100, 'Moderate', '#facc15', 'Acceptable. Very sensitive people may want to limit long outdoor exertion.'],
  [150, 'Unhealthy for sensitive groups', '#fb923c', 'If you have asthma or heart or lung conditions, limit long outdoor activity.'],
  [200, 'Unhealthy', '#f87171', 'Limit time outdoors. Consider an N95 mask outside.'],
  [300, 'Very unhealthy', '#c084fc', 'Avoid outdoor exertion. Wear an N95 mask outside and keep windows closed.'],
  [Infinity, 'Hazardous', '#be123c', 'Stay indoors where possible. Wear an N95 mask if you must go out.'],
];
async function loadAir() {
  const { lat, lon } = state.loc;
  try {
    const d = await getJSON(`https://air-quality-api.open-meteo.com/v1/air-quality?latitude=${lat}&longitude=${lon}&current=us_aqi,pm2_5,pm10&timezone=Asia%2FKolkata`);
    store('aq', d);
    renderAir(d, Date.now());
  } catch (e) {
    const c = load('aq');
    if (c) renderAir(c.v, c.t); else $('air').textContent = 'Air quality unavailable right now. (' + why(e) + ')';
  }
}
function renderAir(d, t) {
  const v = Math.round(d.current.us_aqi);
  const [, label, color, tip] = AQI_BANDS.find((b) => v <= b[0]);
  $('air').className = '';
  $('air').innerHTML = `
    <div class="aqi">
      <div class="aqi-num" style="background:${color}${label === 'Hazardous' ? ';color:#fff' : ''}">${v}</div>
      <div><b>${label}</b><br><span class="muted small">US AQI · PM2.5 ${Math.round(d.current.pm2_5)} µg/m³ · PM10 ${Math.round(d.current.pm10)} µg/m³</span></div>
    </div>
    <p class="aqi-tip">${tip}</p>
    <p class="muted small">Estimate from a forecast model. For nearby monitoring stations, see <a href="https://aqicn.org/here/" target="_blank" rel="noopener">aqicn.org</a>.</p>`;
  $('aqStamp').textContent = 'Updated ' + ago(t);
}

// ---------- Hospitals ----------
// Main source: OpenStreetMap via Overpass (all servers asked at once, first answer wins).
async function hospitalsFromOverpass(here) {
  const q = `[out:json][timeout:25];(nwr["amenity"="hospital"](around:8000,${here.lat},${here.lon});nwr["healthcare"="hospital"](around:8000,${here.lat},${here.lon}););out center tags 80;`;
  let data;
  try { data = await Promise.any(OVERPASS.map((u) => getJSON(u + '?data=' + encodeURIComponent(q), {}, 30000))); }
  catch (e) { throw new Error('all ' + OVERPASS.length + ' map servers failed (first: ' + why(e.errors ? e.errors[0] : e) + ')'); }
  return data.elements.map((e) => {
    const lat = e.lat ?? e.center?.lat, lon = e.lon ?? e.center?.lon, t = e.tags || {};
    return { name: t['name:en'] || t.name || '', lat, lon, phone: t.phone || t['contact:phone'] || '', emergency: t.emergency === 'yes' };
  });
}
// Backup source: the same map data via the address-search service.
async function hospitalsFromNominatim(here) {
  const d = 0.08; // about 8 km / 5 miles
  const box = [here.lon - d, here.lat + d, here.lon + d, here.lat - d].join(',');
  const r = await getJSON(`https://nominatim.openstreetmap.org/search?format=jsonv2&q=hospital&limit=40&bounded=1&viewbox=${box}`);
  return r.filter((x) => x.type === 'hospital')
    .map((x) => ({ name: x.name || x.display_name.split(',')[0], lat: +x.lat, lon: +x.lon, phone: '', emergency: false }));
}
async function loadHospitals() {
  const here = state.loc;
  $('hospitals').className = 'muted';
  $('hospitals').textContent = 'Searching for hospitals…';
  let raw = null, source = '', errs = [];
  try { raw = await hospitalsFromOverpass(here); source = 'main'; }
  catch (e) { errs.push('main: ' + why(e)); }
  if (!raw) {
    try { raw = await hospitalsFromNominatim(here); source = 'backup'; }
    catch (e) { errs.push('backup: ' + why(e)); }
  }
  if (!raw) {
    const c = load('hs');
    if (c) { renderHospitals(c.v.list, c.t, c.v.label, true); }
    else { $('hospitals').textContent = 'Could not load hospitals (' + errs.join('; ') + '). Use the major hospitals list below, or call 112.'; }
    return;
  }
  const seen = new Set();
  const list = raw.map((h) => ({ ...h, dist: km(here, h) }))
    .filter((h) => h.lat != null && h.name && !seen.has(h.name) && seen.add(h.name))
    .sort((a, b) => a.dist - b.dist).slice(0, 8);
  store('hs', { list, label: here.label });
  renderHospitals(list, Date.now(), here.label, false, source === 'backup');
}
function renderHospitals(list, t, label, stale, backup) {
  state.hospitals = list;
  $('shareHosp').disabled = !list.length;
  $('hsStamp').textContent = 'Updated ' + ago(t);
  if (!list.length) { $('hospitals').textContent = 'No hospitals found within 5 miles. Try the major hospitals list below.'; return; }
  $('hospitals').className = '';
  $('hospitals').innerHTML =
    (stale ? `<p class="muted small">Offline: showing the saved list for ${esc(label)}.</p>` : '') +
    (backup ? '<p class="muted small">Found with the backup search, so phone numbers and emergency-department details are not shown.</p>' : '') +
    '<ul class="hosp">' + list.map((h) => `
      <li>
        <div class="name">${esc(h.name)}</div>
        <div class="meta">${fmtMiles(h.dist)} away (straight line)${h.emergency ? ' · Has emergency dept' : ''}</div>
        <div class="acts">
          <a href="${mapsLink(h.lat, h.lon, h.name)}" target="_blank" rel="noopener">Directions</a>
          ${h.phone ? `<a href="tel:${esc(h.phone.split(';')[0].replace(/[^\d+]/g, ''))}">Call</a>` : ''}
        </div>
      </li>`).join('') + '</ul>';
}
$('shareHosp').addEventListener('click', () => {
  const lines = state.hospitals.map((h, i) => `${i + 1}. ${h.name} (${fmtMiles(h.dist)})\n   ${mapsLink(h.lat, h.lon, h.name)}`);
  const { lat, lon } = state.loc;
  share('Nearest hospitals', `Hospitals near me (${state.loc.label}):\n\n${lines.join('\n')}\n\nMy location: https://maps.apple.com/?ll=${lat},${lon}&q=Here`);
});
$('majorHosp').innerHTML = MAJOR_HOSPITALS.map((n) =>
  `<li><a href="https://maps.apple.com/?q=${encodeURIComponent(n)}" target="_blank" rel="noopener">${esc(n)}</a></li>`).join('');

// ---------- Hotel ----------
const hotelBox = $('hotel');
try { hotelBox.value = localStorage.getItem('it:hotel') || ''; } catch {}
hotelBox.addEventListener('input', () => { try { localStorage.setItem('it:hotel', hotelBox.value); } catch {} });
$('showDriver').addEventListener('click', () => {
  if (!hotelBox.value.trim()) { hotelBox.focus(); return; }
  $('driverText').textContent = hotelBox.value.trim();
  $('driver').hidden = false;
});
$('closeDriver').addEventListener('click', () => { $('driver').hidden = true; });
$('hotelMaps').addEventListener('click', () => {
  if (!hotelBox.value.trim()) { hotelBox.focus(); return; }
  window.open('https://maps.apple.com/?q=' + encodeURIComponent(hotelBox.value.trim()), '_blank');
});

// ---------- Hindi phrases ----------
// [English, Hindi (Devanagari), pronunciation guide]
const PHRASES = [
  { group: 'Emergency & medical', open: true, items: [
    ['Help!', 'बचाओ!', 'Bachao!'],
    ['Someone is hurt.', 'कोई घायल है।', 'Koi ghaayal hai.'],
    ['It’s an emergency.', 'यह इमरजेंसी है।', 'Yeh emergency hai.'],
    ['Please call an ambulance.', 'कृपया एम्बुलेंस बुलाइए।', 'Kripya ambulance bulaaiye.'],
    ['What is the fastest route to the nearest hospital?', 'सबसे पास के अस्पताल जाने का सबसे तेज़ रास्ता कौन सा है?', 'Sabse paas ke aspataal jaane ka sabse tez raasta kaun sa hai?'],
    ['Please take me to the nearest hospital.', 'कृपया मुझे सबसे पास के अस्पताल ले चलिए।', 'Kripya mujhe sabse paas ke aspataal le chaliye.'],
    ['I need a doctor.', 'मुझे डॉक्टर की ज़रूरत है।', 'Mujhe doctor ki zaroorat hai.'],
    ['I don’t feel well.', 'मेरी तबीयत ठीक नहीं है।', 'Meri tabiyat theek nahin hai.'],
    ['I have an allergy.', 'मुझे एलर्जी है।', 'Mujhe allergy hai.'],
    ['Where is the nearest pharmacy?', 'सबसे पास की दवाई की दुकान कहाँ है?', 'Sabse paas ki davaai ki dukaan kahaan hai?'],
    ['Please call the police.', 'कृपया पुलिस को बुलाइए।', 'Kripya police ko bulaaiye.'],
    ['My passport is lost.', 'मेरा पासपोर्ट खो गया है।', 'Mera passport kho gaya hai.'],
    ['Please contact the US Embassy.', 'कृपया अमेरिकी दूतावास से संपर्क कीजिए।', 'Kripya Amreeki dootaavaas se sampark keejiye.'],
    ['Please leave me alone.', 'मुझे परेशान मत कीजिए।', 'Mujhe pareshaan mat keejiye.'],
  ]},
  { group: 'Getting around', items: [
    ['Please take me to this address.', 'कृपया मुझे इस पते पर ले चलिए।', 'Kripya mujhe is pate par le chaliye.'],
    ['How much will it cost?', 'कितना लगेगा?', 'Kitna lagega?'],
    ['Please use the meter.', 'कृपया मीटर से चलिए।', 'Kripya meter se chaliye.'],
    ['Please slow down.', 'कृपया धीरे चलाइए।', 'Kripya dheere chalaaiye.'],
    ['Please stop here.', 'कृपया यहाँ रोकिए।', 'Kripya yahaan rokiye.'],
    ['I can’t find my way.', 'मुझे रास्ता नहीं मिल रहा है।', 'Mujhe raasta nahin mil raha hai.'],
    ['Where is the metro station?', 'मेट्रो स्टेशन कहाँ है?', 'Metro station kahaan hai?'],
    ['Where is the restroom?', 'टॉयलेट कहाँ है?', 'Toilet kahaan hai?'],
  ]},
  { group: 'Everyday', items: [
    ['Hello', 'नमस्ते', 'Namaste'],
    ['Thank you', 'धन्यवाद', 'Dhanyavaad'],
    ['Excuse me / Sorry', 'माफ़ कीजिए', 'Maaf keejiye'],
    ['No, thank you.', 'नहीं, धन्यवाद।', 'Nahin, dhanyavaad.'],
    ['Do you speak English?', 'क्या आप अंग्रेज़ी बोलते हैं?', 'Kya aap angrezi bolte hain?'],
    ['I don’t understand.', 'मुझे समझ नहीं आया।', 'Mujhe samajh nahin aaya.'],
    ['Please write it down.', 'कृपया लिखकर दीजिए।', 'Kripya likhkar deejiye.'],
    ['How much is this?', 'यह कितने का है?', 'Yeh kitne ka hai?'],
    ['A bottle of water, please.', 'कृपया पानी की एक बोतल दीजिए।', 'Kripya paani ki ek botal deejiye.'],
    ['Not spicy, please.', 'कृपया कम तीखा।', 'Kripya kam teekha.'],
  ]},
];
const ALL_PHRASES = PHRASES.flatMap((g) => g.items);
let phraseIdx = 0;

$('phrases').innerHTML = PHRASES.map((g) => `
  <details class="phraseGroup"${g.open ? ' open' : ''}>
    <summary>${esc(g.group)} <span class="count">${g.items.length}</span></summary>
    <ul class="phraseList">${g.items.map((p) =>
      `<li><button class="phraseBtn" data-i="${ALL_PHRASES.indexOf(p)}">${esc(p[0])}<span aria-hidden="true">›</span></button></li>`).join('')}
    </ul>
  </details>`).join('');

function showPhrase(i) {
  phraseIdx = (i + ALL_PHRASES.length) % ALL_PHRASES.length;
  const [en, hi, say] = ALL_PHRASES[phraseIdx];
  $('phraseEn').textContent = en;
  $('phraseHi').textContent = hi;
  $('phraseSay').textContent = say;
  $('phrase').hidden = false;
}
$('phrases').addEventListener('click', (e) => {
  const b = e.target.closest('.phraseBtn');
  if (b) showPhrase(+b.dataset.i);
});
$('closePhrase').addEventListener('click', () => { $('phrase').hidden = true; window.speechSynthesis?.cancel(); });
$('prevPhrase').addEventListener('click', () => showPhrase(phraseIdx - 1));
$('nextPhrase').addEventListener('click', () => showPhrase(phraseIdx + 1));
$('speakPhrase').addEventListener('click', () => {
  if (!('speechSynthesis' in window)) { alert('This phone cannot play speech.'); return; }
  speechSynthesis.cancel();
  const u = new SpeechSynthesisUtterance(ALL_PHRASES[phraseIdx][1]);
  u.lang = 'hi-IN';
  u.rate = 0.85;
  const voice = speechSynthesis.getVoices().find((v) => v.lang && v.lang.toLowerCase().startsWith('hi'));
  if (voice) u.voice = voice;
  speechSynthesis.speak(u);
});
addEventListener('keydown', (e) => { if (e.key === 'Escape') { $('phrase').hidden = true; $('driver').hidden = true; } });

// ---------- Money: rupee / dollar converter ----------
// Exchange rate sources, tried in order. Each returns { rate (rupees per dollar), date }.
const FX_SOURCES = [
  ['Frankfurter', async () => {
    const d = await getJSON('https://api.frankfurter.dev/v1/latest?base=USD&symbols=INR');
    return { rate: d.rates.INR, date: d.date };
  }],
  ['ExchangeRate-API', async () => {
    const d = await getJSON('https://open.er-api.com/v6/latest/USD');
    if (d.result !== 'success') throw new Error(d['error-type'] || 'error');
    return { rate: d.rates.INR, date: new Date(d.time_last_update_unix * 1000).toISOString().slice(0, 10) };
  }],
  ['Currency API (jsDelivr)', async () => {
    const d = await getJSON('https://cdn.jsdelivr.net/npm/@fawazahmed0/currency-api@latest/v1/currencies/usd.json');
    return { rate: d.usd.inr, date: d.date };
  }],
];
// Used only until the app has downloaded a real rate once.
const FX_FALLBACK = 88;
const fx = { rate: FX_FALLBACK, source: '', date: '', fetched: 0, builtIn: true };
const fmtInr = (n) => '₹' + n.toLocaleString('en-IN', { maximumFractionDigits: n < 100 ? 2 : 0 });
const fmtUsd = (n) => '$' + n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const parseAmt = (s) => { const n = parseFloat(String(s).replace(/[^\d.]/g, '')); return isNaN(n) ? null : n; };
const plain = (n, dp) => String(+n.toFixed(dp));

function renderFx() {
  const line = $('fxRate');
  if (fx.builtIn) {
    line.className = 'fxRateLine warn';
    line.innerHTML = `Using a rough built-in rate (<b>$1 ≈ ₹${FX_FALLBACK}</b>). Connect to the internet once to download today's rate.`;
    $('fxStamp').textContent = '';
  } else {
    line.className = 'fxRateLine';
    line.innerHTML = `<b>$1 = ₹${fx.rate.toFixed(2)}</b> · <b>₹100 = ${fmtUsd(100 / fx.rate)}</b><br><span class="small">Rate from ${esc(fx.source)}${fx.date ? ', ' + esc(fx.date) : ''}</span>`;
    $('fxStamp').textContent = 'Updated ' + ago(fx.fetched);
  }
  $('fxTable').innerHTML = [10, 50, 100, 200, 500, 1000, 2000, 5000, 10000]
    .map((r) => `<tr><td>${fmtInr(r)}</td><td>${fmtUsd(r / fx.rate)}</td></tr>`).join('');
  // Re-convert whatever is typed, keeping the box the person typed in
  if (fxLast === 'usd') convertFrom('usd'); else convertFrom('inr');
}
let fxLast = 'inr';
function convertFrom(which) {
  fxLast = which;
  const src = which === 'inr' ? $('fxInr') : $('fxUsd');
  const dst = which === 'inr' ? $('fxUsd') : $('fxInr');
  const n = parseAmt(src.value);
  dst.value = n == null ? '' : which === 'inr' ? plain(n / fx.rate, 2) : plain(n * fx.rate, n * fx.rate < 100 ? 2 : 0);
}
$('fxInr').addEventListener('input', () => convertFrom('inr'));
$('fxUsd').addEventListener('input', () => convertFrom('usd'));
['fxInr', 'fxUsd'].forEach((id) => $(id).addEventListener('focus', (e) => e.target.select()));
$('fxQuick').innerHTML = [100, 500, 1000, 2000, 5000].map((r) => `<button type="button" data-inr="${r}">${fmtInr(r)}</button>`).join('');
$('fxQuick').addEventListener('click', (e) => {
  const b = e.target.closest('button'); if (!b) return;
  $('fxInr').value = b.dataset.inr; convertFrom('inr');
});

async function loadFx() {
  const saved = load('fx');
  if (saved) Object.assign(fx, saved.v, { builtIn: false });
  renderFx();
  // Refresh at most every 6 hours
  if (saved && Date.now() - saved.v.fetched < 6 * 3600e3) return;
  for (const [name, get] of FX_SOURCES) {
    try {
      const { rate, date } = await get();
      if (!(rate > 20 && rate < 500)) throw new Error('unexpected rate ' + rate);
      Object.assign(fx, { rate, date, source: name, fetched: Date.now(), builtIn: false });
      store('fx', { rate, date, source: name, fetched: fx.fetched });
      renderFx();
      return;
    } catch {}
  }
}
loadFx();

// ---------- Connection check ----------
const APP_VERSION = 'v10';
const CHECKS = () => [
  ['Weather', () => getJSON('https://api.open-meteo.com/v1/forecast?latitude=28.61&longitude=77.21&current=temperature_2m')],
  ['Air quality', () => getJSON('https://air-quality-api.open-meteo.com/v1/air-quality?latitude=28.61&longitude=77.21&current=us_aqi')],
  ['Address search', () => getJSON('https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&q=Agra')],
  ['Hospitals (main)', () => hospitalsFromOverpass({ lat: 28.6139, lon: 77.2090 })],
  ['Hospitals (backup)', () => hospitalsFromNominatim({ lat: 28.6139, lon: 77.2090 })],
  ...NEWS_SOURCES.map(([name, get]) => ['News: ' + name, get]),
  ...FX_SOURCES.map(([name, get]) => ['Exchange rate: ' + name, get]),
];
$('runCheck').addEventListener('click', async () => {
  const out = $('checkOut');
  const checks = CHECKS();
  $('runCheck').disabled = true;
  out.innerHTML = `<li class="muted">App ${APP_VERSION} · ${navigator.onLine ? 'phone reports online' : 'phone reports OFFLINE'} · ${matchMedia('(display-mode: standalone)').matches ? 'home-screen app' : 'browser tab'}</li>` +
    checks.map(([name], i) => `<li id="chk${i}">⏳ ${name}…</li>`).join('');
  await Promise.all(checks.map(async ([name, run], i) => {
    const t0 = performance.now();
    try { await run(); $('chk' + i).textContent = `✅ ${name}: OK (${Math.round(performance.now() - t0)} ms)`; }
    catch (e) { $('chk' + i).textContent = `❌ ${name}: ${why(e)}`; }
  }));
  $('runCheck').disabled = false;
});

// ---------- News ----------
// Headlines come from up to three sources, tried in order until one works.
const NEWS_RSS = `https://news.google.com/rss/search?q=${encodeURIComponent(NEWS_QUERY)}&hl=en-IN&gl=IN&ceid=IN:en`;
const NEWS_SOURCES = [
  ['Google News', async () => {
    const d = await getJSON('https://api.rss2json.com/v1/api.json?rss_url=' + encodeURIComponent(NEWS_RSS));
    if (d.status !== 'ok') throw new Error(d.message || 'feed error');
    return d.items.map((i) => splitTitle(i.title, i.link, Date.parse(i.pubDate.replace(' ', 'T') + 'Z')));
  }],
  ['GDELT', async () => {
    const q = '(Delhi OR Agra) (protest OR curfew OR strike OR bandh OR clashes OR "traffic advisory") sourcelang:english';
    const d = await getJSON(`https://api.gdeltproject.org/api/v2/doc/doc?query=${encodeURIComponent(q)}&mode=artlist&format=json&maxrecords=15&sort=datedesc&timespan=3d`);
    return (d.articles || []).map((a) => {
      const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(a.seendate || '');
      return { title: a.title, source: a.domain, link: a.url, time: m ? Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]) : null };
    });
  }],
  ['Google News (via proxy)', async () => {
    const ctl = new AbortController(); const timer = setTimeout(() => ctl.abort(), 15000);
    try {
      const res = await fetch('https://api.allorigins.win/raw?url=' + encodeURIComponent(NEWS_RSS), { signal: ctl.signal });
      if (!res.ok) throw new Error('HTTP ' + res.status);
      const xml = new DOMParser().parseFromString(await res.text(), 'text/xml');
      return [...xml.querySelectorAll('item')].map((it) =>
        splitTitle(it.querySelector('title')?.textContent || '', it.querySelector('link')?.textContent || '', Date.parse(it.querySelector('pubDate')?.textContent || '')));
    } finally { clearTimeout(timer); }
  }],
];
function splitTitle(title, link, time) {
  const parts = title.split(' - ');
  const source = parts.length > 1 ? parts.pop() : '';
  return { title: parts.join(' - '), source, link, time: isNaN(time) ? null : time };
}
async function loadNews() {
  const errs = [];
  for (const [name, get] of NEWS_SOURCES) {
    try {
      const items = (await get()).filter((i) => i.title && /^https?:/.test(i.link)).slice(0, 10);
      if (!items.length) throw new Error('no headlines');
      store('nw', items);
      renderNews(items, Date.now());
      return;
    } catch (e) { errs.push(name + ': ' + why(e)); }
  }
  const c = load('nw');
  if (c) renderNews(c.v, c.t);
  else $('news').innerHTML = `Headlines unavailable right now. <a href="https://news.google.com/search?q=${encodeURIComponent('Delhi Agra protest OR curfew OR strike')}&hl=en-IN&gl=IN&ceid=IN:en" target="_blank" rel="noopener">Search Google News</a><br><span class="small">(${esc(errs.join('; '))})</span>`;
}
function renderNews(items, t) {
  $('nwStamp').textContent = 'Updated ' + ago(t);
  if (!items.length) { $('news').textContent = 'No matching headlines in the last 3 days.'; return; }
  $('news').className = '';
  $('news').innerHTML = '<ul class="news">' + items.map((i) => {
    const t = i.time ?? (i.date ? Date.parse(i.date.replace(' ', 'T') + 'Z') : null);
    const whenTxt = t && !isNaN(t) ? ' · ' + ago(t) : '';
    return `<li><a href="${esc(i.link)}" target="_blank" rel="noopener">${esc(i.title)}</a><span class="src">${esc(i.source)}${whenTxt}</span></li>`;
  }).join('') + '</ul>';
}

// ---------- Start ----------
function refreshAll() { loadWeather(); loadAir(); loadHospitals(); }

updateNet();

// ---------- Clocks (India and Kansas) ----------
// Most of Kansas is on US Central time; the phone's built-in time-zone data handles daylight saving.
const CLOCKS = [['clkIndia', 'Asia/Kolkata'], ['clkKansas', 'America/Chicago']];
function updateClocks() {
  const now = new Date();
  for (const [id, timeZone] of CLOCKS) {
    $(id).textContent = new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(now);
  }
}
updateClocks();
setInterval(updateClocks, 15000);
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') updateClocks(); });
document.querySelector('.foot').insertAdjacentHTML('beforeend', `<p class="muted small">App ${APP_VERSION}</p>`);
const saved = load('loc');
if (saved) setLocation(saved.v);
loadNews();

if ('serviceWorker' in navigator) {
  addEventListener('load', async () => {
    try {
      const hadController = !!navigator.serviceWorker.controller;
      const reg = await navigator.serviceWorker.register('sw.js', { updateViaCache: 'none' });
      // When a newer version takes over, reload once so it shows straight away.
      let reloaded = false;
      navigator.serviceWorker.addEventListener('controllerchange', () => {
        if (hadController && !reloaded) { reloaded = true; location.reload(); }
      });
      // iPhones often resume home-screen apps without reloading, so check on return too.
      document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') reg.update().catch(() => {}); });
    } catch {}
  });
}
