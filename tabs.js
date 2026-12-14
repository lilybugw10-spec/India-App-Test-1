'use strict';
// Bottom tab bar with an SOS button in the middle.
(() => {
  const homes = {
    'sec-location': 'today', 'sec-weather': 'today', 'sec-air': 'today',
    'sec-hospitals': 'hosp', 'sec-money': 'money', 'sec-phrases': 'phr', 'sec-hotel': 'hotel', 'sec-news': 'news',
  };
  for (const [id, tab] of Object.entries(homes)) document.getElementById(id).dataset.tab = tab;

  const bar = document.createElement('nav');
  bar.className = 'tabbar';
  bar.setAttribute('aria-label', 'Sections');
  bar.innerHTML = `
    <button data-go="today"><span class="ic">🏠</span>Today</button>
    <button data-go="hosp"><span class="ic">🏥</span>Hospitals</button>
    <button data-go="money"><span class="ic ic-rupee" aria-hidden="true">₹</span>Money</button>
    <button class="sos" aria-label="Emergency numbers"><span class="ring">SOS</span></button>
    <button data-go="phr"><span class="ic">🗣️</span>Phrases</button>
    <button data-go="hotel"><span class="ic">🏨</span>Hotel</button>
    <button data-go="news"><span class="ic">📰</span>News</button>`;
  document.body.appendChild(bar);

  function go(tab) {
    document.body.className = 'tab-' + tab;
    bar.querySelectorAll('[data-go]').forEach((b) => {
      const on = b.dataset.go === tab;
      b.classList.toggle('on', on);
      b.setAttribute('aria-current', on ? 'page' : 'false');
    });
    scrollTo(0, 0);
  }

  // SOS sheet holds the emergency numbers
  const back = document.createElement('div');
  back.className = 'sheetBack';
  back.hidden = true;
  back.innerHTML = '<div class="sheet" role="dialog" aria-modal="true" aria-label="Emergency numbers"><div class="grab"></div></div>';
  const sheet = back.querySelector('.sheet');
  sheet.appendChild(document.getElementById('sec-emergency'));
  const close = document.createElement('button');
  close.className = 'closeSheet';
  close.textContent = 'Close';
  sheet.appendChild(close);
  document.body.appendChild(back);

  const openSOS = () => { back.hidden = false; };
  const closeSOS = () => { back.hidden = true; };
  bar.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.classList.contains('sos')) openSOS(); else go(b.dataset.go);
  });
  close.addEventListener('click', closeSOS);
  back.addEventListener('click', (e) => { if (e.target === back) closeSOS(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSOS(); });

  go('today');
})();
