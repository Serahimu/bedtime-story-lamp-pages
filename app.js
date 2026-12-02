const $ = selector => document.querySelector(selector);
const books = new Map();
const audio = $('#voice');
const deviceSpeech = window.speechSynthesis;
const binding = $('#binding');
const guide = $('#guide');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 640px)');
const root = document.documentElement;
const displayButtons = document.querySelectorAll('.display-toggle');
const turnSpeeds = {
  slow: { animationMs: 1100, pauseMs: 3000 },
  standard: { animationMs: 620, pauseMs: 850 },
  fast: { animationMs: 300, pauseMs: 250 }
};
let turnSpeed = 'standard';
let expandedInWindow = false;
let switchingDisplay = false;
let activeBook = null;
let routeVersion = 0;
let pageNumber = 1;
let filter = '全部';
let listening = false;
let utterance = null;
let playbackVersion = 0;
let pendingTurn = null;
let turnAnimation = null;
let lastTrigger = null;
let progress = {};
let latestBook;
try {
  const savedSpeed = localStorage.getItem('lamp.turnSpeed');
  if (Object.hasOwn(turnSpeeds, savedSpeed)) turnSpeed = savedSpeed;
  progress = JSON.parse(localStorage.getItem('lamp.pages') || '{}') || {};
  latestBook = localStorage.getItem('lamp.latest');
} catch { /* Reading also works with browser storage disabled. */ }

function element(tag, css, text) {
  const el = document.createElement(tag);
  if (css) el.className = css;
  if (text != null) el.textContent = text;
  return el;
}
function icon(name) {
  const ns = 'http://www.w3.org/2000/svg';
  const svg = document.createElementNS(ns, 'svg');
  svg.setAttribute('class', 'ic');
  svg.setAttribute('aria-hidden', 'true');
  const use = document.createElementNS(ns, 'use');
  use.setAttribute('href', '#i-' + name);
  svg.append(use);
  return svg;
}
function remembered(book) {
  const n = progress[book.id];
  return Number.isInteger(n) && n > 1 && n < book.pageCount ? n : 1;
}
function linkTo(book, n) { return '#read/' + book.id + '/' + n; }
function asset(book, n, audioFile = false) {
  const file = String(n).padStart(2, '0');
  return './books/' + book.id + '/' + (audioFile ? 'audio/' + file + '.mp3' : file + '.webp');
}
function drawShelf() {
  const catalog = $('#catalog');
  const { pauseMs, animationMs } = turnSpeeds[turnSpeed];
  const secondsBetweenPages = (pauseMs + (reduceMotion.matches ? 0 : animationMs)) / 1000;
  const matches = [...books.values()].filter(book => filter === '全部' || filter === book.theme);
  const cards = matches.map(book => {
    const n = remembered(book);
    const link = element('a', 'book-card');
    link.href = linkTo(book, n);
    link.setAttribute('aria-label', (n > 1 ? '繼續閱讀' : '翻開') + '《' + book.title + '》');
    const frame = element('div', 'book-cover');
    const img = element('img');
    img.loading = 'lazy';
    img.src = './books/' + book.id + '/thumbnail.webp';
    img.alt = '';
    img.decoding = 'async';
    frame.append(img);
    if (n > 1) {
      const flag = element('span', 'resume-flag', '讀到第 ' + n + ' 頁');
      flag.prepend(icon('bookmark'));
      frame.append(flag);
    }
    const meta = element('div', 'meta');
    const minutes = Math.max(1, Math.round((book.readingSeconds + (book.pageCount - 1) * secondsBetweenPages) / 60));
    meta.append(icon('time'), '約 ' + minutes + ' 分鐘', element('span', 'dot', '·'), book.age);
    link.append(frame, element('h3', 'book-name', book.title), meta, element('p', 'book-blurb', book.blurb));
    return link;
  });
  catalog.replaceChildren(...cards);
  catalog.setAttribute('aria-busy', 'false');
  $('#book-count').textContent = matches.length + ' 本繪本';
  const featured = books.get(latestBook);
  const resume = featured && remembered(featured) > 1;
  const hero = $('#hero-read');
  hero.href = resume ? linkTo(featured, remembered(featured)) : linkTo(books.values().next().value, 1);
  hero.querySelector('span').textContent = resume ? '繼續上次的故事' : '翻開今晚的繪本';
  if (resume) hero.setAttribute('aria-label', '繼續閱讀《' + featured.title + '》');
  else hero.removeAttribute('aria-label');
}

function clearPlayback() {
  playbackVersion++;
  clearTimeout(pendingTurn?.timer);
  pendingTurn = null;
  audio.onended = null;
  audio.onerror = null;
  audio.pause();
  if (utterance) {
    utterance.onend = null;
    utterance.onerror = null;
    deviceSpeech.cancel();
    utterance = null;
  }
  $('#audio-message').textContent = '';
}
function showMode(value) {
  listening = value;
  $('#listen').setAttribute('aria-pressed', String(value));
  $('#parent').setAttribute('aria-pressed', String(!value));
}
function parentMode() {
  clearPlayback();
  showMode(false);
}
function scheduleNextPage(endedAt = performance.now()) {
  clearTimeout(pendingTurn?.timer);
  const ticket = playbackVersion;
  const remaining = Math.max(0, endedAt + turnSpeeds[turnSpeed].pauseMs - performance.now());
  const timer = setTimeout(() => {
    if (ticket === playbackVersion && listening) goToPage(pageNumber + 1);
  }, remaining);
  pendingTurn = { endedAt, timer };
}
function startVoice() {
  if (!activeBook || !listening) return;
  const ticket = playbackVersion;
  const fail = message => {
    if (ticket !== playbackVersion) return;
    parentMode();
    $('#audio-message').textContent = message;
  };
  const ended = () => {
    if (ticket !== playbackVersion || !listening) return;
    if (pageNumber === activeBook.pages.length) {
      parentMode();
      return;
    }
    scheduleNextPage();
  };
  if (!activeBook.hasNarration) {
    const voices = (deviceSpeech?.getVoices() || []).filter(voice => voice.localService);
    const voice = voices.find(v => /^(zh|cmn).*(TW|Hant)(-|$)/i.test(v.lang) && !/HK|MO/i.test(v.lang)) ||
      voices.find(v => /^(cmn|zh(-CN|-Hans|-SG|$))/i.test(v.lang));
    if (!voice) {
      fail('這台裝置目前沒有可用的中文語音，可以用「我來講」繼續共讀。');
      return;
    }
    utterance = new SpeechSynthesisUtterance(activeBook.pages[pageNumber - 1].text.replace(/\n/g, ''));
    utterance.voice = voice;
    utterance.lang = voice.lang;
    utterance.rate = .92;
    utterance.onend = () => { if (ticket === playbackVersion) utterance = null; ended(); };
    utterance.onerror = () => fail('裝置語音暫時無法使用，可以用「我來講」繼續共讀。');
    try { deviceSpeech.speak(utterance); }
    catch { fail('裝置語音暫時無法使用，可以用「我來講」繼續共讀。'); }
    return;
  }
  const audioFailed = () => fail('這一頁的聲音暫時無法播放。點「聽故事」可以重試。');
  audio.src = asset(activeBook, pageNumber, true);
  audio.onerror = audioFailed;
  audio.onended = () => { if (audio.ended) ended(); };
  audio.play().catch(error => {
    if (error.name !== 'AbortError') audioFailed();
  });
}

function storyParagraphs(page) {
  return page.text.split(/\n\s*\n/u).map(text => {
    const paragraph = element('p', text === page.sound ? 'story-sound' : null);
    for (const part of text.split(/(「[^」]*」)/u)) {
      if (part) paragraph.append(part.startsWith('「') ? element('span', 'spoken', part) : part);
    }
    return paragraph;
  });
}

function drawPage() {
  const page = activeBook.pages[pageNumber - 1];
  const last = activeBook.pages.length;
  $('#art').src = asset(activeBook, pageNumber);
  $('#art').alt = page.alt;
  $('#page-text').replaceChildren(...storyParagraphs(page));
  $('#folio').textContent = String(pageNumber).padStart(2, '0');
  $('#page-numbers').textContent = pageNumber + ' / ' + last;
  $('#prev').disabled = pageNumber === 1;
  $('#next').disabled = pageNumber === last;
  $('#book-end').hidden = pageNumber !== last;
  progress[activeBook.id] = pageNumber;
  latestBook = activeBook.id;
  try {
    localStorage.setItem('lamp.pages', JSON.stringify(progress));
    localStorage.setItem('lamp.latest', latestBook);
  } catch { /* A bookmark is optional. */ }
  for (const n of [pageNumber + 1, pageNumber - 1]) {
    if (n > 0 && n <= last) new Image().src = asset(activeBook, n);
  }
}
function copyLeaf(selector) {
  const copy = binding.querySelector(':scope > ' + selector).cloneNode(true);
  for (const node of copy.querySelectorAll('[id]')) node.removeAttribute('id');
  return copy;
}
function finishAnimation() {
  if (!turnAnimation) return;
  clearTimeout(turnAnimation.timer);
  turnAnimation.sheet.remove();
  turnAnimation.under?.remove();
  turnAnimation = null;
}
function animateTurn(forward, oldArt, oldWords, onSettled) {
  const mobile = narrow.matches;
  let under;
  const sheet = element('div', 'flip-sheet' + (forward ? '' : ' backwards'));
  const { animationMs } = turnSpeeds[turnSpeed];
  sheet.style.setProperty('--turn-duration', animationMs + 'ms');
  sheet.setAttribute('aria-hidden', 'true');
  const front = element('div', 'flip-face');
  if (mobile) {
    front.append(oldArt, oldWords);
    sheet.append(front);
  } else {
    under = element('div', 'flip-under' + (forward ? '' : ' backwards'));
    under.setAttribute('aria-hidden', 'true');
    under.append(forward ? oldArt : oldWords);
    front.append(forward ? oldWords : oldArt);
    const reverse = element('div', 'flip-face reverse');
    reverse.append(copyLeaf(forward ? '.illustration' : '.writing'));
    sheet.append(front, reverse);
    binding.append(under);
  }
  binding.append(sheet);
  const done = () => {
    if (turnAnimation?.sheet !== sheet) return;
    finishAnimation();
    onSettled();
  };
  turnAnimation = { sheet, under, timer: setTimeout(done, animationMs + 120) };
  sheet.addEventListener('animationend', event => { if (event.target === sheet) done(); });
}
function goToPage(n) {
  if (!activeBook || n < 1 || n > activeBook.pages.length || n === pageNumber) return;
  clearPlayback();
  finishAnimation();
  const ticket = playbackVersion;
  const animate = !reduceMotion.matches;
  const oldArt = animate && copyLeaf('.illustration');
  const oldWords = animate && copyLeaf('.writing');
  const forward = n > pageNumber;
  pageNumber = n;
  history.replaceState(null, '', linkTo(activeBook, n));
  drawPage();
  const settled = () => { if (ticket === playbackVersion && listening) startVoice(); };
  if (animate) animateTurn(forward, oldArt, oldWords, settled);
  else settled();
}
function closeBook() {
  if ($('#reader').hidden) return;
  parentMode();
  finishAnimation();
  audio.removeAttribute('src');
  audio.load();
  activeBook = null;
  $('#reader').hidden = true;
  $('#home').hidden = false;
  document.title = '枕邊故事燈｜睡前繪本書架';
  drawShelf();
  if (lastTrigger === 'hero') $('#hero-read').focus({ preventScroll: true });
  else if (lastTrigger) $('#catalog a[href^="#read/' + lastTrigger + '/"]')?.focus({ preventScroll: true });
}
async function route() {
  const visit = ++routeVersion;
  const requestedHash = location.hash;
  const match = /^#read\/([a-z-]+)(?:\/(\d+))?$/.exec(location.hash);
  const book = match && books.get(match[1]);
  if (!book) {
    closeBook();
    if (location.hash === '#shelf') requestAnimationFrame(() => $('#shelf').scrollIntoView());
    return;
  }
  const n = Math.max(1, Math.min(book.pageCount, Number(match[2]) || 1));
  if (activeBook === book) { goToPage(n); return; }
  parentMode();
  finishAnimation();
  activeBook = null;
  document.title = book.title + '｜枕邊故事燈';
  $('#home').hidden = true;
  $('#reader').hidden = false;
  $('#reading-title').textContent = book.title;
  const notice = $('#book-notice');
  if (!book.pages) {
    $('.reading-desk').hidden = true;
    notice.hidden = false;
    notice.textContent = '正在翻開繪本…';
    try {
      const response = await fetch('./books/' + book.id + '/book.json', { cache: 'no-cache' });
      if (!response.ok) throw Error('Book could not be loaded');
      const data = await response.json();
      if (data.id !== book.id || data.pages.length !== book.pageCount) throw Error('Incomplete book');
      book.pages = data.pages;
    } catch {
      if (visit !== routeVersion || location.hash !== requestedHash) return;
      const retry = element('button', null, '重新載入');
      retry.addEventListener('click', route);
      notice.replaceChildren('這本繪本暫時連不上。', retry);
      return;
    }
    if (visit !== routeVersion || location.hash !== requestedHash) return;
  }
  activeBook = book;
  pageNumber = n;
  notice.hidden = true;
  $('.reading-desk').hidden = false;
  $('#listen').disabled = false;
  $('#listen-label').textContent = '聽故事';
  $('#voice-note').textContent = '';
  if (!book.hasNarration) {
    const canReadAloud = Boolean(deviceSpeech && window.SpeechSynthesisUtterance);
    $('#listen').disabled = !canReadAloud;
    $('#listen-label').textContent = canReadAloud ? '裝置朗讀' : '待配音';
    $('#voice-note').textContent = canReadAloud ? '本書旁白錄製中，可先用裝置的中文語音朗讀。' : '本書旁白錄製中，可以先親子共讀。';
    if (canReadAloud) deviceSpeech.getVoices();
  }
  drawPage();
  window.scrollTo(0, 0);
  $('#reading-title').focus({ preventScroll: true });
}

$('#hero-read').addEventListener('click', () => { lastTrigger = 'hero'; });
$('#catalog').addEventListener('click', event => {
  const card = event.target.closest('a.book-card');
  if (card) lastTrigger = card.hash.split('/')[1];
});
for (const button of document.querySelectorAll('.filters button')) {
  button.addEventListener('click', () => {
    if (!books.size) return;
    filter = button.dataset.theme;
    for (const other of document.querySelectorAll('.filters button')) other.setAttribute('aria-pressed', String(other === button));
    drawShelf();
  });
}
$('#prev').addEventListener('click', () => goToPage(pageNumber - 1));
$('#next').addEventListener('click', () => goToPage(pageNumber + 1));
for (const option of document.querySelectorAll('input[name="turn-speed"]')) {
  option.checked = option.value === turnSpeed;
  option.addEventListener('change', () => {
    turnSpeed = option.value;
    if (pendingTurn) scheduleNextPage(pendingTurn.endedAt);
    try { localStorage.setItem('lamp.turnSpeed', turnSpeed); } catch { /* Keep the choice for this visit. */ }
  });
}
$('#parent').addEventListener('click', parentMode);
$('#listen').addEventListener('click', () => {
  if (listening) return;
  clearPlayback();
  finishAnimation();
  showMode(true);
  startVoice();
});
let down = null;
binding.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  down = [event.clientX, event.clientY];
  binding.setPointerCapture(event.pointerId);
});
binding.addEventListener('pointerup', event => {
  if (!down || !event.isPrimary) return;
  const dx = event.clientX - down[0], dy = event.clientY - down[1];
  down = null;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.4) goToPage(pageNumber + (dx < 0 ? 1 : -1));
});
binding.addEventListener('pointercancel', () => { down = null; });

function nativeFullscreen() {
  return document.fullscreenElement || document.webkitFullscreenElement;
}
function canUseFullscreen() {
  return (document.fullscreenEnabled && root.requestFullscreen) ||
    (document.webkitFullscreenEnabled && root.webkitRequestFullscreen);
}
function syncDisplay() {
  const native = Boolean(nativeFullscreen());
  if (native) expandedInWindow = false;
  const expanded = native || expandedInWindow;
  root.classList.toggle('expanded-view', expanded);
  let label = canUseFullscreen() ? '全螢幕' : '放大顯示';
  if (expanded) label = native ? '離開全螢幕' : '還原顯示';
  for (const button of displayButtons) {
    button.querySelector('use').setAttribute('href', expanded ? '#i-contract' : '#i-expand');
    button.querySelector('span').textContent = label;
    button.setAttribute('aria-label', label);
    button.title = label;
  }
}
async function toggleDisplay() {
  if (switchingDisplay) return;
  switchingDisplay = true;
  const exiting = Boolean(nativeFullscreen());
  try {
    if (exiting) {
      const exit = document.exitFullscreen || document.webkitExitFullscreen;
      await exit.call(document);
    } else if (expandedInWindow || !canUseFullscreen()) {
      expandedInWindow = !expandedInWindow;
    } else if (root.requestFullscreen && document.fullscreenEnabled) {
      await root.requestFullscreen({ navigationUI: 'hide' });
    } else {
      root.webkitRequestFullscreen();
    }
  } catch {
    if (!exiting) expandedInWindow = true;
  } finally {
    switchingDisplay = false;
    syncDisplay();
  }
}
for (const button of displayButtons) button.addEventListener('click', toggleDisplay);
document.addEventListener('fullscreenchange', syncDisplay);
document.addEventListener('webkitfullscreenchange', syncDisplay);
document.addEventListener('webkitfullscreenerror', () => {
  expandedInWindow = true;
  syncDisplay();
});
syncDisplay();

document.addEventListener('keydown', event => {
  if (guide.open || event.altKey || event.ctrlKey || event.metaKey) return;
  if (event.key === 'Escape' && root.classList.contains('expanded-view')) {
    event.preventDefault();
    toggleDisplay();
    return;
  }
  if (!activeBook) return;
  if (event.key === 'ArrowRight' || event.key === 'ArrowLeft') {
    if (event.target.matches('input[name="turn-speed"]')) return;
    event.preventDefault();
    goToPage(pageNumber + (event.key === 'ArrowRight' ? 1 : -1));
  } else if (event.key === 'Escape') location.hash = 'shelf';
});
for (const button of document.querySelectorAll('.guide-open')) {
  button.addEventListener('click', () => {
    if (activeBook && listening) parentMode();
    guide.showModal();
  });
}
guide.addEventListener('click', event => {
  if (event.target !== guide) return;
  const rect = guide.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) guide.close();
});
window.addEventListener('pagehide', parentMode);
document.addEventListener('visibilitychange', () => { if (document.hidden && listening) parentMode(); });
window.addEventListener('hashchange', () => { if (books.size) route(); });

async function loadLibrary() {
  const response = await fetch('./catalog.json', { cache: 'no-cache' });
  if (!response.ok) throw Error('Shelf could not be loaded');
  const catalog = await response.json();
  if (!catalog.length) throw Error('Shelf is empty');
  for (const book of catalog) books.set(book.id, book);
  drawShelf();
  route();
}
function retryLibrary() {
  loadLibrary().catch(() => {
    const note = element('p', 'load-note', '書架暫時連不上。');
    const button = element('button', null, '重新載入');
    button.addEventListener('click', retryLibrary);
    note.append(button);
    $('#catalog').replaceChildren(note);
    $('#catalog').setAttribute('aria-busy', 'false');
  });
}
retryLibrary();
