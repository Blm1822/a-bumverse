const homeView = document.getElementById('home-view');
const resultsEl = document.getElementById('results');
const artistEl = document.getElementById('artist');
const albumEl = document.getElementById('album');
const profilePageEl = document.getElementById('profile-page');
const decadeEl = document.getElementById('decade');
const genreEl = document.getElementById('genre');
const artistsPageEl = document.getElementById('artists-page');
const recentPageEl = document.getElementById('recent-page');
const trendingPageEl = document.getElementById('trending-page');
const topRatedPageEl = document.getElementById('top-rated-page');
const onThisDayPageEl = document.getElementById('on-this-day-page');
const inMemoriamPageEl = document.getElementById('in-memoriam-page');
const posterPageEl = document.getElementById('poster-page');
const myAlbumsPageEl = document.getElementById('my-albums-page');
const peoplePageEl = document.getElementById('people-page');
const navArtists = document.getElementById('nav-artists');
const navRecent = document.getElementById('nav-recent');
const navTrending = document.getElementById('nav-trending');
const navTopRated = document.getElementById('nav-top-rated');
const navOnThisDay = document.getElementById('nav-on-this-day');
const navInMemoriam = document.getElementById('nav-in-memoriam');
const form = document.getElementById('search-form');
const input = document.getElementById('search-input');
const statsEl = document.getElementById('stats');
const homeLink = document.getElementById('home-link');
const artistsGrid = document.getElementById('artists-grid');
const recentGrid = document.getElementById('recent-grid');
const suggestDropdown = document.getElementById('suggest-dropdown');
const authNavEl = document.getElementById('auth-nav');
const authModalOverlay = document.getElementById('auth-modal-overlay');
const authModalBody = document.getElementById('auth-modal-body');
const authModalClose = document.getElementById('auth-modal-close');

// Fired once at load, awaited inside renderArtist() so even the first artist
// page view (not just later ones) gets the affiliate tag if one's set.
const configPromise = fetch('/api/config').then((r) => r.json()).catch(() => ({}));

// --- Accounts: sign-in state lives in a cookie session (server.js), this is
// just the client-side mirror of it so the UI (nav, rating widgets) knows
// whether to show "sign in" or the signed-in view. ---

let currentUser = null;

// Fired once at load (same pattern as configPromise above), and awaited
// anywhere an initial render needs to know sign-in state before it can
// decide what to show (e.g. the rate widget, or a profile page's "is this
// your own profile" check) - without awaiting this, that render can win a
// race against this fetch on a fresh page load/reload and wrongly render as
// signed-out for a signed-in visitor. Post-login/logout state changes still
// just set currentUser directly and re-render, no re-fetch needed.
const currentUserPromise = fetch('/api/auth/me')
  .then((r) => r.json())
  .catch(() => null)
  .then((data) => {
    currentUser = data;
    renderAuthNav();
    return data;
  });

function renderAuthNav() {
  if (currentUser && currentUser.username) {
    authNavEl.innerHTML = `
      <a href="/my-albums" class="auth-link" id="my-albums-link">My Albums</a>
      <a href="/user/${encodeURIComponent(currentUser.username)}" class="auth-username-link" id="auth-profile-link">${escapeHtml(currentUser.username)}</a>
      <button type="button" class="auth-link" id="auth-signout-btn">Sign out</button>
    `;
    for (const id of ['my-albums-link', 'auth-profile-link']) {
      document.getElementById(id).addEventListener('click', (e) => {
        e.preventDefault();
        navigate(e.currentTarget.getAttribute('href'));
      });
    }
    document.getElementById('auth-signout-btn').addEventListener('click', async () => {
      await fetch('/api/auth/logout', { method: 'POST' });
      currentUser = null;
      renderAuthNav();
      route();
    });
  } else {
    authNavEl.innerHTML = '<button type="button" class="auth-link" id="auth-signin-btn">Sign in</button>';
    document.getElementById('auth-signin-btn').addEventListener('click', () => openAuthModal('login'));
  }
}

function closeAuthModal() {
  authModalOverlay.classList.add('hidden');
  authModalBody.innerHTML = '';
}

// Generic modal opener - openAuthModal(mode) is the common case (sign in/up),
// but the recovery-code display step and the reset-password form also need
// the same overlay/close plumbing without going through renderAuthForm.
function showModal(renderFn) {
  renderFn();
  authModalOverlay.classList.remove('hidden');
}

function openAuthModal(mode) {
  showModal(() => renderAuthForm(mode));
}

// Shown once right after signup, and again after a successful reset/
// regenerate (each of those rotates the code, so the old one on screen
// stops working the moment a new one is issued) - this is the only time the
// raw code is ever visible, since only its hash is stored.
function renderRecoveryCodeStep(code, { message, continueLabel, onContinue }) {
  authModalBody.innerHTML = `
    <h2>Save your recovery code</h2>
    <p class="auth-recovery-hint">${escapeHtml(message)}</p>
    <div class="recovery-code">${escapeHtml(code)}</div>
    <button type="button" class="auth-link" id="recovery-copy-btn">Copy code</button>
    <div class="recovery-continue-wrap">
      <button type="button" class="auth-submit" id="recovery-continue-btn">${escapeHtml(continueLabel)}</button>
    </div>
  `;
  document.getElementById('recovery-copy-btn').addEventListener('click', async (e) => {
    try {
      await navigator.clipboard.writeText(code);
      const btn = e.currentTarget;
      const original = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = original; }, 1500);
    } catch {
      // Clipboard API unavailable - the code is still selectable/visible to copy by hand.
    }
  });
  document.getElementById('recovery-continue-btn').addEventListener('click', onContinue);
}

function renderResetForm() {
  authModalBody.innerHTML = `
    <h2>Reset your password</h2>
    <form id="reset-form">
      <label class="auth-label">Username
        <input type="text" id="reset-username" autocomplete="username" required />
      </label>
      <label class="auth-label">Recovery code
        <input type="text" id="reset-code" placeholder="XXXXX-XXXXX-XXXXX-XXXXX" required />
      </label>
      <label class="auth-label">New password
        <input type="password" id="reset-password" autocomplete="new-password" required />
      </label>
      <p class="auth-error hidden" id="auth-error"></p>
      <button type="submit" class="auth-submit">Reset password</button>
    </form>
    <button type="button" class="auth-switch" id="auth-back-to-login-btn">Back to sign in</button>
  `;
  document.getElementById('auth-back-to-login-btn').addEventListener('click', () => renderAuthForm('login'));
  document.getElementById('reset-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('reset-username').value.trim();
    const recoveryCode = document.getElementById('reset-code').value.trim();
    const newPassword = document.getElementById('reset-password').value;
    const errorEl = document.getElementById('auth-error');
    errorEl.classList.add('hidden');
    try {
      const res = await fetch('/api/auth/reset-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, recoveryCode, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'Could not reset your password.';
        errorEl.classList.remove('hidden');
        return;
      }
      renderRecoveryCodeStep(data.recoveryCode, {
        message: 'Your password was reset and every other signed-in session was signed out. Your recovery code was refreshed too - the old one no longer works. Save this new one somewhere safe.',
        continueLabel: 'Continue to sign in',
        onContinue: () => renderAuthForm('login'),
      });
    } catch {
      errorEl.textContent = 'Network error - try again.';
      errorEl.classList.remove('hidden');
    }
  });
}

// Opened from the signed-in visitor's own profile page - proves identity
// with the current password rather than a recovery code, unlike
// renderResetForm above (that one's for when you're locked out entirely).
function renderChangePasswordForm() {
  authModalBody.innerHTML = `
    <h2>Change password</h2>
    <form id="change-password-form">
      <label class="auth-label">Current password
        <input type="password" id="cp-current" autocomplete="current-password" required />
      </label>
      <label class="auth-label">New password
        <input type="password" id="cp-new" autocomplete="new-password" required />
      </label>
      <p class="auth-error hidden" id="auth-error"></p>
      <button type="submit" class="auth-submit">Change password</button>
    </form>
  `;
  document.getElementById('change-password-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const currentPassword = document.getElementById('cp-current').value;
    const newPassword = document.getElementById('cp-new').value;
    const errorEl = document.getElementById('auth-error');
    errorEl.classList.add('hidden');
    try {
      const res = await fetch('/api/auth/change-password', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'Could not change your password.';
        errorEl.classList.remove('hidden');
        return;
      }
      authModalBody.innerHTML = `
        <h2>Password changed</h2>
        <p class="auth-recovery-hint">Your password was updated, and every other signed-in session was signed out - this one stays signed in.</p>
        <div class="recovery-continue-wrap">
          <button type="button" class="auth-submit" id="cp-done-btn">Done</button>
        </div>
      `;
      document.getElementById('cp-done-btn').addEventListener('click', closeAuthModal);
    } catch {
      errorEl.textContent = 'Network error - try again.';
      errorEl.classList.remove('hidden');
    }
  });
}

function renderAuthForm(mode) {
  const isLogin = mode === 'login';
  authModalBody.innerHTML = `
    <h2>${isLogin ? 'Sign in' : 'Create an account'}</h2>
    <form id="auth-form">
      <label class="auth-label">Username
        <input type="text" id="auth-username" autocomplete="username" required />
      </label>
      <label class="auth-label">Password
        <input type="password" id="auth-password" autocomplete="${isLogin ? 'current-password' : 'new-password'}" required />
      </label>
      <p class="auth-error hidden" id="auth-error"></p>
      <button type="submit" class="auth-submit">${isLogin ? 'Sign in' : 'Create account'}</button>
    </form>
    ${isLogin ? '<button type="button" class="auth-switch" id="auth-forgot-btn">Forgot password?</button>' : ''}
    <button type="button" class="auth-switch" id="auth-switch-btn">${isLogin ? 'Need an account? Sign up' : 'Already have an account? Sign in'}</button>
  `;
  if (isLogin) {
    document.getElementById('auth-forgot-btn').addEventListener('click', () => renderResetForm());
  }
  document.getElementById('auth-switch-btn').addEventListener('click', () => renderAuthForm(isLogin ? 'signup' : 'login'));
  document.getElementById('auth-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const username = document.getElementById('auth-username').value.trim();
    const password = document.getElementById('auth-password').value;
    const errorEl = document.getElementById('auth-error');
    errorEl.classList.add('hidden');
    try {
      const res = await fetch(`/api/auth/${isLogin ? 'login' : 'signup'}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password }),
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'Something went wrong.';
        errorEl.classList.remove('hidden');
        return;
      }
      currentUser = { id: data.id, username: data.username };
      renderAuthNav();
      if (!isLogin && data.recoveryCode) {
        renderRecoveryCodeStep(data.recoveryCode, {
          message: "This code is the only way back into your account if you forget your password - we can't recover it for you, so save it somewhere safe now.",
          continueLabel: "I've saved it - continue",
          onContinue: () => { closeAuthModal(); route(); },
        });
      } else {
        closeAuthModal();
        route();
      }
    } catch {
      errorEl.textContent = 'Network error - try again.';
      errorEl.classList.remove('hidden');
    }
  });
}

authModalClose.addEventListener('click', closeAuthModal);
authModalOverlay.addEventListener('click', (e) => {
  if (e.target === authModalOverlay) closeAuthModal();
});

function merchLink(artistName, amazonAssociateTag) {
  const q = encodeURIComponent(`${artistName} merch`);
  const tag = amazonAssociateTag ? `&tag=${encodeURIComponent(amazonAssociateTag)}` : '';
  return `https://www.amazon.com/s?k=${q}${tag}`;
}

// Search links, not deep links - we have no API access/credentials for any
// of these services, so this is "good enough, zero setup" the same way the
// merch link is a plain Amazon search rather than a matched product page.
function listenLinks(artistName, albumTitle) {
  const q = encodeURIComponent(`${artistName} ${albumTitle}`);
  return [
    { name: 'Spotify', url: `https://open.spotify.com/search/${q}` },
    { name: 'Apple Music', url: `https://music.apple.com/us/search?term=${q}` },
    { name: 'YouTube Music', url: `https://music.youtube.com/search?q=${q}` },
  ];
}

// SeatGeek search - not a real ticket marketplace of our own (no
// tickets ever change hands here), same "search link, no API key"
// approach as merchLink/listenLinks. SeatGeek runs a real affiliate
// program, so this is a genuine future revenue path once there's an
// account behind it, same story as Amazon Associates.
function ticketsLink(artistName) {
  return `https://seatgeek.com/search?search=${encodeURIComponent(artistName)}`;
}

// Shared by album/artist pages. Scoped to a class + container query (not a
// global id) since a hidden previously-rendered page's old DOM can still be
// sitting around (showOnly() hides views, it doesn't remove their content),
// and a bare getElementById could silently grab the wrong page's button.
function shareLinksHtml(shareText) {
  const tweetUrl = `https://twitter.com/intent/tweet?text=${encodeURIComponent(shareText)}&url=${encodeURIComponent(window.location.href)}`;
  return `
    <div class="share-links">
      <a href="${tweetUrl}" class="share-link" target="_blank" rel="noopener">Share on X</a>
      <button type="button" class="share-link copy-link-btn">Copy link</button>
    </div>
  `;
}

function wireShareLinks(container) {
  const btn = container.querySelector('.copy-link-btn');
  if (!btn) return;
  btn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(window.location.href);
      const original = btn.textContent;
      btn.textContent = 'Copied!';
      setTimeout(() => { btn.textContent = original; }, 1500);
    } catch {
      // Clipboard API unavailable (unusual, but non-fatal) - link is still
      // shareable manually from the address bar either way.
    }
  });
}

function fmtLength(ms) {
  if (!ms) return '';
  const totalSec = Math.round(ms / 1000);
  const m = Math.floor(totalSec / 60);
  const s = String(totalSec % 60).padStart(2, '0');
  return `${m}:${s}`;
}

// Players and singers first, then producers, then engineers and mixers.
function byCreditOrder(list) {
  const rank = (r) => (/engineer|mix|master|record|edit|program/i.test(r || '') ? 2 : /produc/i.test(r || '') ? 1 : 0);
  return [...(list || [])].sort((a, b) => rank(a.role) - rank(b.role));
}

function creditTags(list, limit = 0) {
  if (!list || !list.length) return '<span class="empty">—</span>';
  if (limit && list.length > limit + 1) {
    return `${creditTags(list.slice(0, limit))}<details class="more-credits"><summary>+${list.length - limit} more</summary>${creditTags(list.slice(limit))}</details>`;
  }
  return list
    .map((c) => {
      const name = c.mbid
        ? `<a href="/artist/${c.mbid}" class="artist-link" data-id="${c.mbid}">${escapeHtml(c.name)}</a>`
        : `<a href="/name/${encodeURIComponent(c.name)}" class="name-link">${escapeHtml(c.name)}</a>`;
      return `<span class="credit-tag">${name} <span class="role">(${escapeHtml(c.role || '')})</span></span>`;
    })
    .join('');
}

// Credits first: who produced, wrote and played on the album, grouped by what they did
// (data.creditSummary comes from credits.js on the server, the same grouping the page's
// server-rendered HTML and meta description use).
function creditSummaryHtml(groups, title) {
  if (!groups || !groups.length) return '';
  const person = (p) => {
    const name = p.mbid
      ? `<a href="/artist/${p.mbid}" class="artist-link" data-id="${p.mbid}">${escapeHtml(p.name)}</a>`
      : `<a href="/name/${encodeURIComponent(p.name)}" class="name-link">${escapeHtml(p.name)}</a>`;
    const roles = p.roles && p.roles.length ? `<span class="role">${escapeHtml(p.roles.join(', '))}</span>` : '';
    const where = p.allTracks ? '<span class="tracks">all tracks</span>'
      : p.tracks > 1 ? `<span class="tracks">${p.tracks} tracks</span>` : '';
    return `<li>${name}${roles}${where}</li>`;
  };
  const MAX = 12;
  const block = (g) => {
    const more = g.people.length - MAX;
    return `<div class="credit-group"><h3>${escapeHtml(g.label)}</h3><ul>${g.people.slice(0, MAX).map(person).join('')}</ul>
      ${more > 0 ? `<button type="button" class="credit-more" data-group="${escapeHtml(g.key)}">+ ${more} more</button>` : ''}</div>`;
  };
  return `<section class="credit-summary">
      <h2 class="section-title">${escapeHtml(title)} credits</h2>
      <div class="credit-groups">${groups.map(block).join('')}</div>
    </section>`;
}

// One role's credits, IMDb filmography style: year, album, artist, what they did.
function renderCreditTable(el, group, limit = 60) {
  if (!el || !group) return;
  const row = (it) => `<tr>
      <td class="yr">${it.date ? escapeHtml(String(it.date).slice(0, 4)) : '—'}</td>
      <td><a href="/album/${it.id}" class="album-link">${escapeHtml(it.title || '')}</a>${it.type && it.type !== 'Album' ? ` <span class="rg-type">${escapeHtml(it.type)}</span>` : ''}${it.by ? `<div class="by">${escapeHtml(it.by)}</div>` : ''}</td>
      <td>${escapeHtml((it.roles || []).join(', '))}${(it.songs || []).length ? `<div class="songs">${it.songs.map((x) => escapeHtml(x)).join(' · ')}${it.songCount > it.songs.length ? ` +${it.songCount - it.songs.length} more` : ''}</div>` : ''}</td>
    </tr>`;
  const items = group.items || [];
  el.innerHTML = `<div class="table-scroll"><table class="tracks person-credits">
      <thead><tr><th>Year</th><th>Album</th><th>${group.key === 'songwriter' ? 'Songs' : 'Role'}</th></tr></thead>
      <tbody>${items.slice(0, limit).map(row).join('')}</tbody></table></div>
    ${items.length > limit ? `<div class="load-more-wrap"><button type="button" class="load-more-btn" id="credit-more">Show all ${items.length}</button></div>` : ''}`;
  for (const link of el.querySelectorAll('.album-link')) {
    link.addEventListener('click', (e) => { e.preventDefault(); track('credit_click', link.textContent.trim()); navigate(link.getAttribute('href')); });
  }
  const more = el.querySelector('#credit-more');
  if (more) more.addEventListener('click', () => renderCreditTable(el, group, Infinity));
}

// Every song a person is credited on: year, song (album · artist), what they did.
// The filter box narrows by song, album, artist or instrument ("guitar solo").
function renderSongTable(el, songs, limit = 60, q = '') {
  if (!el) return;
  const needle = q.trim().toLowerCase();
  const list = needle
    ? songs.filter((x) => `${x.song} ${x.album} ${x.by} ${x.roles.join(' ')}`.toLowerCase().includes(needle))
    : songs;
  const row = (x) => `<tr>
      <td class="yr">${x.date ? escapeHtml(String(x.date).slice(0, 4)) : '—'}</td>
      <td><strong class="song-title">${escapeHtml(x.song)}</strong><div class="by"><a href="/album/${x.albumId}" class="album-link">${escapeHtml(x.album)}</a>${x.by ? ` · ${escapeHtml(x.by)}` : ''}${x.alsoOn ? ` <span class="also-on">+${x.alsoOn} more release${x.alsoOn === 1 ? '' : 's'}</span>` : ''}</div></td>
      <td>${escapeHtml(x.roles.join(', '))}</td>
    </tr>`;
  el.innerHTML = `${songs.length > 12 ? `<input type="search" class="song-filter" placeholder="Filter ${songs.length} songs by song, album, artist or instrument" value="${escapeHtml(q)}" />` : ''}
    <div class="table-scroll"><table class="tracks person-credits song-credits">
      <thead><tr><th>Year</th><th>Song</th><th>Role</th></tr></thead>
      <tbody>${list.slice(0, limit).map(row).join('') || '<tr><td colspan="3" class="empty">No songs match.</td></tr>'}</tbody></table></div>
    ${list.length > limit ? `<div class="load-more-wrap"><button type="button" class="load-more-btn" id="song-more">Show all ${list.length}</button></div>` : ''}`;
  for (const link of el.querySelectorAll('.album-link')) {
    link.addEventListener('click', (e) => { e.preventDefault(); track('credit_click', link.textContent.trim()); navigate(link.getAttribute('href')); });
  }
  const more = el.querySelector('#song-more');
  if (more) more.addEventListener('click', () => renderSongTable(el, songs, Infinity, q));
  const box = el.querySelector('.song-filter');
  if (box) {
    let t;
    box.addEventListener('input', () => {
      clearTimeout(t);
      t = setTimeout(() => {
        renderSongTable(el, songs, limit, box.value);
        const nb = el.querySelector('.song-filter');
        nb.focus();
        nb.setSelectionRange(nb.value.length, nb.value.length);
      }, 150);
    });
  }
}

function wireCreditMore(container, groups) {
  for (const btn of container.querySelectorAll('.credit-more')) {
    btn.addEventListener('click', () => {
      const g = groups.find((x) => x.key === btn.dataset.group);
      if (!g) return;
      const ul = btn.previousElementSibling;
      const tmp = document.createElement('div');
      tmp.innerHTML = creditSummaryHtml([{ ...g, people: g.people.slice(12) }], '');
      for (const li of tmp.querySelectorAll('li')) ul.appendChild(li);
      btn.remove();
      for (const link of ul.querySelectorAll('.artist-link')) {
        link.addEventListener('click', (e) => { e.preventDefault(); navigate(link.getAttribute('href')); });
      }
    });
  }
}

function escapeHtml(str) {
  return String(str).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

function setTitle(t) {
  document.title = t ? `${t} — Albumverse` : 'Albumverse';
}

function allViews() {
  return [homeView, resultsEl, artistEl, albumEl, decadeEl, genreEl, artistsPageEl, recentPageEl, trendingPageEl, topRatedPageEl, onThisDayPageEl, inMemoriamPageEl, posterPageEl, myAlbumsPageEl, profilePageEl, peoplePageEl];
}

function showOnly(el) {
  for (const v of allViews()) v.classList.toggle('hidden', v !== el);
}

// --- Routing: every view gets a real, bookmarkable/shareable URL, and the
// browser's own back/forward buttons work via popstate. ---

function navigate(path) {
  history.pushState({}, '', path);
  route();
}

function route() {
  const parts = location.pathname.split('/').filter(Boolean);
  navArtists.classList.toggle('active', parts[0] === 'artists');
  navRecent.classList.toggle('active', parts[0] === 'recent');
  navTrending.classList.toggle('active', parts[0] === 'trending');
  navTopRated.classList.toggle('active', parts[0] === 'top-rated');
  navOnThisDay.classList.toggle('active', parts[0] === 'on-this-day');
  navInMemoriam.classList.toggle('active', parts[0] === 'in-memoriam');
  document.body.classList.toggle('is-home', !parts.length && !location.search);
  const role = new URLSearchParams(location.search).get('role');
  for (const [id, on] of [['nav-people', parts[0] === 'people' && !role], ['nav-producers', role === 'producer'],
    ['nav-songwriters', role === 'songwriter'], ['nav-musicians', role === 'performer'],
    ['nav-albums', parts[0] === 'recent'], ['nav-otd-top', parts[0] === 'on-this-day']]) {
    document.getElementById(id)?.classList.toggle('active', on);
  }
  if (parts[0] === 'album' && parts[1]) return renderAlbum(parts[1]);
  if (parts[0] === 'artist' && parts[1]) return renderArtist(parts[1]);
  if (parts[0] === 'user' && parts[1]) return renderProfilePage(parts[1]);
  if (parts[0] === 'decade' && parts[1]) return renderDecade(parts[1]);
  if (parts[0] === 'genre') {
    const g = new URLSearchParams(location.search).get('name');
    if (g) return renderGenre(g);
  }
  if (parts[0] === 'artists' && !parts[1]) return renderArtistsPage();
  if (parts[0] === 'recent' && !parts[1]) return renderRecentPage();
  if (parts[0] === 'trending' && !parts[1]) return renderTrendingPage();
  if (parts[0] === 'top-rated' && !parts[1]) return renderTopRatedPage();
  if (parts[0] === 'on-this-day' && !parts[1]) return renderOnThisDayPage();
  if (parts[0] === 'in-memoriam' && !parts[1]) return renderInMemoriamPage();
  if (parts[0] === 'poster' && !parts[1]) return renderPosterPage(new URLSearchParams(location.search).get('artist'));
  if (parts[0] === 'my-albums' && !parts[1]) return renderMyAlbumsPage();
  if (parts[0] === 'people' && !parts[1]) return renderPeoplePage(new URLSearchParams(location.search).get('role'));
  const q = new URLSearchParams(location.search).get('q');
  if (q) {
    input.value = q;
    return renderSearch(q);
  }
  return renderHome();
}

window.addEventListener('popstate', route);

async function loadStats() {
  try {
    const res = await fetch('/api/stats');
    const s = await res.json();
    statsEl.textContent = `${s.artists.toLocaleString()} artists · ${s.albums.toLocaleString()} albums · ${s.tracks.toLocaleString()} tracks in the database`;
  } catch {
    statsEl.textContent = '';
  }
}

function hashHue(str) {
  let h = 0;
  for (let i = 0; i < (str || '').length; i++) h = (h * 31 + str.charCodeAt(i)) >>> 0;
  return h % 360;
}

// badgeHtml (e.g. a rating pill) is re-appended after showPlaceholder's own
// wrap.innerHTML reset, so a broken cover-art URL discovered after the fact
// (the error event fires async, once the badge may already be in the DOM)
// never silently wipes it out.
function posterWrap(imgUrl, label, badgeHtml) {
  const wrap = document.createElement('div');
  wrap.className = 'card-img-wrap';

  function showPlaceholder() {
    const hue = hashHue(label);
    wrap.innerHTML = '';
    wrap.style.background = `linear-gradient(135deg, hsl(${hue}, 55%, 28%), hsl(${(hue + 40) % 360}, 55%, 16%))`;
    const initial = document.createElement('div');
    initial.className = 'card-placeholder';
    initial.textContent = (label || '?').trim().charAt(0).toUpperCase();
    wrap.appendChild(initial);
    if (badgeHtml) wrap.insertAdjacentHTML('beforeend', badgeHtml);
  }

  if (imgUrl) {
    const img = document.createElement('img');
    img.loading = 'lazy';
    img.alt = '';
    img.addEventListener('error', showPlaceholder);
    img.src = imgUrl;
    wrap.appendChild(img);
    if (badgeHtml) wrap.insertAdjacentHTML('beforeend', badgeHtml);
  } else {
    showPlaceholder();
  }
  return wrap;
}

function ratingBadgeHtml(r) {
  if (!r || !r.ratingCount) return '';
  return `<div class="card-rating-badge"><span class="star">&#9733;</span>${escapeHtml(String(r.avgRating))}</div>`;
}

function albumCard(r) {
  const card = document.createElement('div');
  card.className = 'card';
  card.appendChild(posterWrap(r.coverArtUrl, r.title, ratingBadgeHtml(r)));
  const body = document.createElement('div');
  body.className = 'card-body';
  body.innerHTML = `
    <div class="title">${escapeHtml(r.title)}</div>
    <div class="meta">${escapeHtml(r.artist || '')} · ${escapeHtml(r.type || '')}${r.date ? ' · ' + escapeHtml(r.date.slice(0, 4)) : ''}</div>
  `;
  card.appendChild(body);
  card.addEventListener('click', () => navigate(`/album/${r.id}`));
  return card;
}

function artistCard(a) {
  const card = document.createElement('div');
  card.className = 'card';
  card.appendChild(posterWrap(a.coverArtUrl, a.name));
  const body = document.createElement('div');
  body.className = 'card-body';
  body.innerHTML = `
    <div class="title">${escapeHtml(a.name)}</div>
    <div class="meta">${a.albumCount} album${a.albumCount === 1 ? '' : 's'}${a.disambiguation ? ' · ' + escapeHtml(a.disambiguation) : ''}</div>
  `;
  card.appendChild(body);
  card.addEventListener('click', () => navigate(`/artist/${a.id}`));
  return card;
}

// Both bornDate/diedDate can be any MusicBrainz precision (year, year-month,
// or full date) - only the year is meaningful for a card, so just take the
// first 4 characters rather than trying to parse/reformat a partial date.
function lifespanLabel(a) {
  const born = a.bornDate ? a.bornDate.slice(0, 4) : '?';
  const died = a.diedDate ? a.diedDate.slice(0, 4) : '';
  return died ? `${born}–${died}` : born;
}

// Same card shape as artistCard, but with life-span years instead of an
// album count - a numbered "rank" treatment (like the chart pages use)
// would read as tasteless for a memorial list, so this stays a plain grid.
function memoriamCard(a) {
  const card = document.createElement('div');
  card.className = 'card';
  card.appendChild(posterWrap(a.imageUrl, a.name));
  const body = document.createElement('div');
  body.className = 'card-body';
  body.innerHTML = `
    <div class="title">${escapeHtml(a.name)}</div>
    <div class="meta">${escapeHtml(lifespanLabel(a))}${a.disambiguation ? ' · ' + escapeHtml(a.disambiguation) : ''}</div>
  `;
  card.appendChild(body);
  card.addEventListener('click', () => navigate(`/artist/${a.id}`));
  return card;
}

async function loadHero() {
  const heroEl = document.getElementById('hero');
  try {
    const res = await fetch('/api/featured');
    const data = await res.json();
    if (!data || !data.id) {
      heroEl.classList.add('hidden');
      return;
    }
    heroEl.classList.remove('hidden');
    heroEl.style.setProperty('--backdrop', data.imageUrl ? `url("${data.imageUrl}")` : 'none');
    heroEl.innerHTML = `
      <div class="hero-art">${data.imageUrl ? `<img src="${data.imageUrl}" alt="" onerror="this.parentElement.style.visibility='hidden'" />` : ''}</div>
      <div class="hero-body">
        <div class="hero-eyebrow">Featured artist</div>
        <h1>${escapeHtml(data.name)}</h1>
        <div class="hero-meta">${data.disambiguation ? escapeHtml(data.disambiguation) : 'Browse the discography'}</div>
        <button class="hero-cta" type="button">View discography &rarr;</button>
      </div>
    `;
    heroEl.onclick = () => navigate(`/artist/${data.id}`);
  } catch {
    heroEl.classList.add('hidden');
  }
}

async function loadTrending() {
  const section = document.getElementById('trending-section');
  const rail = document.getElementById('trending-rail');
  try {
    const res = await fetch('/api/trending');
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    rail.innerHTML = '';
    items.forEach((t, i) => {
      const pill = document.createElement('button');
      pill.type = 'button';
      pill.className = 'trend-pill';
      pill.innerHTML = `<span class="trend-pill-rank">${i + 1}</span>${escapeHtml(t.query)}`;
      pill.addEventListener('click', () => navigate(`/search?q=${encodeURIComponent(t.query)}`));
      rail.appendChild(pill);
    });
  } catch {
    section.classList.add('hidden');
  }
}

async function loadOnThisDay() {
  const section = document.getElementById('on-this-day-section');
  const rail = document.getElementById('on-this-day-rail');
  const titleEl = document.getElementById('on-this-day-title');
  try {
    const res = await fetch('/api/on-this-day');
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    titleEl.textContent = `On this day: ${data.label}`;
    rail.innerHTML = '';
    for (const al of items) rail.appendChild(albumCard(al));
  } catch {
    section.classList.add('hidden');
  }
}

async function loadInMemoriam() {
  const section = document.getElementById('in-memoriam-section');
  const rail = document.getElementById('in-memoriam-rail');
  try {
    const res = await fetch('/api/in-memoriam');
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    rail.innerHTML = '';
    for (const a of items) rail.appendChild(memoriamCard(a));
  } catch {
    section.classList.add('hidden');
  }
}

function updateBrowseSelectSectionVisibility() {
  const anyVisible = !document.getElementById('decades-section').classList.contains('hidden')
    || !document.getElementById('genres-section').classList.contains('hidden');
  document.getElementById('browse-select-section').classList.toggle('hidden', !anyVisible);
}

// Same gradient-tile treatment as browseTilesHtml() below, but decades get a
// steady hue ramp across the grid (oldest = coolest) instead of a per-label
// hash - a handful of adjacent decades hashed independently tends to land on
// near-identical hues too often to read as "browse", where genres (many more
// of them, order doesn't mean anything) don't have that problem.
function decadeTilesHtml(items) {
  return items
    .map((d, i) => {
      const hue = Math.round((i / Math.max(1, items.length - 1)) * 280);
      return `
        <button type="button" class="browse-tile" data-value="${d.decade}"
          style="background: linear-gradient(135deg, hsl(${hue}, 60%, 34%), hsl(${(hue + 35) % 360}, 60%, 18%))">
          <span class="browse-tile-label">${d.decade}s</span>
          <span class="browse-tile-count">${d.n} album${d.n === 1 ? '' : 's'}</span>
        </button>`;
    })
    .join('');
}

async function loadDecades() {
  const group = document.getElementById('decades-section');
  const tiles = document.getElementById('decades-tiles');
  try {
    const res = await fetch('/api/decades');
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      group.classList.add('hidden');
      updateBrowseSelectSectionVisibility();
      return;
    }
    group.classList.remove('hidden');
    updateBrowseSelectSectionVisibility();
    tiles.innerHTML = decadeTilesHtml(items);
  } catch {
    group.classList.add('hidden');
    updateBrowseSelectSectionVisibility();
  }
}

async function renderDecade(decade) {
  showOnly(decadeEl);
  setTitle(`${decade}s`);
  decadeEl.innerHTML = '<div class="loading">Loading…</div>';
  const decadeUrl = `/api/decade/${decade}`;
  try {
    const res = await fetch(decadeUrl);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    const items = data.results || [];
    decadeEl.innerHTML = `
      <button class="back-btn" id="decade-back-btn">&larr; Back</button>
      <h2 class="section-title">${escapeHtml(decade)}s <span class="credits-source">A&ndash;Z by title</span></h2>
      ${items.length ? `
        <div class="grid" id="decade-grid"></div>
        <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="decade-load-more">Load more</button></div>
      ` : '<p class="empty">No albums on file for this decade yet.</p>'}
    `;
    document.getElementById('decade-back-btn').addEventListener('click', () => history.back());
    const grid = document.getElementById('decade-grid');
    if (!grid) return;
    for (const al of items) grid.appendChild(albumCard(al));

    let offset = items.length;
    const total = data.total || 0;
    const button = document.getElementById('decade-load-more');
    button.parentElement.classList.toggle('hidden', offset >= total);
    button.addEventListener('click', async () => {
      const next = await loadPage({ url: decadeUrl, grid, button, offset, cardFn: albumCard });
      offset = next.offset;
    });
  } catch (err) {
    decadeEl.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

async function renderOnThisDayPage() {
  showOnly(onThisDayPageEl);
  onThisDayPageEl.innerHTML = '<div class="loading">Loading…</div>';
  const url = '/api/on-this-day/all';
  try {
    const res = await fetch(url);
    const data = await res.json();
    const items = data.results || [];
    setTitle(`On this day: ${data.label}`);
    onThisDayPageEl.innerHTML = `
      <button class="back-btn" id="otd-back-btn">&larr; Back</button>
      <h2 class="section-title">Released on ${escapeHtml(data.label)}</h2>
      <p class="hint">Albums in the database first released on this date, across every year on file.</p>
      ${items.length ? `
        <div class="grid" id="otd-grid"></div>
        <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="otd-load-more">Load more</button></div>
      ` : '<p class="empty">No albums on file with a confirmed release date of exactly this day - check back tomorrow, or browse a decade or genre instead.</p>'}
    `;
    document.getElementById('otd-back-btn').addEventListener('click', () => history.back());
    const grid = document.getElementById('otd-grid');
    if (!grid) return;
    for (const al of items) grid.appendChild(albumCard(al));

    let offset = items.length;
    const total = data.total || 0;
    const button = document.getElementById('otd-load-more');
    button.parentElement.classList.toggle('hidden', offset >= total);
    button.addEventListener('click', async () => {
      const next = await loadPage({ url, grid, button, offset, cardFn: albumCard });
      offset = next.offset;
    });
  } catch (err) {
    onThisDayPageEl.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

// The single most recent loss gets a quieter, larger featured treatment
// above the grid - same idea as the homepage hero, but toned down (see
// .memoriam-hero in style.css) rather than the site's usual vibrant promo
// styling. Everything else stays a plain grid, same restraint as memoriamCard.
function memoriamHeroHtml(a) {
  const backdropStyle = a.imageUrl ? ` style="--backdrop:url('${escapeHtml(a.imageUrl)}')"` : '';
  return `
    <div class="memoriam-hero" id="im-hero"${backdropStyle}>
      <div class="memoriam-hero-art">${a.imageUrl ? `<img src="${a.imageUrl}" alt="" onerror="this.parentElement.style.visibility='hidden'" />` : ''}</div>
      <div class="memoriam-hero-body">
        <div class="memoriam-hero-eyebrow">Remembering</div>
        <h1>${escapeHtml(a.name)}</h1>
        <div class="memoriam-hero-years">${escapeHtml(lifespanLabel(a))}</div>
        <div class="memoriam-hero-meta">${a.disambiguation ? escapeHtml(a.disambiguation) : 'View discography'}</div>
      </div>
    </div>
  `;
}

async function renderInMemoriamPage() {
  showOnly(inMemoriamPageEl);
  setTitle('In Memoriam');
  inMemoriamPageEl.innerHTML = '<div class="loading">Loading…</div>';
  const url = '/api/in-memoriam/all';
  try {
    const res = await fetch(url);
    const data = await res.json();
    const items = data.results || [];
    const [featured, ...rest] = items;
    inMemoriamPageEl.innerHTML = `
      <button class="back-btn" id="im-back-btn">&larr; Back</button>
      <h2 class="section-title">In Memoriam</h2>
      <p class="hint">Musicians in the database who have passed away, most recent first.</p>
      ${featured ? memoriamHeroHtml(featured) : ''}
      ${items.length ? `
        <div class="grid" id="im-grid"></div>
        <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="im-load-more">Load more</button></div>
      ` : '<p class="empty">Nothing on file yet.</p>'}
    `;
    document.getElementById('im-back-btn').addEventListener('click', () => history.back());
    if (featured) document.getElementById('im-hero').addEventListener('click', () => navigate(`/artist/${featured.id}`));
    const grid = document.getElementById('im-grid');
    if (!grid) return;
    for (const a of rest) grid.appendChild(memoriamCard(a));

    let offset = items.length;
    const total = data.total || 0;
    const button = document.getElementById('im-load-more');
    button.parentElement.classList.toggle('hidden', offset >= total);
    button.addEventListener('click', async () => {
      const next = await loadPage({ url, grid, button, offset, cardFn: memoriamCard });
      offset = next.offset;
    });
  } catch (err) {
    inMemoriamPageEl.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

// setlist.fm's own date format is DD-MM-YYYY, not ISO - split explicitly
// rather than handing it to `new Date()`, which would misparse it.
function formatSetlistDate(d) {
  const [dd, mm, yyyy] = (d || '').split('-').map(Number);
  if (!dd || !mm || !yyyy) return d || '';
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  return `${months[mm - 1]} ${dd}, ${yyyy}`;
}

// Canvas word-wrap (the canvas API has no built-in line wrapping) - draws
// each wrapped line centered under the last, and returns the y position
// just past the final line so the caller can keep stacking content below it
// regardless of how many lines a long artist/band name wrapped into.
function drawWrappedCenteredText(ctx, text, centerX, startY, maxWidth, lineHeight) {
  const words = text.split(' ');
  const lines = [];
  let line = '';
  for (const word of words) {
    const candidate = line ? `${line} ${word}` : word;
    if (line && ctx.measureText(candidate).width > maxWidth) {
      lines.push(line);
      line = word;
    } else {
      line = candidate;
    }
  }
  if (line) lines.push(line);
  let y = startY;
  for (const l of lines) {
    ctx.fillText(l, centerX, y);
    y += lineHeight;
  }
  return y;
}

function drawPosterCanvas(canvas, show, photo) {
  const W = 1000;
  const ctx = canvas.getContext('2d');

  // Layout is computed top-down before drawing anything, since the canvas
  // has to be sized (and the setlist positioned) around however many lines
  // the artist name wraps into and how many songs there are - both unknown
  // until this specific show is picked.
  ctx.font = 'bold 60px sans-serif';
  const nameLines = Math.max(1, Math.ceil(ctx.measureText(show.artist).width / (W - 160)));
  const headerHeight = 150 + nameLines * 70 + 140;
  const lineHeight = 42;
  const footerHeight = 90;
  // Floor is just enough to keep a very short setlist from producing a
  // cramped, tiny image - not a fixed poster height, which would leave a
  // large dead-space gap below the last song on anything shorter than a
  // packed multi-encore setlist.
  const H = Math.max(700, headerHeight + show.songs.length * lineHeight + footerHeight);
  canvas.width = W;
  canvas.height = H;

  if (photo) {
    const scale = Math.max(W / photo.width, H / photo.height);
    const sw = photo.width * scale, sh = photo.height * scale;
    ctx.drawImage(photo, (W - sw) / 2, (H - sh) / 2, sw, sh);
    ctx.fillStyle = 'rgba(20, 16, 34, 0.74)';
    ctx.fillRect(0, 0, W, H);
  } else {
    const grad = ctx.createLinearGradient(0, 0, W, H);
    grad.addColorStop(0, '#241f36');
    grad.addColorStop(1, '#171429');
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, W, H);
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = '#f3f1fa';
  ctx.font = 'bold 60px sans-serif';
  let y = drawWrappedCenteredText(ctx, show.artist, W / 2, 130, W - 160, 70);

  y += 20;
  ctx.fillStyle = '#f78dc0';
  ctx.font = 'bold 32px sans-serif';
  ctx.fillText(formatSetlistDate(show.date), W / 2, y);

  y += 42;
  ctx.fillStyle = '#d8d2ea';
  ctx.font = '24px sans-serif';
  ctx.fillText(`${show.venue} · ${show.city}`, W / 2, y);

  if (show.tour) {
    y += 34;
    ctx.fillStyle = '#9d94b8';
    ctx.font = 'italic 19px sans-serif';
    ctx.fillText(show.tour, W / 2, y);
  }

  y += 36;
  ctx.strokeStyle = 'rgba(255,255,255,0.25)';
  ctx.beginPath();
  ctx.moveTo(W / 2 - 90, y);
  ctx.lineTo(W / 2 + 90, y);
  ctx.stroke();
  y += 56;

  ctx.textAlign = 'left';
  for (let i = 0; i < show.songs.length; i++) {
    ctx.fillStyle = '#b49bfb';
    ctx.font = 'bold 22px sans-serif';
    ctx.fillText(String(i + 1).padStart(2, '0'), 130, y);
    ctx.fillStyle = '#f3f1fa';
    ctx.font = '25px sans-serif';
    ctx.fillText(show.songs[i], 178, y);
    y += lineHeight;
  }

  ctx.textAlign = 'center';
  ctx.fillStyle = 'rgba(255,255,255,0.45)';
  ctx.font = '17px sans-serif';
  ctx.fillText('Made with albumverse.com', W / 2, H - 40);
}

function posterShowRow(s) {
  const row = document.createElement('div');
  row.className = 'poster-show-row';
  row.innerHTML = `
    <div class="chart-title">${escapeHtml(formatSetlistDate(s.date))} &mdash; ${escapeHtml(s.venue)}</div>
    <div class="chart-meta">${escapeHtml(s.city)}${s.tour ? ' · ' + escapeHtml(s.tour) : ''} · ${s.songs.length} song${s.songs.length === 1 ? '' : 's'}</div>
  `;
  return row;
}

async function renderPosterPage(prefillArtist) {
  showOnly(posterPageEl);
  setTitle('Concert Poster Maker');
  posterPageEl.innerHTML = `
    <button class="back-btn" id="poster-back-btn">&larr; Back</button>
    <h2 class="section-title">Make a poster from a show you were at</h2>
    <p class="hint">Search the artist, then pick the exact date and venue - real setlists via setlist.fm.</p>
    <form id="poster-search-form" class="poster-search-form">
      <input type="text" id="poster-artist-input" placeholder="Artist name" value="${escapeHtml(prefillArtist || '')}" required />
      <button type="submit">Search</button>
    </form>
    <div id="poster-results"></div>
    <div id="poster-preview-section" class="hidden">
      <h2 class="section-title">Your poster</h2>
      <div class="poster-preview-wrap">
        <canvas id="poster-canvas" width="1000" height="1400"></canvas>
      </div>
      <div class="poster-controls">
        <label class="poster-photo-label" for="poster-photo-input">Add your own photo (optional)</label>
        <input type="file" id="poster-photo-input" accept="image/*" />
        <button type="button" class="auth-submit" id="poster-download-btn">Download poster</button>
      </div>
    </div>
  `;
  document.getElementById('poster-back-btn').addEventListener('click', () => history.back());

  let selectedShow = null;
  let userPhoto = null;

  function redraw() {
    if (!selectedShow) return;
    drawPosterCanvas(document.getElementById('poster-canvas'), selectedShow, userPhoto);
  }

  async function runSearch(artist) {
    const results = document.getElementById('poster-results');
    results.innerHTML = '<div class="loading">Searching…</div>';
    try {
      const res = await fetch(`/api/setlists/search?artist=${encodeURIComponent(artist)}`);
      const data = await res.json();
      const items = data.results || [];
      if (!items.length) {
        results.innerHTML = '<p class="empty">No setlists found for that artist - double check the spelling, or setlist.fm may not have this show logged yet.</p>';
        return;
      }
      results.innerHTML = '<div class="chart-list" id="poster-results-list"></div>';
      const list = document.getElementById('poster-results-list');
      for (const s of items) {
        const row = posterShowRow(s);
        row.addEventListener('click', () => {
          for (const r of list.children) r.classList.remove('selected');
          row.classList.add('selected');
          selectedShow = s;
          document.getElementById('poster-preview-section').classList.remove('hidden');
          redraw();
          document.getElementById('poster-preview-section').scrollIntoView({ behavior: 'smooth' });
        });
        list.appendChild(row);
      }
    } catch {
      results.innerHTML = '<p class="error">Search failed - try again.</p>';
    }
  }

  document.getElementById('poster-search-form').addEventListener('submit', (e) => {
    e.preventDefault();
    const artist = document.getElementById('poster-artist-input').value.trim();
    if (artist) runSearch(artist);
  });

  document.getElementById('poster-photo-input').addEventListener('change', (e) => {
    const file = e.target.files[0];
    if (!file) return;
    const img = new Image();
    img.onload = () => { userPhoto = img; redraw(); };
    img.src = URL.createObjectURL(file);
  });

  document.getElementById('poster-download-btn').addEventListener('click', () => {
    if (!selectedShow) return;
    const canvas = document.getElementById('poster-canvas');
    const link = document.createElement('a');
    const slug = selectedShow.artist.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'concert';
    link.download = `${slug}-poster.png`;
    link.href = canvas.toDataURL('image/png');
    link.click();
  });

  if (prefillArtist) runSearch(prefillArtist);
}

// Shared "load more" pager for the /artists and /recent browse pages: fetches
// a page of items, appends cards to `grid`, and shows/hides the button
// depending on whether more remain.
async function loadPage({ url, grid, button, offset, cardFn }) {
  button.disabled = true;
  button.textContent = 'Loading…';
  try {
    const sep = url.includes('?') ? '&' : '?';
    const res = await fetch(`${url}${sep}offset=${offset}`);
    const data = await res.json();
    const items = data.results || [];
    for (const item of items) grid.appendChild(cardFn(item));
    const newOffset = offset + items.length;
    const hasMore = newOffset < (data.total || 0);
    button.disabled = false;
    button.textContent = 'Load more';
    button.parentElement.classList.toggle('hidden', !hasMore);
    return { offset: newOffset, total: data.total || 0 };
  } catch {
    button.disabled = false;
    button.textContent = 'Load more';
    return { offset, total: offset };
  }
}

async function renderArtistsPage() {
  showOnly(artistsPageEl);
  setTitle('Artists');
  artistsPageEl.innerHTML = `
    <h2 class="section-title">Artists</h2>
    <div class="grid" id="artists-page-grid"></div>
    <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="artists-load-more">Load more</button></div>
  `;
  const grid = document.getElementById('artists-page-grid');
  const button = document.getElementById('artists-load-more');
  let offset = 0;
  const first = await loadPage({ url: '/api/artists/all', grid, button, offset, cardFn: artistCard });
  offset = first.offset;
  button.addEventListener('click', async () => {
    const next = await loadPage({ url: '/api/artists/all', grid, button, offset, cardFn: artistCard });
    offset = next.offset;
  });
}

async function renderRecentPage() {
  showOnly(recentPageEl);
  setTitle('Recently added');
  recentPageEl.innerHTML = `
    <h2 class="section-title">Recently added</h2>
    <div class="grid" id="recent-page-grid"></div>
    <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="recent-load-more">Load more</button></div>
  `;
  const grid = document.getElementById('recent-page-grid');
  const button = document.getElementById('recent-load-more');
  let offset = 0;
  const first = await loadPage({ url: '/api/recent/all', grid, button, offset, cardFn: albumCard });
  offset = first.offset;
  button.addEventListener('click', async () => {
    const next = await loadPage({ url: '/api/recent/all', grid, button, offset, cardFn: albumCard });
    offset = next.offset;
  });
}

async function renderTrendingPage() {
  showOnly(trendingPageEl);
  setTitle('Trending this week');
  trendingPageEl.innerHTML = '<div class="loading">Loading…</div>';
  try {
    const res = await fetch('/api/trending-albums');
    const data = await res.json();
    const items = data.results || [];
    trendingPageEl.innerHTML = `
      <h2 class="section-title">Trending this week</h2>
      <p class="hint">The most-viewed albums on Albumverse over the last 7 days. Also see <a href="/top-rated" id="see-top-rated-link">top rated albums</a>.</p>
      ${items.length ? '<div class="chart-list" id="chart-list"></div>' : '<p class="empty">Not enough traffic yet this week to rank anything - check back soon.</p>'}
    `;
    document.getElementById('see-top-rated-link').addEventListener('click', (e) => {
      e.preventDefault();
      navigate('/top-rated');
    });
    const list = document.getElementById('chart-list');
    if (!list) return;
    items.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'chart-row';

      const rank = document.createElement('div');
      rank.className = 'chart-rank';
      if (i < 3) rank.classList.add(`top-${i + 1}`);
      rank.textContent = i + 1;
      row.appendChild(rank);

      const thumb = posterWrap(r.coverArtUrl, r.title, ratingBadgeHtml(r));
      thumb.classList.add('chart-thumb');
      row.appendChild(thumb);

      const info = document.createElement('div');
      info.className = 'chart-info';
      info.innerHTML = `
        <div class="chart-title">${escapeHtml(r.title)}</div>
        <div class="chart-meta">${escapeHtml(r.artist || '')}${r.date ? ' · ' + escapeHtml(r.date.slice(0, 4)) : ''}</div>
      `;
      row.appendChild(info);

      const views = document.createElement('div');
      views.className = 'chart-views';
      views.textContent = `${r.views.toLocaleString()} view${r.views === 1 ? '' : 's'}`;
      row.appendChild(views);

      row.addEventListener('click', () => navigate(`/album/${r.id}`));
      list.appendChild(row);
    });
  } catch (err) {
    trendingPageEl.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

async function renderTopRatedPage() {
  showOnly(topRatedPageEl);
  setTitle('Top rated albums');
  topRatedPageEl.innerHTML = '<div class="loading">Loading…</div>';
  try {
    const res = await fetch('/api/top-rated');
    const data = await res.json();
    const items = data.results || [];
    topRatedPageEl.innerHTML = `
      <h2 class="section-title">Top rated albums</h2>
      <p class="hint">The highest user-rated albums on Albumverse (needs a few ratings to qualify). Also see <a href="/trending" id="see-trending-link">what's trending this week</a>.</p>
      ${items.length ? '<div class="chart-list" id="chart-list"></div>' : '<p class="empty">Not enough ratings yet to rank anything - be the first to rate an album!</p>'}
    `;
    document.getElementById('see-trending-link').addEventListener('click', (e) => {
      e.preventDefault();
      navigate('/trending');
    });
    const list = document.getElementById('chart-list');
    if (!list) return;
    items.forEach((r, i) => {
      const row = document.createElement('div');
      row.className = 'chart-row';

      const rank = document.createElement('div');
      rank.className = 'chart-rank';
      if (i < 3) rank.classList.add(`top-${i + 1}`);
      rank.textContent = i + 1;
      row.appendChild(rank);

      const thumb = posterWrap(r.coverArtUrl, r.title);
      thumb.classList.add('chart-thumb');
      row.appendChild(thumb);

      const info = document.createElement('div');
      info.className = 'chart-info';
      info.innerHTML = `
        <div class="chart-title">${escapeHtml(r.title)}</div>
        <div class="chart-meta">${escapeHtml(r.artist || '')}${r.date ? ' · ' + escapeHtml(r.date.slice(0, 4)) : ''}</div>
      `;
      row.appendChild(info);

      const rating = document.createElement('div');
      rating.innerHTML = `
        <div class="chart-score"><span class="star">&#9733;</span>${escapeHtml(String(r.average))}</div>
        <span class="chart-score-count">${r.count} rating${r.count === 1 ? '' : 's'}</span>
      `;
      row.appendChild(rating);

      row.addEventListener('click', () => navigate(`/album/${r.id}`));
      list.appendChild(row);
    });
  } catch (err) {
    topRatedPageEl.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

// Genre order carries no meaning (alphabetical/popularity), so each tile's
// hue comes from hashing its own name (same idea as posterWrap's placeholder
// color) rather than a ramp across the grid - keeps a given genre's color
// stable across renders instead of shifting with whatever's nearby.
function browseTilesHtml(items) {
  return items
    .map((g) => {
      const hue = hashHue(g.genre);
      return `
        <button type="button" class="browse-tile" data-value="${escapeHtml(g.genre)}"
          style="background: linear-gradient(135deg, hsl(${hue}, 55%, 32%), hsl(${(hue + 35) % 360}, 55%, 17%))">
          <span class="browse-tile-label">${escapeHtml(g.genre)}</span>
          <span class="browse-tile-count">${g.n} album${g.n === 1 ? '' : 's'}</span>
        </button>`;
    })
    .join('');
}

async function loadGenres() {
  const group = document.getElementById('genres-section');
  const tiles = document.getElementById('genres-tiles');
  try {
    const res = await fetch('/api/genres');
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      group.classList.add('hidden');
      updateBrowseSelectSectionVisibility();
      return;
    }
    group.classList.remove('hidden');
    updateBrowseSelectSectionVisibility();
    tiles.innerHTML = browseTilesHtml(items);
  } catch {
    group.classList.add('hidden');
    updateBrowseSelectSectionVisibility();
  }
}

async function renderGenre(genre) {
  showOnly(genreEl);
  setTitle(genre);
  genreEl.innerHTML = '<div class="loading">Loading…</div>';
  try {
    const res = await fetch(`/api/genre?name=${encodeURIComponent(genre)}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    const items = data.results || [];
    genreEl.innerHTML = `
      <button class="back-btn" id="genre-back-btn">&larr; Back</button>
      <h2 class="section-title">${escapeHtml(genre)}</h2>
      ${items.length ? '<div class="grid" id="genre-grid"></div>' : '<p class="empty">No albums on file for this genre yet.</p>'}
    `;
    document.getElementById('genre-back-btn').addEventListener('click', () => history.back());
    const grid = document.getElementById('genre-grid');
    if (grid) for (const al of items) grid.appendChild(albumCard(al));
  } catch (err) {
    genreEl.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

async function renderHomeRails() {
  try {
    const res = await fetch('/api/artists');
    const data = await res.json();
    artistsGrid.innerHTML = '';
    for (const a of data.results || []) artistsGrid.appendChild(artistCard(a));
  } catch {
    artistsGrid.innerHTML = '<p class="empty">Could not load artists.</p>';
  }

  try {
    const res = await fetch('/api/recent');
    const data = await res.json();
    recentGrid.innerHTML = '';
    for (const r of data.results || []) recentGrid.appendChild(albumCard(r));
  } catch {
    recentGrid.innerHTML = '<p class="empty">Could not load recent albums.</p>';
  }
}

async function loadRecentReviews() {
  const section = document.getElementById('recent-reviews-section');
  const list = document.getElementById('recent-reviews-list');
  try {
    const res = await fetch('/api/recent-reviews');
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      section.classList.add('hidden');
      return;
    }
    section.classList.remove('hidden');
    list.innerHTML = '';
    for (const r of items) list.appendChild(recentReviewRow(r));
  } catch {
    section.classList.add('hidden');
  }
}

let homeTimer = null;

function renderHome() {
  input.value = '';
  setTitle(null);
  showOnly(homeView);
  loadHome();
  loadDecades();
  loadGenres();
}

// New homepage (server: home.js /api/home): chips, spotlight, stories, most looked-up, on this day.
async function loadHome() {
  let d;
  try {
    const res = await fetch('/api/home');
    d = await res.json();
    if (d.error) throw new Error(d.error);
  } catch {
    return;
  }
  if (d.albumCount) {
    document.getElementById('home-lede').textContent =
      `The producers, songwriters and session players behind ${Number(d.albumCount).toLocaleString()} album${d.albumCount === 1 ? '' : 's'}. Every credit, every person.`;
  }
  const chips = document.getElementById('home-chips');
  if ((d.chips || []).length) {
    chips.innerHTML = '<span>People are looking up:</span>' + d.chips.map((p) => `<a href="/artist/${p.id}" data-spa>${escapeHtml(p.name)}</a>`).join('');
    chips.classList.remove('hidden');
  }
  const spot = document.getElementById('spotlight');
  const sp = d.spotlight;
  if (sp) {
    spot.innerHTML = `
      <div class="spot-text">
        <p class="eyebrow">${escapeHtml(sp.label)}</p>
        <h2 id="spotlight-name">${escapeHtml(sp.name)}</h2>
        ${sp.roleLine ? `<p class="spot-role">${escapeHtml(sp.roleLine)}</p>` : ''}
        <div class="spot-stats">${sp.stats.map((x) => `<div><strong>${Number(x.value).toLocaleString()}</strong><span>${escapeHtml(x.label)}</span></div>`).join('')}</div>
        <a class="spot-cta" href="/artist/${sp.id}" data-spa>See all ${Number(sp.stats[0].value).toLocaleString()} credits</a>
      </div>
      <div class="spot-covers">${(sp.knownFor || []).map((a) => `<a href="/album/${a.id}" data-spa class="known-card">
        <img src="${escapeHtml(a.coverArtUrl)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'), {className: 'cover-fallback', textContent: '♪'}))" />
        <strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(a.by || '')}${a.date ? ` · ${escapeHtml(String(a.date).slice(0, 4))}` : ''}</small></a>`).join('')}</div>`;
    spot.classList.remove('hidden');
  }
  const stories = d.stories || [];
  if (stories.length) {
    document.getElementById('stories').innerHTML = stories.map((st) => `<article class="story">
      <p class="eyebrow">${escapeHtml(st.kind)}</p>
      <h2>${escapeHtml(st.title)}</h2>
      ${st.text ? `<p>${escapeHtml(st.text)}</p>` : ''}
      <a href="${st.href}" data-spa>${escapeHtml(st.cta)}</a></article>`).join('');
    document.getElementById('stories-section').classList.remove('hidden');
  }
  if ((d.mostLooked || []).length) {
    document.getElementById('looked-list').innerHTML = d.mostLooked.map((p, i) => `<li><span class="rank">${i + 1}</span>
      <a href="/artist/${p.id}" data-spa><strong>${escapeHtml(p.name)}</strong>${p.roleLine ? `<span>${escapeHtml(p.roleLine)}</span>` : ''}</a></li>`).join('');
    document.getElementById('looked-section').classList.remove('hidden');
  }
  if ((d.onThisDay || []).length) {
    document.getElementById('otd-list').innerHTML = d.onThisDay.map((a) => `<a class="otd-item" href="/album/${a.id}" data-spa>
      ${a.coverArtUrl ? `<img src="${escapeHtml(a.coverArtUrl)}" alt="" loading="lazy" onerror="this.style.visibility='hidden'" />` : '<div class="otd-ph"></div>'}
      <span><strong>${escapeHtml(a.title)}</strong><small>${escapeHtml(a.artist || '')}${a.date ? ` · ${escapeHtml(String(a.date).slice(0, 4))}` : ''}</small></span></a>`).join('');
    document.getElementById('otd-section').classList.remove('hidden');
  }
}

// People pages: everyone with filled-in credits, or one role, ranked by albums credited.
const PEOPLE_TITLES = { producer: 'Producers', songwriter: 'Songwriters', performer: 'Session musicians', engineering: 'Engineers & mixers', arrangement: 'Arrangers' };
async function renderPeoplePage(role) {
  showOnly(peoplePageEl);
  const title = PEOPLE_TITLES[role] || 'People';
  setTitle(title);
  peoplePageEl.innerHTML = `
    <h2 class="section-title">${escapeHtml(title)}</h2>
    <div class="credit-tabs" role="navigation" aria-label="Roles">${[['', 'Everyone'], ['producer', 'Producers'], ['songwriter', 'Songwriters'], ['performer', 'Musicians'], ['engineering', 'Engineers'], ['arrangement', 'Arrangers']]
      .map(([r, l]) => `<a class="credit-tab${(role || '') === r ? ' on' : ''}" href="/people${r ? `?role=${r}` : ''}" data-spa>${l}</a>`).join('')}</div>
    <p class="page-count" id="people-count">Loading…</p>
    <div class="people-row" id="people-grid"></div>
    <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="people-more">Load more</button></div>`;
  const grid = document.getElementById('people-grid');
  const more = document.getElementById('people-more');
  let offset = 0;
  const load = async () => {
    const res = await fetch(`/api/people?offset=${offset}${role ? `&role=${encodeURIComponent(role)}` : ''}`);
    const data = await res.json();
    grid.insertAdjacentHTML('beforeend', (data.results || []).map((p) => `<a class="person-chip" href="/artist/${p.id}" data-spa>
      ${p.imageUrl ? `<img src="${escapeHtml(p.imageUrl)}" alt="" onerror="this.remove()" />` : `<span class="initial">${escapeHtml((p.name || '?')[0])}</span>`}
      <span><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(personMeta(p))}</small></span></a>`).join(''));
    offset += (data.results || []).length;
    document.getElementById('people-count').textContent = data.total
      ? `${Number(data.total).toLocaleString()} ${data.total === 1 ? 'person' : 'people'}, most credited first`
      : 'Full careers are still being added. Check back soon.';
    more.parentElement.classList.toggle('hidden', offset >= (data.total || 0));
  };
  more.addEventListener('click', load);
  try { await load(); } catch { document.getElementById('people-count').textContent = 'Could not load people.'; }
}

async function renderSearch(query) {
  showOnly(resultsEl);
  setTitle(`Search: ${query}`);
  resultsEl.innerHTML = '<div class="loading">Searching…</div>';
  const searchUrl = `/api/search?q=${encodeURIComponent(query)}`;
  try {
    const res = await fetch(searchUrl);
    const data = await res.json();
    const people = data.people || [];
    const peopleHtml = people.length ? `
      <h2 class="section-title">People</h2>
      <div class="people-row">${people.map((p) => `<a class="person-chip" href="/artist/${p.id}" data-id="${p.id}">
        ${p.imageUrl ? `<img src="${escapeHtml(p.imageUrl)}" alt="" onerror="this.remove()" />` : `<span class="initial">${escapeHtml((p.name || '?')[0])}</span>`}
        <span><strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(personMeta(p))}</small></span></a>`).join('')}</div>` : '';
    const wirePeople = () => {
      for (const a of resultsEl.querySelectorAll('.person-chip')) {
        a.addEventListener('click', (e) => { e.preventDefault(); navigate(a.getAttribute('href')); });
      }
    };
    if (!data.results || !data.results.length) {
      resultsEl.innerHTML = `
        <button class="back-btn" id="search-back-btn">&larr; Back</button>
        ${peopleHtml}
        <h2 class="section-title">Albums</h2>
        <p class="empty">No albums found for &ldquo;${escapeHtml(query)}&rdquo;.</p>
      `;
      wirePeople();
      document.getElementById('search-back-btn').addEventListener('click', () => history.back());
      return;
    }
    const total = data.total || data.results.length;
    resultsEl.innerHTML = `
      <button class="back-btn" id="search-back-btn">&larr; Back</button>
      ${peopleHtml}
      <h2 class="section-title">Albums matching &ldquo;${escapeHtml(query)}&rdquo;</h2>
      <p class="page-count">${total.toLocaleString()} album${total === 1 ? '' : 's'} found</p>
      <div class="grid" id="search-grid"></div>
      <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="search-load-more">Load more</button></div>
    `;
    document.getElementById('search-back-btn').addEventListener('click', () => history.back());
    wirePeople();
    const grid = document.getElementById('search-grid');
    for (const r of data.results) grid.appendChild(albumCard(r));

    let offset = data.results.length;
    const button = document.getElementById('search-load-more');
    button.parentElement.classList.toggle('hidden', offset >= total);
    button.addEventListener('click', async () => {
      const next = await loadPage({ url: searchUrl, grid, button, offset, cardFn: albumCard });
      offset = next.offset;
    });
  } catch (err) {
    resultsEl.innerHTML = `<p class="error">Search failed: ${escapeHtml(err.message)}</p>`;
  }
}

// "Share these credits": the musician's credit card image (for Instagram and
// the like), the page link, and a badge for their own website.
function openShareCredits(data) {
  const page = `${location.origin}/artist/${data.id}?ref=share`;
  const img = `/card/artist/${data.id}.png`;
  const badge = `<a href="${page.replace('ref=share', 'ref=badge')}"><img src="${location.origin}/badge/artist/${data.id}.svg" alt="Credits on Albumverse" height="24"></a>`;
  const wrap = document.createElement('div');
  wrap.className = 'share-modal';
  wrap.innerHTML = `<div class="share-sheet" role="dialog" aria-label="Share these credits">
    <button type="button" class="share-close" aria-label="Close">×</button>
    <h2>Share ${escapeHtml(data.name)}'s credits</h2>
    <p class="share-hint">Made for Instagram, Facebook and anywhere else. Musicians: put it on your own pages.</p>
    <img class="share-card" src="${img}" alt="Credit card for ${escapeHtml(data.name)}" />
    <div class="share-actions">
      <button type="button" id="share-native">Share</button>
      <a href="${img}" download="${escapeHtml(data.name)} credits - Albumverse.png" id="share-download">Download image</a>
      <button type="button" id="share-copy">Copy link</button>
    </div>
    <details class="share-badge"><summary>Badge for your website</summary>
      <img src="/badge/artist/${data.id}.svg" alt="" height="24" />
      <textarea readonly rows="3">${escapeHtml(badge)}</textarea>
      <button type="button" id="share-badge-copy">Copy badge code</button>
    </details>
  </div>`;
  document.body.appendChild(wrap);
  const close = () => wrap.remove();
  wrap.addEventListener('click', (e) => { if (e.target === wrap) close(); });
  wrap.querySelector('.share-close').addEventListener('click', close);
  const copy = async (text, btn) => {
    try { await navigator.clipboard.writeText(text); btn.textContent = 'Copied!'; } catch { btn.textContent = 'Copy failed'; }
  };
  wrap.querySelector('#share-copy').addEventListener('click', (e) => { track('share', 'link'); copy(page, e.target); });
  wrap.querySelector('#share-badge-copy').addEventListener('click', (e) => { track('share', 'badge'); copy(badge, e.target); });
  wrap.querySelector('#share-download').addEventListener('click', () => track('share', 'download'));
  wrap.querySelector('#share-native').addEventListener('click', async (e) => {
    track('share', 'native');
    try {
      const blob = await (await fetch(img)).blob();
      const file = new File([blob], `${data.name} credits.png`, { type: 'image/png' });
      if (navigator.canShare?.({ files: [file] })) return await navigator.share({ files: [file], text: `${data.name}'s credits on Albumverse`, url: page });
      if (navigator.share) return await navigator.share({ title: `${data.name} credits`, url: page });
      copy(page, e.target);
    } catch {}
  });
}

async function renderArtist(id) {
  showOnly(artistEl);
  artistEl.innerHTML = '<div class="loading">Loading artist…</div>';
  try {
    const res = await fetch(`/api/artist/${id}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    setTitle(data.name);
    const config = await configPromise;

    artistEl.innerHTML = `
      <button class="back-btn" id="artist-back-btn">&larr; Back</button>
      <div class="album-head"${data.coverArtUrl ? ` style="--backdrop:url('${escapeHtml(data.coverArtUrl)}')"` : ''}>
        ${data.coverArtUrl ? `<img src="${data.coverArtUrl}" alt="" onerror="this.style.visibility='hidden'" />` : ''}
        <div>
          <h2>${escapeHtml(data.name)}</h2>
          ${data.roleLine ? `<div class="sub role-line">${escapeHtml(data.roleLine)}</div>`
            : data.disambiguation ? `<div class="sub">${escapeHtml(data.disambiguation)}</div>` : ''}
          ${data.type === 'Person' && (data.bornDate || data.diedDate) ? `<div class="sub">${escapeHtml(lifespanLabel(data))}</div>` : ''}
          <div class="watchlist-toggle-wrap" id="artist-watchlist-toggle"></div>
          ${data.type !== 'Group' ? `<button type="button" class="share-credits-btn" id="share-credits-btn">Share these credits</button>` : ''}
          ${data.bio ? `<p class="bio">${escapeHtml(data.bio)}</p>` : ''}
          <div class="artist-links">
            ${data.wikiUrl ? `<a class="wiki-link" href="${data.wikiUrl}" target="_blank" rel="noopener">via Wikipedia</a>` : ''}
            ${data.diedDate ? '' : `<a class="tickets-link" id="tickets-link" href="${ticketsLink(data.name)}" target="_blank" rel="noopener sponsored">Find ${escapeHtml(data.name)} tickets &rarr;</a>`}
            <a class="merch-link" href="${merchLink(data.name, config.amazonAssociateTag)}" target="_blank" rel="noopener sponsored">Shop ${escapeHtml(data.name)} merch &rarr;</a>
          </div>
          <div class="upcoming-shows hidden" id="upcoming-shows"></div>
          <a class="poster-maker-link" href="/poster?artist=${encodeURIComponent(data.name)}" id="poster-maker-link">Make a poster from a ${escapeHtml(data.name)} show you were at &rarr;</a>
          ${shareLinksHtml(`${data.name} — on Albumverse`)}
        </div>
      </div>
      ${(data.knownFor || []).length >= 2 ? `
        <h2 class="section-title">Known for</h2>
        <div class="known-for">${data.knownFor.map((a) => `<a class="known-card" href="/album/${a.id}">
          <img src="${escapeHtml(a.coverArtUrl)}" alt="" loading="lazy" onerror="this.replaceWith(Object.assign(document.createElement('div'), {className: 'cover-fallback', textContent: (this.alt || '♪')}))" />
          <strong>${escapeHtml(a.title)}</strong>
          <small>${escapeHtml(a.by || '')}${a.date ? ` · ${escapeHtml(String(a.date).slice(0, 4))}` : ''}</small>
          <small class="cat">${escapeHtml(a.category || '')}</small></a>`).join('')}</div>
      ` : ''}
      ${(data.creditGroups || []).length || (data.songs || []).length ? `
        <section class="filmography">
          <h2 class="section-title">${escapeHtml(data.name)} credits</h2>
          ${data.creditsComplete || data.type === 'Group' ? '' : '<p class="credits-note">Full career credits are being added from MusicBrainz — check back soon.</p>'}
          <div class="credit-tabs" role="tablist">${data.creditGroups.map((g, i) => `<button type="button" class="credit-tab${i ? '' : ' on'}" data-i="${i}" role="tab">${escapeHtml(g.label)} <span>${g.count}</span></button>`).join('')}${(data.songs || []).length ? `<button type="button" class="credit-tab${data.creditGroups.length ? '' : ' on'}" data-i="songs" role="tab">Songs <span>${data.songs.length}</span></button>` : ''}</div>
          <div id="credit-table"></div>
        </section>
      ` : ''}
      ${(data.workedWith || []).length ? `
        <h2 class="section-title">Worked with</h2>
        <div class="chip-list">${data.workedWith.map((w) => `<a class="collab-chip${w.id ? ' artist-link' : ''}" href="${w.id ? `/artist/${w.id}` : `/name/${encodeURIComponent(w.name)}`}"${w.id ? ` data-id="${w.id}"` : ''}>${escapeHtml(w.name)} <span>${w.albums}</span></a>`).join('')}</div>
      ` : ''}
      ${(data.collaborators || []).length ? `
        <h2 class="section-title">Frequent collaborators</h2>
        <div class="chip-list">${data.collaborators.map((c) => `<a class="collab-chip artist-link" href="/artist/${c.id}" data-id="${c.id}">${escapeHtml(c.name)} <span>${c.shared} albums</span></a>`).join('')}</div>
      ` : ''}
      ${(data.albums || []).length ? `
        <h2 class="section-title">Discography</h2>
        <div class="grid" id="artist-albums-grid"></div>
      ` : ''}
      ${(data.appearances || []).length && !(data.creditGroups || []).length ? `
        <h2 class="section-title">Appears on</h2>
        <div class="grid" id="artist-appearances-grid"></div>
      ` : ''}
      ${!(data.albums || []).length && !(data.appearances || []).length && !(data.creditGroups || []).length ? '<p class="empty">Nothing on file for this artist yet.</p>' : ''}
      <div id="similar-artists-section" class="hidden">
        <h2 class="section-title">Similar artists</h2>
        <div class="grid" id="similar-artists-grid"></div>
      </div>
    `;
    document.getElementById('artist-back-btn').addEventListener('click', () => history.back());
    document.getElementById('share-credits-btn')?.addEventListener('click', () => openShareCredits(data));
    document.getElementById('poster-maker-link').addEventListener('click', (e) => {
      e.preventDefault();
      navigate(e.currentTarget.getAttribute('href'));
    });
    const grid = document.getElementById('artist-albums-grid');
    if (grid) for (const al of data.albums || []) grid.appendChild(albumCard(al));
    const appearGrid = document.getElementById('artist-appearances-grid');
    if (appearGrid) for (const al of data.appearances || []) appearGrid.appendChild(albumCard(al));
    for (const a of artistEl.querySelectorAll('.known-card, .collab-chip.artist-link')) {
      a.addEventListener('click', (e) => { e.preventDefault(); track('credit_click', a.textContent.trim().slice(0, 80)); navigate(a.getAttribute('href')); });
    }
    if ((data.creditGroups || []).length || (data.songs || []).length) {
      const tabs = artistEl.querySelectorAll('.credit-tab');
      const show = (i) => {
        tabs.forEach((t) => t.classList.toggle('on', t.dataset.i === String(i)));
        const el = document.getElementById('credit-table');
        if (i === 'songs') { track('credit_click', 'songs tab'); renderSongTable(el, data.songs); }
        else renderCreditTable(el, data.creditGroups[i]);
      };
      tabs.forEach((t) => t.addEventListener('click', () => show(t.dataset.i === 'songs' ? 'songs' : Number(t.dataset.i))));
      show(data.creditGroups.length ? 0 : 'songs');
    }
    wireShareLinks(artistEl);
    loadSimilarArtists(data.id);
    loadUpcomingShows(data.id);
    loadWatchlistToggle(document.getElementById('artist-watchlist-toggle'), 'artist', data.id);
  } catch (err) {
    artistEl.innerHTML = `<p class="error">Failed to load artist: ${escapeHtml(err.message)}</p>`;
  }
}

// "YYYY-MM-DD" -> "Nov 15" by splitting the string, not new Date(dateStr) -
// parsing an ISO date string that way reads it as UTC midnight, which can
// print the wrong day depending on the visitor's local timezone.
function fmtShowDate(dateStr) {
  const [y, m, d] = (dateStr || '').split('-').map(Number);
  if (!y || !m || !d) return dateStr || '';
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  return `${months[m - 1]} ${d}`;
}

// Separate from the main artist fetch (see /api/artist/:id/shows on the
// server) so a slow or absent SeatGeek lookup never holds up the rest of the
// page - it just quietly upgrades the generic "Find tickets" link into real
// dates when there's something to show, and leaves that link alone
// otherwise (including for a deceased artist, where the server never even
// attempts the lookup and this always resolves to an empty list).
async function loadUpcomingShows(id) {
  const container = document.getElementById('upcoming-shows');
  if (!container) return;
  try {
    const res = await fetch(`/api/artist/${id}/shows`);
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) return;

    const ticketsLinkEl = document.getElementById('tickets-link');
    if (ticketsLinkEl) ticketsLinkEl.classList.add('hidden');

    container.innerHTML = `
      <div class="upcoming-shows-title">Upcoming shows</div>
      ${items.map((s) => `
        <a class="upcoming-show-row" href="${s.url}" target="_blank" rel="noopener sponsored">
          <span class="show-date">${escapeHtml(fmtShowDate(s.date))}</span>
          <span class="show-venue">${escapeHtml(s.venue)}${s.city ? ' · ' + escapeHtml(s.city) : ''}</span>
        </a>
      `).join('')}
    `;
    container.classList.remove('hidden');
  } catch {
    // leave the fallback "Find tickets" link as-is
  }
}

async function loadSimilarArtists(id) {
  const section = document.getElementById('similar-artists-section');
  const grid = document.getElementById('similar-artists-grid');
  if (!section || !grid) return;
  try {
    const res = await fetch(`/api/artist/${id}/similar`);
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) return;
    for (const a of items) grid.appendChild(artistCard(a));
    section.classList.remove('hidden');
  } catch {
    // leave hidden
  }
}

// Same rule as the server (credits.js songHasPage): a song gets its own page with 2+ credited people.
function songHasPage(t) {
  const people = new Set([...(t.writers || []), ...(t.performers || [])].map((p) => String(p.mbid || p.name || '').toLowerCase()).filter(Boolean));
  return people.size >= 2;
}

async function renderAlbum(id) {
  showOnly(albumEl);
  albumEl.innerHTML = '<div class="loading">Loading tracklist and credits… (this can take a few seconds)</div>';
  try {
    const res = await fetch(`/api/album/${id}`);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    setTitle(data.title);

    // /album/:id/track/:n opens the album with that song highlighted.
    const focusTrack = location.pathname.split('/')[3] === 'track' ? decodeURIComponent(location.pathname.split('/')[4] || '') : null;
    const rows = data.tracks
      .map(
        (t) => `
        <tr id="track-${t.position}"${String(t.position) === focusTrack ? ' class="track-focus"' : ''}>
          <td>${t.position}</td>
          <td>${songHasPage(t) ? `<a href="/album/${id}/track/${t.position}" class="song-link">${escapeHtml(t.title)}</a>` : escapeHtml(t.title)}</td>
          <td>${fmtLength(t.length)}</td>
          <td>${creditTags(t.writers)}</td>
          <td>${creditTags(byCreditOrder(t.performers), 6)}</td>
        </tr>`
      )
      .join('');

    const artistLinks = (data.artists || []).length
      ? data.artists.map((a) => `<a href="/artist/${a.id}" class="artist-link" data-id="${a.id}">${escapeHtml(a.name)}</a>`).join(', ')
      : escapeHtml(data.artist);

    albumEl.innerHTML = `
      <button class="back-btn" id="back-btn">&larr; Back</button>
      <div class="album-head"${data.coverArtUrl ? ` style="--backdrop:url('${escapeHtml(data.coverArtUrl)}')"` : ''}>
        <img src="${data.coverArtUrl}" alt="" onerror="this.style.visibility='hidden'" />
        <div>
          <h2>${escapeHtml(data.title)}</h2>
          <div class="sub">${artistLinks} · ${escapeHtml(data.type)}${data.date ? ' · ' + escapeHtml(data.date) : ''}</div>
          ${data.label ? `<div class="sub">Label: ${escapeHtml(data.label)}</div>` : ''}
          ${(data.genres || []).length ? `<div class="genre-tags">${data.genres.map((g) => `<a href="/genre?name=${encodeURIComponent(g)}" class="genre-tag" data-genre="${escapeHtml(g)}">${escapeHtml(g)}</a>`).join('')}</div>` : ''}
          <div class="listen-links">
            ${listenLinks(data.artist, data.title).map((l) => `<a href="${l.url}" class="listen-link" target="_blank" rel="noopener">Listen on ${l.name} &rarr;</a>`).join('')}
          </div>
          ${shareLinksHtml(`${data.title} by ${data.artist} — on Albumverse`)}
        </div>
      </div>
      ${creditSummaryHtml(data.creditSummary, data.title)}
      <h2 class="section-title">Track-by-track${(data.credits || []).length ? ' <span class="credits-source">album credits via Discogs</span>' : ''}</h2>
      <div class="table-scroll">
        <table class="tracks">
          <thead>
            <tr><th>#</th><th>Title</th><th>Length</th><th>Writers</th><th>Musicians &amp; crew</th></tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      </div>
      <div id="similar-albums-section" class="hidden">
        <h2 class="section-title">Similar albums</h2>
        <div class="grid" id="similar-albums-grid"></div>
      </div>
      <div id="reviews-section">
        <h2 class="section-title">Ratings &amp; reviews</h2>
        <div class="rating-summary" id="rating-summary">${renderRatingSummaryHtml(data.rating)}</div>
        <div class="watchlist-toggle-wrap" id="album-watchlist-toggle"></div>
        <div id="rate-widget"></div>
        <div id="reviews-list"></div>
        <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="reviews-load-more">Load more</button></div>
      </div>
    `;
    document.getElementById('back-btn').addEventListener('click', () => history.back());
    for (const link of albumEl.querySelectorAll('.song-link')) {
      link.addEventListener('click', (e) => { e.preventDefault(); history.pushState(null, '', link.getAttribute('href')); document.getElementById(link.closest('tr').id)?.scrollIntoView({ block: 'center', behavior: 'smooth' }); });
    }
    if (focusTrack) setTimeout(() => document.getElementById(`track-${focusTrack}`)?.scrollIntoView({ block: 'center' }), 50);
    for (const link of albumEl.querySelectorAll('.genre-tag')) {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(link.getAttribute('href'));
      });
    }
    for (const link of albumEl.querySelectorAll('.artist-link')) {
      link.addEventListener('click', (e) => {
        e.preventDefault();
        navigate(link.getAttribute('href'));
      });
    }
    wireShareLinks(albumEl);
    wireCreditMore(albumEl, data.creditSummary || []);
    loadSimilarAlbums(data.id);
    loadReviews(data.id);
    loadWatchlistToggle(document.getElementById('album-watchlist-toggle'), 'album', data.id);
  } catch (err) {
    albumEl.innerHTML = `<p class="error">Failed to load album: ${escapeHtml(err.message)}</p>`;
  }
}

// Loaded separately from the main album fetch (not baked into
// getAlbumLocal's response) since the SSR route also calls getAlbumLocal
// just to build meta tags/JSON-LD and has no use for this.
async function loadSimilarAlbums(id) {
  const section = document.getElementById('similar-albums-section');
  const grid = document.getElementById('similar-albums-grid');
  if (!section || !grid) return;
  try {
    const res = await fetch(`/api/album/${id}/similar`);
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) return;
    for (const al of items) grid.appendChild(albumCard(al));
    section.classList.remove('hidden');
  } catch {
    // leave hidden
  }
}

// --- Ratings & reviews: a 1-10 score plus optional text, one per user per
// album (posting again just updates it - see the upsert in db.js). The
// average badge (renderRatingSummaryHtml) is always shown; the interactive
// picker below it only renders once we know whether the visitor is signed in
// and, if so, whether they've already rated this album. ---

function renderRatingSummaryHtml(rating) {
  return rating && rating.count
    ? `<span class="rating-score">${rating.average}</span><span class="rating-outof">/10</span><span class="rating-count">(${rating.count} rating${rating.count === 1 ? '' : 's'})</span>`
    : '<span class="rating-none">Not yet rated</span>';
}

function updateRatingSummary(rating) {
  const el = document.getElementById('rating-summary');
  if (el) el.innerHTML = renderRatingSummaryHtml(rating);
}

function renderRateWidget(albumId, yourReview) {
  const widget = document.getElementById('rate-widget');
  if (!widget) return;

  if (!currentUser) {
    widget.innerHTML = '<button type="button" class="rate-signin-cta" id="rate-signin-btn"><span class="star">&#9733;</span>Sign in to rate this album</button>';
    document.getElementById('rate-signin-btn').addEventListener('click', () => openAuthModal('login'));
    return;
  }

  let picked = yourReview ? yourReview.rating : 0;
  const picks = Array.from({ length: 10 }, (_, i) => i + 1)
    .map((n) => `<button type="button" class="rate-num${n === picked ? ' selected' : ''}" data-n="${n}">${n}</button>`)
    .join('');
  widget.innerHTML = `
    <div class="rate-picker">${picks}</div>
    <textarea id="rate-body" placeholder="Write a review (optional)" maxlength="4000">${escapeHtml((yourReview && yourReview.body) || '')}</textarea>
    <div class="rate-actions">
      <button type="button" class="rate-submit" id="rate-submit-btn"${picked ? '' : ' disabled'}>${yourReview ? 'Update rating' : 'Submit rating'}</button>
      ${yourReview ? '<button type="button" class="rate-remove" id="rate-remove-btn">Remove my rating</button>' : ''}
    </div>
    <p class="auth-error hidden" id="rate-error"></p>
  `;

  const buttons = widget.querySelectorAll('.rate-num');
  const submitBtn = document.getElementById('rate-submit-btn');
  for (const b of buttons) {
    b.addEventListener('click', () => {
      picked = Number(b.dataset.n);
      for (const b2 of buttons) b2.classList.toggle('selected', Number(b2.dataset.n) === picked);
      submitBtn.disabled = false;
    });
  }

  submitBtn.addEventListener('click', async () => {
    const errorEl = document.getElementById('rate-error');
    errorEl.classList.add('hidden');
    try {
      const res = await fetch(`/api/album/${albumId}/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ rating: picked, body: document.getElementById('rate-body').value.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        errorEl.textContent = data.error || 'Could not save your rating.';
        errorEl.classList.remove('hidden');
        return;
      }
      updateRatingSummary(data.rating);
      loadReviews(albumId);
    } catch {
      errorEl.textContent = 'Network error - try again.';
      errorEl.classList.remove('hidden');
    }
  });

  const removeBtn = document.getElementById('rate-remove-btn');
  if (removeBtn) {
    removeBtn.addEventListener('click', async () => {
      const res = await fetch(`/api/album/${albumId}/review`, { method: 'DELETE' });
      const data = await res.json();
      if (res.ok) {
        updateRatingSummary(data.rating);
        loadReviews(albumId);
      }
    });
  }
}

function reviewRow(r) {
  const row = document.createElement('div');
  row.className = 'review-row';
  row.innerHTML = `
    <div class="review-head">
      <a href="/user/${encodeURIComponent(r.username)}" class="review-user-link">${escapeHtml(r.username)}</a>
      <span class="review-rating">${r.rating}/10</span>
      <span class="review-date">${escapeHtml((r.updatedAt || '').slice(0, 10))}</span>
    </div>
    ${r.body ? `<p class="review-body">${escapeHtml(r.body)}</p>` : ''}
  `;
  row.querySelector('.review-user-link').addEventListener('click', (e) => {
    e.preventDefault();
    navigate(e.currentTarget.getAttribute('href'));
  });
  return row;
}

// Reuses the chart-row/chart-thumb layout the Trending/Top Rated pages use
// (thumbnail + info + a right-aligned figure), just with the album's own
// rating/review text instead of a play/view count - same shape of data.
function profileReviewRow(r) {
  const row = document.createElement('div');
  row.className = 'chart-row profile-review-row';

  const thumb = posterWrap(r.albumCoverArtUrl, r.albumTitle);
  thumb.classList.add('chart-thumb');
  row.appendChild(thumb);

  const info = document.createElement('div');
  info.className = 'chart-info';
  info.innerHTML = `
    <div class="chart-title">${escapeHtml(r.albumTitle)}</div>
    <div class="chart-meta">${escapeHtml(r.albumArtist || '')}</div>
    ${r.body ? `<p class="review-body">${escapeHtml(r.body)}</p>` : ''}
  `;
  row.appendChild(info);

  const rating = document.createElement('div');
  rating.className = 'chart-views';
  rating.innerHTML = `${r.rating}/10<br /><span class="review-date">${escapeHtml((r.updatedAt || '').slice(0, 10))}</span>`;
  row.appendChild(rating);

  row.addEventListener('click', () => navigate(`/album/${r.albumId}`));
  return row;
}

// Same row shape as profileReviewRow, but for the homepage's site-wide feed
// (not one person's page) - so who wrote it has to be shown too, as a second
// clickable target alongside the row's own album click, hence stopPropagation
// on the username link so it doesn't also fire the row's navigate-to-album.
function recentReviewRow(r) {
  const row = document.createElement('div');
  row.className = 'chart-row profile-review-row';

  const thumb = posterWrap(r.albumCoverArtUrl, r.albumTitle);
  thumb.classList.add('chart-thumb');
  row.appendChild(thumb);

  const info = document.createElement('div');
  info.className = 'chart-info';
  info.innerHTML = `
    <div class="chart-title">${escapeHtml(r.albumTitle)}</div>
    <div class="chart-meta">${escapeHtml(r.albumArtist || '')} &middot; reviewed by <a href="/user/${encodeURIComponent(r.username)}" class="review-user-link">${escapeHtml(r.username)}</a></div>
    ${r.body ? `<p class="review-body">${escapeHtml(r.body)}</p>` : ''}
  `;
  row.appendChild(info);
  info.querySelector('.review-user-link').addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
    navigate(e.currentTarget.getAttribute('href'));
  });

  const rating = document.createElement('div');
  rating.className = 'chart-views';
  rating.textContent = `${r.rating}/10`;
  row.appendChild(rating);

  row.addEventListener('click', () => navigate(`/album/${r.albumId}`));
  return row;
}

// --- Watchlist ("My Albums") toggle button, shared by album and artist
// pages. Takes the container element itself (not an id string) and scopes
// every lookup to it via querySelector, same reasoning as wireShareLinks -
// showOnly() hides a previous page's DOM without removing it, so a bare
// getElementById could silently grab a stale hidden page's button if both
// pages happened to reuse the same id. ---

function renderWatchlistToggleButton(container, itemType, itemId, saved) {
  container.innerHTML = `<button type="button" class="watchlist-toggle-btn${saved ? ' saved' : ''}">${saved ? '✓ Saved to My Albums' : '+ Save to My Albums'}</button>`;
  const btn = container.querySelector('.watchlist-toggle-btn');
  btn.addEventListener('click', async () => {
    btn.disabled = true;
    try {
      const res = await fetch('/api/watchlist', {
        method: saved ? 'DELETE' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ itemType, itemId }),
      });
      if (res.ok) renderWatchlistToggleButton(container, itemType, itemId, !saved);
      else btn.disabled = false;
    } catch {
      btn.disabled = false;
    }
  });
}

async function loadWatchlistToggle(container, itemType, itemId) {
  await currentUserPromise;
  if (!currentUser) {
    container.innerHTML = '<button type="button" class="watchlist-toggle-btn">+ Save to My Albums</button>';
    container.querySelector('.watchlist-toggle-btn').addEventListener('click', () => openAuthModal('login'));
    return;
  }
  try {
    const res = await fetch(`/api/watchlist/status?itemType=${itemType}&itemId=${encodeURIComponent(itemId)}`);
    const data = await res.json();
    renderWatchlistToggleButton(container, itemType, itemId, !!data.saved);
  } catch {
    // leave it empty rather than show a button that doesn't actually work
  }
}

async function loadMyAlbumsSection() {
  const body = document.getElementById('ma-albums-body');
  const url = '/api/watchlist/albums';
  try {
    const res = await fetch(url);
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      body.innerHTML = '<p class="empty">No saved albums yet - hit "Save to My Albums" on any album page.</p>';
      return;
    }
    body.innerHTML = `
      <div class="grid" id="ma-albums-grid"></div>
      <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="ma-albums-load-more">Load more</button></div>
    `;
    const grid = document.getElementById('ma-albums-grid');
    for (const al of items) grid.appendChild(albumCard(al));
    let offset = items.length;
    const total = data.total || 0;
    const button = document.getElementById('ma-albums-load-more');
    button.parentElement.classList.toggle('hidden', offset >= total);
    button.addEventListener('click', async () => {
      const next = await loadPage({ url, grid, button, offset, cardFn: albumCard });
      offset = next.offset;
    });
  } catch (err) {
    body.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

async function loadMyArtistsSection() {
  const body = document.getElementById('ma-artists-body');
  const url = '/api/watchlist/artists';
  try {
    const res = await fetch(url);
    const data = await res.json();
    const items = data.results || [];
    if (!items.length) {
      body.innerHTML = '<p class="empty">No saved artists yet - hit "Save to My Albums" on any artist page.</p>';
      return;
    }
    body.innerHTML = `
      <div class="grid" id="ma-artists-grid"></div>
      <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="ma-artists-load-more">Load more</button></div>
    `;
    const grid = document.getElementById('ma-artists-grid');
    for (const a of items) grid.appendChild(artistCard(a));
    let offset = items.length;
    const total = data.total || 0;
    const button = document.getElementById('ma-artists-load-more');
    button.parentElement.classList.toggle('hidden', offset >= total);
    button.addEventListener('click', async () => {
      const next = await loadPage({ url, grid, button, offset, cardFn: artistCard });
      offset = next.offset;
    });
  } catch (err) {
    body.innerHTML = `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

async function renderMyAlbumsPage() {
  showOnly(myAlbumsPageEl);
  setTitle('My Albums');
  myAlbumsPageEl.innerHTML = '<div class="loading">Loading…</div>';
  await currentUserPromise;
  if (!currentUser) {
    myAlbumsPageEl.innerHTML = `
      <button class="back-btn" id="ma-back-btn">&larr; Back</button>
      <h2 class="section-title">My Albums</h2>
      <p class="empty">Sign in to save albums and artists to your own list.</p>
    `;
    document.getElementById('ma-back-btn').addEventListener('click', () => history.back());
    return;
  }

  myAlbumsPageEl.innerHTML = `
    <button class="back-btn" id="ma-back-btn">&larr; Back</button>
    <h2 class="section-title">My Albums</h2>
    <p class="hint">Your saved albums and artists - private to you.</p>
    <h2 class="section-title">Albums</h2>
    <div id="ma-albums-body"><div class="loading">Loading…</div></div>
    <h2 class="section-title">Artists</h2>
    <div id="ma-artists-body"><div class="loading">Loading…</div></div>
  `;
  document.getElementById('ma-back-btn').addEventListener('click', () => history.back());
  await Promise.all([loadMyAlbumsSection(), loadMyArtistsSection()]);
}

async function renderProfilePage(username) {
  showOnly(profilePageEl);
  profilePageEl.innerHTML = '<div class="loading">Loading…</div>';
  try {
    const [res] = await Promise.all([fetch(`/api/user/${encodeURIComponent(username)}`), currentUserPromise]);
    const data = await res.json();
    if (data.error) throw new Error(data.error);
    setTitle(`${data.username}'s reviews`);
    const isOwnProfile = !!(currentUser && currentUser.username.toLowerCase() === data.username.toLowerCase());

    profilePageEl.innerHTML = `
      <button class="back-btn" id="profile-back-btn">&larr; Back</button>
      <h2 class="section-title">${escapeHtml(data.username)}</h2>
      <p class="hint">Joined ${escapeHtml((data.createdAt || '').slice(0, 10))}</p>
      ${isOwnProfile ? `
        <button type="button" class="auth-link profile-action-link" id="change-password-btn">Change password</button>
        <button type="button" class="auth-link profile-action-link" id="regen-recovery-btn">Get a new account recovery code</button>
      ` : ''}
      <div id="profile-reviews-list"></div>
      <div class="load-more-wrap hidden"><button class="load-more-btn" type="button" id="profile-load-more">Load more</button></div>
    `;
    document.getElementById('profile-back-btn').addEventListener('click', () => history.back());
    if (isOwnProfile) {
      document.getElementById('change-password-btn').addEventListener('click', () => showModal(renderChangePasswordForm));
      document.getElementById('regen-recovery-btn').addEventListener('click', async () => {
        const res = await fetch('/api/auth/recovery-code/regenerate', { method: 'POST' });
        const regen = await res.json();
        if (!res.ok) return;
        showModal(() => renderRecoveryCodeStep(regen.recoveryCode, {
          message: "Any previous recovery code for this account no longer works. Save this new one somewhere safe - it's the only way back in if you forget your password.",
          continueLabel: 'Done',
          onContinue: closeAuthModal,
        }));
      });
    }

    const list = document.getElementById('profile-reviews-list');
    const button = document.getElementById('profile-load-more');
    const url = `/api/user/${encodeURIComponent(username)}/reviews`;
    const first = await loadPage({ url, grid: list, button, offset: 0, cardFn: profileReviewRow });
    if (!first.offset) list.innerHTML = '<p class="empty">No reviews yet.</p>';
    let offset = first.offset;
    button.addEventListener('click', async () => {
      const next = await loadPage({ url, grid: list, button, offset, cardFn: profileReviewRow });
      offset = next.offset;
    });
  } catch (err) {
    profilePageEl.innerHTML = err.message === 'User not found.'
      ? '<p class="error">User not found.</p>'
      : `<p class="error">Failed to load: ${escapeHtml(err.message)}</p>`;
  }
}

async function loadReviews(albumId, offset = 0) {
  const list = document.getElementById('reviews-list');
  const button = document.getElementById('reviews-load-more');
  if (!list) return;
  try {
    // currentUserPromise: renderRateWidget below decides sign-in-prompt vs.
    // the interactive picker off the client-side currentUser variable, which
    // needs to be resolved first or a fresh page load can race it and
    // wrongly render the signed-out state for a signed-in visitor.
    const [res] = await Promise.all([fetch(`/api/album/${albumId}/reviews?offset=${offset}`), currentUserPromise]);
    const data = await res.json();
    const items = data.results || [];

    if (offset === 0) {
      renderRateWidget(albumId, data.yourReview);
      list.innerHTML = items.length ? '' : '<p class="empty">No reviews yet — be the first.</p>';
    }
    for (const r of items) list.appendChild(reviewRow(r));

    const newOffset = offset + items.length;
    const hasMore = newOffset < (data.total || 0);
    if (button) {
      button.onclick = () => loadReviews(albumId, newOffset);
      button.parentElement.classList.toggle('hidden', !hasMore);
    }
  } catch {
    if (offset === 0) list.innerHTML = '<p class="error">Failed to load reviews.</p>';
  }
}

// --- Search-box typeahead: local-only, debounced, race-safe (a slow
// response for an earlier keystroke is discarded if a newer one already
// landed). Deliberately hits /api/suggest, never /api/search - the latter
// can fall through to a several-second MusicBrainz retry on thin results,
// which would make typing feel broken. ---

let suggestTimer = null;
let suggestToken = 0;

function closeSuggest() {
  suggestDropdown.classList.add('hidden');
  suggestDropdown.innerHTML = '';
}

const ROLE_NOUN = { producer: 'Producer', songwriter: 'Songwriter', performer: 'Musician', arrangement: 'Arranger', engineering: 'Engineer' };
function personMeta(p) {
  const bits = [];
  if (p.topCategory && ROLE_NOUN[p.topCategory]) bits.push(ROLE_NOUN[p.topCategory]);
  else if (p.type === 'Group') bits.push('Band');
  else if (p.disambiguation) bits.push(p.disambiguation);
  if (p.credits) bits.push(`${p.credits} album credits`);
  else if (p.albums) bits.push(`${p.albums} albums`);
  return bits.join(' · ');
}

function suggestPersonItem(p) {
  const item = document.createElement('div');
  item.className = 'suggest-item suggest-person';
  item.innerHTML = `
    ${p.imageUrl ? `<img class="suggest-thumb round" src="${escapeHtml(p.imageUrl)}" alt="" onerror="this.remove()" />` : `<div class="suggest-thumb round initial">${escapeHtml((p.name || '?')[0])}</div>`}
    <div class="suggest-text">
      <div class="suggest-title">${escapeHtml(p.name)}</div>
      <div class="suggest-meta">${escapeHtml(personMeta(p))}</div>
    </div>`;
  item.addEventListener('mousedown', (e) => {
    e.preventDefault();
    closeSuggest();
    track('search', `person: ${p.name}`);
    navigate(`/artist/${p.id}`);
  });
  return item;
}

function suggestItem(r) {
  const item = document.createElement('div');
  item.className = 'suggest-item';
  item.innerHTML = `
    ${r.coverArtUrl ? `<img class="suggest-thumb" src="${r.coverArtUrl}" alt="" onerror="this.remove()" />` : '<div class="suggest-thumb"></div>'}
    <div class="suggest-text">
      <div class="suggest-title">${escapeHtml(r.title)}</div>
      <div class="suggest-meta">${escapeHtml(r.artist || '')}</div>
    </div>
  `;
  // mousedown (not click) + preventDefault fires before the input's blur
  // would close the dropdown, and keeps focus from ever leaving the input.
  item.addEventListener('mousedown', (e) => {
    e.preventDefault();
    closeSuggest();
    navigate(`/album/${r.id}`);
  });
  return item;
}

input.addEventListener('input', () => {
  clearTimeout(suggestTimer);
  const q = input.value.trim();
  if (!q) {
    closeSuggest();
    return;
  }
  suggestTimer = setTimeout(async () => {
    const myToken = ++suggestToken;
    try {
      const res = await fetch(`/api/suggest?q=${encodeURIComponent(q)}`);
      const data = await res.json();
      if (myToken !== suggestToken) return;
      const items = data.results || [];
      const people = data.people || [];
      if (!items.length && !people.length) {
        closeSuggest();
        return;
      }
      suggestDropdown.innerHTML = '';
      for (const p of people) suggestDropdown.appendChild(suggestPersonItem(p));
      for (const r of items.slice(0, people.length ? 6 : 8)) suggestDropdown.appendChild(suggestItem(r));
      suggestDropdown.classList.remove('hidden');
    } catch {
      closeSuggest();
    }
  }, 200);
});

input.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeSuggest();
});

document.addEventListener('click', (e) => {
  if (!e.target.closest('.search-input-wrap')) closeSuggest();
});

form.addEventListener('submit', (e) => {
  e.preventDefault();
  closeSuggest();
  const q = input.value.trim();
  if (q) track('search', q.slice(0, 100));
  if (q) navigate(`/search?q=${encodeURIComponent(q)}`);
  else navigate('/');
});

homeLink.addEventListener('click', (e) => {
  e.preventDefault();
  navigate('/');
});

for (const link of [navArtists, navRecent, navTrending, navTopRated, navOnThisDay, navInMemoriam]) {
  link.addEventListener('click', (e) => {
    e.preventDefault();
    navigate(link.getAttribute('href'));
  });
}

// Delegated (rather than bound per-tile) since loadDecades()/loadGenres()
// replace these containers' innerHTML on every home render/refresh.
document.getElementById('decades-tiles').addEventListener('click', (e) => {
  const tile = e.target.closest('.browse-tile');
  if (tile) navigate(`/decade/${tile.dataset.value}`);
});
document.getElementById('genres-tiles').addEventListener('click', (e) => {
  const tile = e.target.closest('.browse-tile');
  if (tile) navigate(`/genre?name=${encodeURIComponent(tile.dataset.value)}`);
});

// --- 60-day test tracking: one small beacon per meaningful action. ---
function track(type, detail) {
  try {
    const body = JSON.stringify({ type, path: location.pathname, detail: detail || null });
    if (navigator.sendBeacon) navigator.sendBeacon('/api/event', body);
    else fetch('/api/event', { method: 'POST', body, keepalive: true }).catch(() => {});
  } catch {
    // tracking must never break the page
  }
}
document.addEventListener('click', (e) => {
  const a = e.target.closest('a, .copy-link-btn');
  if (!a) return;
  if (a.matches('.share-link, .copy-link-btn')) return track('share', a.textContent.trim());
  if (a.closest('.credit-summary, .credits-wrap, table.tracks') && a.matches('.artist-link, .name-link')) return track('credit_click', a.textContent.trim());
  const href = a.getAttribute('href') || '';
  if (/^https?:\/\//.test(href) && !href.includes(location.host)) {
    let host = '';
    try { host = new URL(href).hostname.replace(/^www\./, ''); } catch {}
    track('outbound', `${host}: ${a.textContent.trim()}`.slice(0, 120));
  }
}, true);

// Links marked data-spa (new nav, homepage, people pages) navigate in-app.
document.addEventListener('click', (e) => {
  const a = e.target.closest('a[data-spa]');
  if (!a || e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
  e.preventDefault();
  navigate(a.getAttribute('href'));
});
document.getElementById('home-search')?.addEventListener('submit', (e) => {
  e.preventDefault();
  const q = document.getElementById('home-q').value.trim();
  if (!q) return;
  track('search', q.slice(0, 100));
  navigate(`/search?q=${encodeURIComponent(q)}`);
});

// The server puts the album's credits in the HTML for search engines; the app renders the same thing.
document.getElementById('ssr-content')?.remove();

route();

if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/sw.js').catch(() => {});
  });
}
