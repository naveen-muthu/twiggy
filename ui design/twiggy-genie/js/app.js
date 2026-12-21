/* Twiggy Genie prototype. Vanilla JS, no backend. localStorage holds temporary demo data only. */
(() => {
'use strict';
const $ = (s, r = document) => r.querySelector(s), $$ = (s, r = document) => [...r.querySelectorAll(s)];
const get = (k, d) => { try { return JSON.parse(localStorage.getItem('tg_' + k)) ?? d; } catch { return d; } };
const set = (k, v) => { try { localStorage.setItem('tg_' + k, JSON.stringify(v)); } catch { /* storage unavailable */ } };
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const money = n => '$' + n.toFixed(2);
const page = document.body.dataset.page, params = new URLSearchParams(location.search);
const IDX = { login: 1, signup: 2, dashboard: 3, restaurants: 4, menu: 5, cart: 6, checkout: 7, tracking: 8, profile: 9 };

/* ---------- Clearly labelled placeholder data (not real restaurants or dishes) ---------- */
const RESTAURANTS = ['A', 'B', 'C', 'D', 'E', 'F'].map((l, i) => ({ id: l.toLowerCase(), name: `Placeholder Kitchen ${l}`, type: ['Pizza', 'Burgers', 'Bowls'][i % 3], time: `${15 + i * 5}–${25 + i * 5} min`, price: '$'.repeat(1 + i % 3) }));
const MENU = [
  { id: 'd1', name: 'Sample Dish 1', cat: 0, price: 14, diet: ['vegetarian'], all: ['gluten', 'dairy'] },
  { id: 'd2', name: 'Sample Dish 2', cat: 0, price: 16, diet: ['vegan', 'vegetarian'], all: ['nuts'] },
  { id: 'd3', name: 'Sample Dish 3', cat: 0, price: 24, diet: [], all: ['shellfish'] },
  { id: 'd4', name: 'Sample Side 1', cat: 1, price: 6, diet: ['vegan', 'vegetarian', 'gluten-free'], all: [] },
  { id: 'd5', name: 'Sample Side 2', cat: 1, price: 7, diet: ['vegetarian'], all: ['dairy', 'eggs'] },
  { id: 'd6', name: 'Sample Drink 1', cat: 2, price: 3.5, diet: ['vegan', 'vegetarian', 'gluten-free'], all: [] }
];
const CATS = ['Entrées', 'Sides', 'Drinks'];
const DIETS = ['Vegetarian', 'Vegan', 'Gluten-free', 'Halal', 'Kosher'];
const ALLERGENS = ['Gluten', 'Dairy', 'Nuts', 'Peanuts', 'Shellfish', 'Eggs', 'Soy'];
const NOTIFY = [['orders', 'Order updates', 'Delivery and status alerts'], ['recs', 'Recommendations', 'Personalised meal ideas'], ['offers', 'Offers and promotions', 'Occasional deals']];
const STEPS = ['Order confirmed', 'Preparing your food', 'Out for delivery', 'Delivered'];

/* ---------- State helpers ---------- */
const cart = () => get('cart', {}), count = () => Object.values(cart()).reduce((a, b) => a + b, 0);
const lines = () => Object.entries(cart()).map(([id, q]) => ({ ...MENU.find(m => m.id === id), q })).filter(l => l.name);
const sub = () => lines().reduce((a, l) => a + l.price * l.q, 0);
const prefs = () => ({ diet: [], allergens: [], budget: '', notify: { orders: true, recs: true, offers: false }, ...get('prefs', {}) });
const totals = tip => { const s = sub(), d = s ? 2.49 : 0, f = s ? 1.49 : 0, t = Math.round(s * 8.875) / 100, tp = Math.round(s * tip * 100) / 100; return { s, d, f, t, tp, total: s + d + f + t + tp }; };
const sumHtml = (tip = 0) => { const t = totals(tip); return `<div><span>Subtotal</span><span>${money(t.s)}</span></div><div><span>Delivery fee</span><span>${money(t.d)}</span></div><div><span>Service fee</span><span>${money(t.f)}</span></div><div><span>Estimated tax</span><span>${money(t.t)}</span></div>${tip ? `<div><span>Courier tip</span><span>${money(t.tp)}</span></div>` : ''}<div class="tot"><span>Total</span><span>${money(t.total)}</span></div>`; };
const refreshCount = () => $$('[data-cnt]').forEach(e => { e.textContent = count(); e.hidden = !count() && e.classList.contains('cnt'); });
const chips = (el, items, picked, onChange) => {
  el.innerHTML = items.map(i => `<button type="button" class="chip" aria-pressed="${picked.includes(i)}" data-v="${esc(i)}">${esc(i)}</button>`).join('');
  el.onclick = e => { const b = e.target.closest('.chip'); if (!b) return; const on = b.getAttribute('aria-pressed') !== 'true'; b.setAttribute('aria-pressed', on); onChange(b.dataset.v, on, $$('.chip[aria-pressed=true]', el).map(x => x.dataset.v)); };
};

/* ---------- Shared shell: sidebar, top bar, mobile nav ---------- */
function shell() {
  const side = $('#side'), top = $('#top'); if (!side) return;
  const NAV = [['dashboard', 'Dashboard'], ['restaurants', 'Restaurants'], ['cart', 'Cart'], ['tracking', 'My orders'], ['profile', 'Profile & settings']];
  const act = { menu: 'restaurants', checkout: 'cart' }[page] || page, u = get('user', { name: 'Guest' });
  side.innerHTML = `<div><a class="logo" href="dashboard.html"><img src="../assets/images/logo.svg" alt="" width="38" height="38"><span><b>Twiggy Genie</b><small>DINING CONCIERGE</small></span></a><nav aria-label="Main">${NAV.map(([k, l]) => `<a class="nav${k === act ? ' on' : ''}" href="${k}.html"${k === act ? ' aria-current="page"' : ''}>${l}${k === 'cart' ? '<i class="cnt" data-cnt hidden>0</i>' : ''}</a>`).join('')}</nav></div><div><div class="tip"><b>✦ Dinner with a little magic</b>Ask Genie for something you’ll love.</div><div class="me"><span class="av">${esc((u.name || 'G')[0].toUpperCase())}</span><span><b>${esc(u.name || 'Guest')}</b><a href="login.html">Sign out</a></span></div></div>`;
  top.innerHTML = `<button class="burger" aria-label="Open menu" aria-expanded="false">☰</button><div class="crumb">Workspace › <b>${esc(document.title.split(' · ')[0])}</b></div><div class="acts"><a class="btn sm" href="cart.html">Cart · <span data-cnt>0</span></a><span class="idx">0${IDX[page]} / 09</span></div>`;
  const burger = $('.burger'), toggle = o => { side.classList.toggle('open', o); burger.setAttribute('aria-expanded', o); };
  burger.onclick = () => toggle(!side.classList.contains('open'));
  document.addEventListener('keydown', e => e.key === 'Escape' && toggle(false));
  document.addEventListener('click', e => { if (side.classList.contains('open') && !side.contains(e.target) && !burger.contains(e.target)) toggle(false); });
}

/* ---------- Forms: validation, password toggle ---------- */
function validate(form) {
  let ok = true, first = null;
  $$('input,select', form).forEach(i => {
    const v = i.value.trim(); let m = '';
    if (i.required && i.type === 'checkbox' && !i.checked) m = 'Please accept to continue.';
    else if (i.required && !v && i.type !== 'checkbox') m = 'This field is required.';
    else if (i.type === 'email' && v && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) m = 'Enter a valid email address.';
    else if (i.minLength > 0 && v && v.length < i.minLength) m = `Use at least ${i.minLength} characters.`;
    else if (i.dataset.match && v !== $(i.dataset.match, form).value) m = 'Passwords do not match.';
    else if (i.type === 'number' && v && +v < +(i.min || 0)) m = 'Enter a valid amount.';
    const box = i.closest('.fld') || i.parentElement; let e = $('.err', box);
    if (!e) { e = document.createElement('p'); e.className = 'err'; e.setAttribute('role', 'alert'); box.append(e); }
    e.textContent = m; i.setAttribute('aria-invalid', !!m);
    if (m) { ok = false; first = first || i; }
  });
  if (first) first.focus();
  return ok;
}
function forms() {
  $$('[data-toggle-pw]').forEach(b => b.onclick = () => { const i = b.previousElementSibling, show = i.type === 'password'; i.type = show ? 'text' : 'password'; b.textContent = show ? 'Hide' : 'Show'; b.setAttribute('aria-pressed', show); });
  $$('[data-back]').forEach(a => a.onclick = e => { if (history.length > 1 && document.referrer.includes(location.host || '.html')) { e.preventDefault(); history.back(); } });
  $$('form[data-validate]').forEach(f => f.addEventListener('submit', e => { e.preventDefault(); if (validate(f)) f.dispatchEvent(new CustomEvent('valid')); }));
}

/* ---------- Page logic ---------- */
const pages = {
  login() {
    if (params.get('registered')) $('#regNote').hidden = false;
    $('#loginForm').addEventListener('valid', () => { const u = get('user', {}), email = $('[name=email]').value.trim(); set('user', { name: u.email === email && u.name ? u.name : email.split('@')[0], email }); location.href = 'dashboard.html'; });
  },
  signup() {
    $('#signupForm').addEventListener('valid', () => { set('user', { name: $('[name=name]').value.trim(), email: $('[name=email]').value.trim() }); location.href = 'login.html?registered=1'; });
  },
  dashboard() {
    const h = new Date().getHours(), u = get('user', {}), p = prefs();
    $('#greet').textContent = `${h < 12 ? 'Good morning' : h < 18 ? 'Good afternoon' : 'Good evening'}${u.name ? ', ' + u.name : ''}.`;
    $('#prefSummary').innerHTML = `<p class="eye">GENIE KNOWS</p><h3>Your preferences</h3><p class="sub">Diet: ${esc(p.diet.join(', ') || 'none set')} · Avoiding: ${esc(p.allergens.join(', ') || 'none set')} · Budget: ${p.budget ? money(+p.budget) + ' per dish' : 'none set'}</p><p class="fine"><a class="link" href="profile.html">Edit in Profile &amp; settings</a></p>`;
  },
  restaurants() {
    let type = 'All'; const q = $('#rsearch'), list = $('#rlist'); q.value = params.get('q') || '';
    const draw = () => {
      const t = q.value.trim().toLowerCase(), rs = RESTAURANTS.filter(r => (type === 'All' || r.type === type) && (r.name + r.type).toLowerCase().includes(t));
      list.innerHTML = rs.map(r => `<a class="pan rcard lnk" href="menu.html?r=${r.id}"><div class="art">IMAGE PLACEHOLDER</div><div class="cb"><div class="row"><b>${r.name}</b><span class="tag">Sample</span></div><span>${r.type} · ${r.price}</span><span>${r.time}</span></div></a>`).join('') || '<p class="sub">No placeholder kitchens match that search.</p>';
    };
    $('#rfilters').innerHTML = ['All', 'Pizza', 'Burgers', 'Bowls'].map(t => `<button type="button" class="chip" aria-pressed="${t === 'All'}" data-t="${t}">${t}</button>`).join('');
    $('#rfilters').onclick = e => { const b = e.target.closest('.chip'); if (!b) return; type = b.dataset.t; $$('#rfilters .chip').forEach(c => c.setAttribute('aria-pressed', c === b)); draw(); };
    q.oninput = draw; draw();
  },
  menu() {
    const r = RESTAURANTS.find(x => x.id === (params.get('r') || get('rest'))) || RESTAURANTS[0], p = prefs(); set('rest', r.id);
    $('#mName').textContent = r.name; $('#mType').textContent = `DISCOVER / ${r.type.toUpperCase()} (SAMPLE)`;
    let cat = 0; const avoid = p.allergens.map(a => a.toLowerCase());
    const draw = () => {
      $('#mTabs').innerHTML = CATS.map((c, i) => `<button type="button" class="chip" aria-pressed="${i === cat}" data-c="${i}">${c}</button>`).join('');
      $('#dishes').innerHTML = MENU.filter(m => m.cat === cat).map(m => {
        const hit = m.all.filter(a => avoid.includes(a)), over = p.budget && m.price > +p.budget;
        return `<div class="pan dish"><div class="row"><span class="tag">Sample item</span><b>${money(m.price)}</b></div><h4>${m.name}</h4><p>Placeholder description for this sample item.</p><div class="tags">${m.diet.map(d => `<span class="tag">${d}</span>`).join('')}${hit.length ? `<span class="tag g">Contains ${hit.join(', ')}</span>` : ''}${over ? '<span class="tag g">Over budget</span>' : ''}</div><div class="row"><span class="fine" style="margin:0">Contains: ${m.all.join(', ') || 'none listed'}</span><button class="btn sm p add" data-add="${m.id}">Add +</button></div></div>`;
      }).join('');
    };
    $('#mTabs').onclick = e => { const b = e.target.closest('.chip'); if (b) { cat = +b.dataset.c; draw(); } };
    $('#dishes').onclick = e => { const b = e.target.closest('[data-add]'); if (!b) return; const c = cart(); c[b.dataset.add] = (c[b.dataset.add] || 0) + 1; set('cart', c); refreshCount(); b.textContent = 'Added ✓'; setTimeout(() => b.textContent = 'Add +', 900); };
    if (avoid.length || p.budget) { const w = $('#mWarn'); w.hidden = false; w.textContent = `Your profile is applied: ${avoid.length ? 'avoiding ' + avoid.join(', ') : ''}${avoid.length && p.budget ? '; ' : ''}${p.budget ? 'budget ' + money(+p.budget) + ' per dish' : ''}.`; }
    draw();
  },
  cart() {
    const draw = () => {
      const ls = lines(); $('#cartSub').textContent = ls.length ? `${count()} item${count() > 1 ? 's' : ''} in your cart.` : 'Your cart is empty.';
      $('#cartList').innerHTML = ls.map(l => `<div class="item"><span class="thumb">SAMPLE</span><div><b>${l.name}</b><small>${money(l.price)} each</small><button class="rm" data-rm="${l.id}">Remove</button></div><span class="qty"><button data-d="-1" data-id="${l.id}" aria-label="Decrease ${l.name}">−</button><span aria-live="polite">${l.q}</span><button data-d="1" data-id="${l.id}" aria-label="Increase ${l.name}">+</button></span><span class="price">${money(l.price * l.q)}</span></div>`).join('') || '<p class="empty">Nothing here yet. <a class="link" href="restaurants.html">Browse restaurants</a></p>';
      $('#sum').innerHTML = sumHtml(); $('#toCheckout').setAttribute('aria-disabled', !ls.length); refreshCount();
    };
    $('#cartList').onclick = e => { const c = cart(), b = e.target.closest('button'); if (!b) return; if (b.dataset.rm) delete c[b.dataset.rm]; else if (b.dataset.d) { c[b.dataset.id] = (c[b.dataset.id] || 0) + +b.dataset.d; if (c[b.dataset.id] < 1) delete c[b.dataset.id]; } set('cart', c); draw(); };
    draw();
  },
  checkout() {
    if (!count()) { location.replace('cart.html'); return; }
    let tip = get('tip', 0); const TIPS = [['No tip', 0], ['10%', .1], ['15%', .15], ['20%', .2]];
    const draw = () => { $('#sum').innerHTML = `${lines().map(l => `<div><span>${l.q} × ${l.name}</span><span>${money(l.price * l.q)}</span></div>`).join('')}${sumHtml(tip)}`; $('#placeBtn').textContent = `Place order · ${money(totals(tip).total)} →`; $('#tips').innerHTML = TIPS.map(([l, v]) => `<button type="button" class="chip" aria-pressed="${v === tip}" data-t="${v}">${l}</button>`).join(''); };
    $('#tips').onclick = e => { const b = e.target.closest('.chip'); if (b) { tip = +b.dataset.t; set('tip', tip); draw(); } };
    const u = get('user', {}); $('[name=name]').value = u.name || '';
    $('#checkoutForm').addEventListener('valid', () => { set('order', { id: 'TG-' + Math.floor(10000 + Math.random() * 89999), items: lines().map(l => ({ name: l.name, q: l.q, price: l.price })), total: totals(tip).total, step: 0 }); set('cart', {}); location.href = 'tracking.html'; });
    draw();
  },
  tracking() {
    const o = get('order', null); if (!o) { $('#noOrder').hidden = false; $('#oSub').textContent = 'No active order.'; return; }
    $('#orderBox').hidden = false; $('#oId').textContent = `ORDER ${o.id} / DEMO`; $('#oSub').textContent = 'Placeholder status; nothing is really being delivered.';
    $('#oItems').innerHTML = o.items.map(i => `<div><span>${i.q} × ${i.name}</span><span>${money(i.q * i.price)}</span></div>`).join('') + `<div class="tot"><span>Total paid (demo)</span><span>${money(o.total)}</span></div>`;
    const draw = () => { $('#steps').innerHTML = STEPS.map((s, i) => `<li class="${i <= o.step ? 'd' : ''}${i === o.step ? ' c' : ''}"><i>${i <= o.step ? '✓' : i + 1}</i>${s}${i === o.step && i < 3 ? ' · current' : ''}</li>`).join(''); $('#advance').hidden = o.step >= 3; };
    $('#advance').onclick = () => { o.step = Math.min(3, o.step + 1); set('order', o); draw(); }; draw();
  },
  profile() {
    const p = prefs(), u = get('user', {}), f = $('#profileForm'); $('[name=name]').value = u.name || ''; $('[name=email]').value = u.email || ''; $('[name=budget]').value = p.budget;
    chips($('#diet'), DIETS, p.diet, (v, on, all) => p.diet = all); chips($('#allergens'), ALLERGENS, p.allergens, (v, on, all) => p.allergens = all);
    $('#notify').innerHTML = NOTIFY.map(([k, t, d]) => `<div class="setting"><div><b>${t}</b><small>${d}</small></div><button type="button" class="tg" role="switch" aria-checked="${!!p.notify[k]}" aria-label="${t}" data-k="${k}"></button></div>`).join('');
    $('#notify').onclick = e => { const b = e.target.closest('.tg'); if (b) { p.notify[b.dataset.k] = !p.notify[b.dataset.k]; b.setAttribute('aria-checked', p.notify[b.dataset.k]); } };
    f.addEventListener('valid', () => { p.budget = $('[name=budget]').value.trim(); set('prefs', p); set('user', { name: $('[name=name]').value.trim(), email: $('[name=email]').value.trim() }); $('#saved').hidden = false; shell(); });
  }
};

shell(); forms(); refreshCount();
if (pages[page]) pages[page]();
})();
