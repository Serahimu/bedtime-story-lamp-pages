const $ = selector => document.querySelector(selector);
const books = new Map();
let selectedStoryType = '';
const filterBar = $('#shelf-filters');
const storyTypes = filterBar.querySelector('.filter-options');
const bookSearch = $('#book-search');
const clearBookSearch = $('#clear-book-search');
const artStyle = $('#art-style');
const seriesFilter = $('#series-filter');
const audio = $('#voice');
const deviceSpeech = window.speechSynthesis;
const binding = $('#binding');
const leftLeaf = binding.querySelector('.illustration');
const rightLeaf = binding.querySelector('.writing');
const storyArt = $('#art');
const jacketSpread = binding.querySelector('.jacket-spread');
const jacketNotes = binding.querySelector('.jacket-notes');
const guide = $('#guide');
const textMode = $('#text-mode');
const readingLimit = $('#reading-limit');
const stopMode = $('#stop-mode');
const stopBooks = $('#stop-books');
const stopMinutes = $('#stop-minutes');
const playbackActions = $('#playback-actions');
const pauseButton = $('#pause-reading');
const readingProgress = $('#reading-progress');
const progressValue = $('#reading-progress-value');
const stopNote = $('#reading-stop-note');
const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
const narrow = matchMedia('(max-width: 640px)');
const root = document.documentElement;
const displayButtons = document.querySelectorAll('.display-toggle');
const turnSpeeds = {
  slow: { animationMs: 800, pauseMs: 2100, jacketMs: 2400 },
  standard: { animationMs: 450, pauseMs: 560, jacketMs: 1650 },
  fast: { animationMs: 210, pauseMs: 160, jacketMs: 1050 }
};
let turnSpeed = 'standard';
let expandedInWindow = false;
let switchingDisplay = false;
let activeBook = null;
let routeVersion = 0;
let pageNumber = 0;
let nextBook = null;
let continuous = true;
let bookLimit = 1;
let continuousSession = null;
let showZhuyin = true;
let listening = false;
let pausedAt = null;
let resumeNarration = null;
let progressTimer;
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
  continuous = localStorage.getItem('lamp.continuous') !== 'off';
  showZhuyin = localStorage.getItem('lamp.zhuyin') !== 'off';
  const savedPages = JSON.parse(localStorage.getItem('lamp.pages') || '{}');
  if (savedPages && typeof savedPages === 'object' && !Array.isArray(savedPages)) progress = savedPages;
  latestBook = localStorage.getItem('lamp.latest');
  const savedLimit = JSON.parse(localStorage.getItem('lamp.readingLimit'));
  stopMode.value = savedLimit?.mode;
  if (!stopMode.value) stopMode.value = 'none';
  stopMinutes.value = savedLimit?.minutes;
  if (!stopMinutes.value) stopMinutes.value = '15';
  if (Number.isSafeInteger(savedLimit?.books) && savedLimit.books > 0) bookLimit = savedLimit.books;
  stopBooks.value = bookLimit;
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
  return Number.isInteger(n) && n > 1 && n <= book.pageCount ? n : 0;
}
function linkTo(book, n = 0) {
  const position = n === 0 ? 'cover' : n === book.pageCount + 1 ? 'back' : n;
  return '#read/' + book.id + '/' + position;
}
function episodeLabel(book) {
  return 'EP' + String(book.episode).padStart(2, '0');
}
function readingTitle(book) {
  return book.series ? episodeLabel(book) + ' ' + book.title : book.title;
}

function pickNextBook(current) {
  const shelf = [...books.values()];
  if (current.series) {
    return shelf.find(book => book.series === current.series && book.episode === current.episode + 1);
  }
  const unread = shelf.find(book => book !== current && !(progress[book.id] >= 1));
  return unread || shelf[(shelf.indexOf(current) + 1) % shelf.length];
}

function loadBook(book) {
  if (!book.pages && !book.loading) {
    const file = './books/' + book.id + '/book.json' + (book.hasZhuyin ? '?v=10' : '');
    book.loading = fetch(file, { cache: 'no-cache' })
      .then(response => {
        if (!response.ok) throw Error('Book could not be loaded');
        return response.json();
      }).then(data => {
        if (data.id !== book.id || !Array.isArray(data.pages) || data.pages.length !== book.pageCount) throw Error('Incomplete book');
        book.pages = data.pages;
        book.backCoverAlt = data.backCoverAlt;
        book.hasZhuyin = data.pages.every(page => Array.isArray(page.zhuyin) && page.zhuyin.length);
      }).finally(() => { delete book.loading; });
  }
  return book.loading || Promise.resolve();
}
function asset(book, n, audioFile = false) {
  const file = String(n).padStart(2, '0');
  return './books/' + book.id + '/' + (audioFile ? 'audio/' + file + '.mp3' : file + '.webp');
}
function buildShelfFilters(catalog) {
  const displayOrder = ['認識情緒', '生活秩序', '生活認知', '友善與合作', '動手解難', '探索自然'];
  const available = new Set(catalog.map(book => book.storyType).filter(Boolean));
  const values = new Set(['', ...displayOrder.filter(type => available.has(type)), ...available]);
  const options = [...values].map(value => {
    const button = element('button', null, value || '全部');
    button.type = 'button';
    button.value = value;
    button.setAttribute('aria-controls', 'catalog');
    return button;
  });
  storyTypes.replaceChildren(...options);
  const styles = new Set(catalog.map(book => book.artStyle).filter(Boolean));
  artStyle.replaceChildren(new Option('全部風格', ''), ...[...styles].map(style => new Option(style, style)));
  const series = new Set(catalog.map(book => book.series).filter(Boolean));
  seriesFilter.replaceChildren(new Option('全部繪本', ''), ...[...series].map(name => new Option(name, name)));
  filterBar.hidden = false;
}
function matchesKeywords(book, keywords) {
  const text = [book.title, book.blurb, book.theme, book.storyType, book.artStyle, book.series,
    book.series ? episodeLabel(book) : '', book.id].join('\n').normalize('NFKC').toLowerCase();
  return keywords.every(keyword => text.includes(keyword));
}
function drawShelf() {
  const catalog = $('#catalog');
  const { pauseMs, animationMs } = turnSpeeds[turnSpeed];
  const secondsBetweenPages = (pauseMs + (reduceMotion.matches ? 0 : animationMs)) / 1000;
  const keywords = bookSearch.value.normalize('NFKC').toLowerCase().trim().split(/\s+/).filter(Boolean);
  clearBookSearch.hidden = !bookSearch.value;
  const matches = [...books.values()].filter(book =>
    (!selectedStoryType || book.storyType === selectedStoryType) &&
    (!artStyle.value || book.artStyle === artStyle.value) &&
    (!seriesFilter.value || book.series === seriesFilter.value) &&
    (!keywords.length || matchesKeywords(book, keywords)));
  for (const button of storyTypes.querySelectorAll('button')) {
    button.setAttribute('aria-pressed', String(button.value === selectedStoryType));
  }
  const cards = matches.map(book => {
    const n = remembered(book);
    const link = element('a', 'book-card');
    link.href = linkTo(book);
    link.setAttribute('aria-label', '翻開《' + readingTitle(book) + '》');
    const frame = element('div', 'book-cover');
    const img = element('img');
    img.loading = 'lazy';
    img.src = './books/' + book.id + '/thumbnail.webp?v=5';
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
    link.append(frame);
    if (book.storyType || book.series) {
      const category = element('span', 'book-category',
        book.series ? book.series + ' · ' + episodeLabel(book) : book.storyType);
      category.id = 'category-' + book.id;
      link.setAttribute('aria-describedby', category.id);
      link.append(category);
    }
    link.append(element('h3', 'book-name', book.title), meta, element('p', 'book-blurb', book.blurb));
    return link;
  });
  if (!cards.length) cards.push(element('p', 'load-note', '這組條件沒有符合的繪本。'));
  catalog.replaceChildren(...cards);
  catalog.setAttribute('aria-busy', 'false');
  $('#book-count').textContent = matches.length + ' 本繪本';
  const featured = books.get(latestBook);
  const resume = featured && remembered(featured) > 1;
  const hero = $('#hero-read');
  hero.href = linkTo(resume ? featured : books.values().next().value);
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
  resumeNarration = null;
  if (utterance) {
    utterance.onend = null;
    utterance.onerror = null;
    deviceSpeech.cancel();
    if (deviceSpeech.paused) deviceSpeech.resume();
    utterance = null;
  }
  $('#audio-message').textContent = '';
}
function resetContinuousSession() {
  continuousSession = listening && continuous
    ? { startedAt: pausedAt ?? performance.now(), completedBooks: 0, bookFinished: false }
    : null;
}
function elapsedReadingMs() {
  return (pausedAt ?? performance.now()) - continuousSession.startedAt;
}
function formatReadingTime(seconds) {
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function renderReadingProgress() {
  readingProgress.hidden = !listening || (!continuousSession && pausedAt === null);
  let value = '';
  let note = '';
  if (continuousSession) {
    const { completedBooks } = continuousSession;
    if (stopMode.value === 'minutes') {
      const elapsed = Math.floor(elapsedReadingMs() / 1000);
      const total = Number(stopMinutes.value) * 60;
      value = '已朗讀 ' + formatReadingTime(elapsed) + ' / ' + formatReadingTime(total);
      if (elapsed < total) value += ' · 剩 ' + formatReadingTime(total - elapsed);
      note = elapsed >= total ? '時間已到，讀完這本就停' : '時間到了會念完當時那本再停';
    } else if (stopMode.value === 'books') {
      value = '已讀 ' + completedBooks + ' / ' + bookLimit + ' 本';
      note = completedBooks >= bookLimit ? '本數已達標，停在這本封底' : '讀完第 ' + bookLimit + ' 本就停';
    } else {
      value = '已讀 ' + completedBooks + ' 本';
      note = '持續朗讀';
    }
    if (activeBook?.series && !pickNextBook(activeBook)) note = '這是系列最後一本，讀完就停';
  }
  if (pausedAt !== null) note = note ? '已暫停 · ' + note : '已暫停';
  if (progressValue.textContent !== value) progressValue.textContent = value;
  if (stopNote.textContent !== note) stopNote.textContent = note;
}
function syncReadingProgress() {
  clearInterval(progressTimer);
  renderReadingProgress();
  if (continuousSession && stopMode.value === 'minutes' && pausedAt === null) {
    progressTimer = setInterval(renderReadingProgress, 1000);
  }
}
function showMode(value) {
  listening = value;
  pausedAt = null;
  resetContinuousSession();
  $('#listen').setAttribute('aria-pressed', String(value));
  $('#parent').setAttribute('aria-pressed', String(!value));
  if (!value && playbackActions.contains(document.activeElement)) $('#listen').focus({ preventScroll: true });
  playbackActions.hidden = !value;
  pauseButton.textContent = '暫停';
  syncReadingProgress();
}
function parentMode() {
  clearPlayback();
  showMode(false);
}
function stopAtReadingLimit() {
  if (!continuousSession) return false;
  let message;
  if (stopMode.value === 'books' && continuousSession.completedBooks >= bookLimit) {
    message = '已讀完 ' + continuousSession.completedBooks + ' 本，朗讀已停止。';
  } else if (stopMode.value === 'minutes' && elapsedReadingMs() >= Number(stopMinutes.value) * 60_000) {
    message = '已達 ' + stopMinutes.value + ' 分鐘，這本已讀完。';
  }
  if (!message) return false;
  parentMode();
  $('#audio-message').textContent = message;
  return true;
}
function scheduleNextPage(endedAt = pausedAt ?? performance.now()) {
  clearTimeout(pendingTurn?.timer);
  pendingTurn = { endedAt, timer: null };
  if (pausedAt !== null) return;
  const ticket = playbackVersion;
  const atBack = pageNumber === activeBook.pageCount + 1;
  const delay = atBack ? turnSpeeds[turnSpeed].jacketMs : turnSpeeds[turnSpeed].pauseMs;
  const remaining = Math.max(0, endedAt + delay - performance.now());
  pendingTurn.timer = setTimeout(() => {
    if (ticket !== playbackVersion || !listening) return;
    if (atBack) { if (continuous) openNextBook(true); }
    else goToPage(pageNumber + 1);
  }, remaining);
}
function pauseReading() {
  if (!listening || pausedAt !== null) return;
  pausedAt = performance.now();
  clearTimeout(pendingTurn?.timer);
  audio.pause();
  if (utterance) deviceSpeech.pause();
  $('#audio-message').textContent = '';
  pauseButton.textContent = '繼續';
  syncReadingProgress();
}
function resumeReading() {
  const pausedFor = performance.now() - pausedAt;
  if (continuousSession) continuousSession.startedAt += pausedFor;
  pausedAt = null;
  pauseButton.textContent = '暫停';
  syncReadingProgress();
  if (pageNumber === activeBook.pageCount + 1 && stopAtReadingLimit()) return;
  if (pendingTurn) scheduleNextPage(pendingTurn.endedAt + pausedFor);
  else if (resumeNarration) resumeNarration();
  else if (!turnAnimation) startVoice();
}
function startVoice() {
  if (!activeBook || !listening || pausedAt !== null) return;
  if (pageNumber === activeBook.pageCount + 1) {
    if (stopAtReadingLimit()) return;
    if (!continuous || !nextBook) { parentMode(); return; }
    const ticket = playbackVersion;
    const jackets = jacketSpread.querySelectorAll('.jacket-image');
    Promise.allSettled([...jackets].map(img => img.decode?.())).then(() => {
      if (ticket === playbackVersion && listening && continuous && !pendingTurn) scheduleNextPage();
    });
    return;
  }
  if (pageNumber === 0) { goToPage(1, true); return; }
  const ticket = playbackVersion;
  const fail = message => {
    if (ticket !== playbackVersion) return;
    parentMode();
    $('#audio-message').textContent = message;
  };
  const ended = () => {
    if (ticket !== playbackVersion || !listening) return;
    resumeNarration = null;
    if (continuousSession && !continuousSession.bookFinished && pageNumber === activeBook.pageCount) {
      continuousSession.completedBooks++;
      continuousSession.bookFinished = true;
      renderReadingProgress();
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
    resumeNarration = () => deviceSpeech.resume();
    try { deviceSpeech.speak(utterance); }
    catch { fail('裝置語音暫時無法使用，可以用「我來講」繼續共讀。'); }
    return;
  }
  const audioFailed = () => fail('這一頁的聲音暫時無法播放。點「AI 朗讀」可以重試。');
  audio.src = asset(activeBook, pageNumber, true);
  audio.onerror = audioFailed;
  audio.onended = () => { if (audio.ended) ended(); };
  resumeNarration = () => {
    audio.play().catch(error => {
      if (error.name !== 'AbortError') audioFailed();
    });
  };
  resumeNarration();
}

function phoneticText(text, readings) {
  if (!readings) return text;
  const result = document.createDocumentFragment();
  let phrase;
  // Keep opening and closing punctuation on the same line as the character it belongs to.
  const units = /([「『（《]*)(\p{Script=Han})([，。！？、：；」』）》]*)|([^])/gu;
  for (const [, before, character, after, other] of text.matchAll(units)) {
    if (!character) {
      phrase = null;
      result.append(other === '\n' ? element('span', 'story-break', other) : other);
      continue;
    }
    const entry = readings.next().value;
    if (!entry) { result.append(before, character, after); continue; }
    if (!phrase) {
      phrase = element('span', 'phonetic-phrase');
      result.append(phrase);
    }
    const tone = entry.sound.match(/[˙ˊˇˋ]/u)?.[0];
    const ruby = element('ruby', 'phonetic-char', character);
    const rt = element('rt', tone === '˙' ? 'neutral' : null);
    rt.append(element('span', 'phonetic-letters', [...entry.sound.replace(/[˙ˊˇˋ]/u, '')].join('\n')));
    if (tone) rt.append(element('span', 'phonetic-tone', tone));
    ruby.append(rt);
    phrase.append(before, ruby, after);
    if (entry.last) phrase = null;
  }
  return result;
}
function storyParagraphs(page) {
  const readings = activeBook.hasZhuyin ? page.zhuyin.flatMap(phrase =>
    phrase.trim().split(/\s+/u).map((sound, index, sounds) => ({ sound, last: index === sounds.length - 1 }))
  ).values() : null;
  return page.text.split(/\n\s*\n/u).map(text => {
    const paragraph = element('p', text === page.sound ? 'story-sound' : null);
    const print = readings ? element('span') : paragraph;
    if (readings) {
      print.setAttribute('aria-hidden', 'true');
      paragraph.append(element('span', 'screen-reader-copy', text), print);
    }
    for (const part of text.split(/(「[^」]*」)/u)) {
      if (!part) continue;
      const content = phoneticText(part, readings);
      if (part.startsWith('「')) {
        const spoken = element('span', 'spoken');
        spoken.append(content);
        print.append(spoken);
      } else print.append(content);
    }
    return paragraph;
  });
}

function rememberPosition() {
  if (pageNumber === 0) return;
  try {
    const stored = JSON.parse(localStorage.getItem('lamp.pages') || '{}');
    if (stored && typeof stored === 'object' && !Array.isArray(stored)) Object.assign(progress, stored);
  } catch { /* Keep in-session history when storage is unavailable. */ }
  if (pageNumber > activeBook.pageCount && !(progress[activeBook.id] >= 1)) return;
  progress[activeBook.id] = pageNumber;
  latestBook = activeBook.id;
  try {
    localStorage.setItem('lamp.pages', JSON.stringify(progress));
    localStorage.setItem('lamp.latest', latestBook);
  } catch { /* A bookmark is optional. */ }
}
function spreadAt(book, number) {
  if (number === 0) return 'cover';
  return number === book.pageCount + 1 ? 'back' : 'story';
}
function jacketUrl(book, back = false) {
  return './books/' + book.id + '/' + (back ? 'back-cover.webp' : 'front-cover.webp');
}
function coverLeaf(book, back = false) {
  const panel = element(back ? 'div' : 'button', back ? 'jacket-panel' : 'jacket-panel open-jacket');
  const url = jacketUrl(book, back);
  panel.style.setProperty('--jacket-art', 'url("' + url + '")');
  if (!back) {
    panel.type = 'button';
    panel.setAttribute('aria-label', '翻開《' + book.title + '》');
    panel.style.backgroundImage = 'url("./books/' + book.id + '/thumbnail.webp?v=5")';
  }
  const img = element('img', 'jacket-image');
  img.src = url;
  img.draggable = false;
  img.alt = back ? ('《' + book.title + '》封底。' + (book.backCoverAlt || '')) : ('《' + book.title + '》封面');
  panel.append(img);
  return panel;
}
function drawPage() {
  const last = activeBook.pageCount;
  const spread = spreadAt(activeBook, pageNumber);
  const isStory = spread === 'story';
  binding.dataset.spread = spread;
  rememberPosition();
  nextBook = spread === 'back' ? pickNextBook(activeBook) : null;
  const isSeriesEnd = spread === 'back' && !nextBook;
  binding.toggleAttribute('data-series-end', isSeriesEnd);
  jacketSpread.hidden = isStory;
  jacketNotes.hidden = isStory;
  // The first page stays in the grid under the jackets so the book keeps its printed size.
  const page = activeBook.pages[isStory ? pageNumber - 1 : 0];
  $('#page-text').replaceChildren(...storyParagraphs(page));
  const bookmark = remembered(activeBook);
  const resume = $('#resume-page');
  resume.hidden = spread !== 'cover' || !bookmark;
  if (!resume.hidden) resume.textContent = '從書籤繼續 · 第 ' + bookmark + ' 頁';
  $('#jacket-captions').hidden = spread !== 'back';
  $('#jacket-captions > span').textContent = isSeriesEnd ? '系列完' : '這本的封底';
  $('#next-title').hidden = !nextBook;
  $('#page-status').classList.toggle('cover-status', spread !== 'story');
  $('#prev').disabled = pageNumber === 0;
  $('#next').disabled = isSeriesEnd;
  $('#next').setAttribute('aria-label', nextBook ? '翻開下一本《' + readingTitle(nextBook) + '》' : '下一頁');
  if (isStory) {
    storyArt.src = asset(activeBook, pageNumber);
    storyArt.alt = page.alt;
    $('#folio').textContent = String(pageNumber).padStart(2, '0');
    $('#page-numbers').textContent = pageNumber + ' / ' + last;
  } else {
    jacketSpread.replaceChildren(coverLeaf(activeBook, spread === 'back'));
    jacketNotes.querySelector('.jacket-blurb').textContent = (nextBook || activeBook).blurb;
    $('#page-numbers').textContent = spread === 'cover' ? '封面' : '封底';
    if (nextBook) {
      jacketSpread.append(coverLeaf(nextBook));
      $('#next-title').textContent = '下一本《' + readingTitle(nextBook) + '》';
      loadBook(nextBook).catch(() => { /* A click can retry the prefetch. */ });
    }
  }
  for (const n of [pageNumber + 1, pageNumber - 1]) {
    if (n > 0 && n <= last) new Image().src = asset(activeBook, n);
  }
  if (pageNumber === last) {
    new Image().src = jacketUrl(activeBook, true);
    const following = pickNextBook(activeBook);
    if (following) new Image().src = jacketUrl(following);
  }
}
function copyForTurn(node) {
  const copy = node.cloneNode(true);
  copy.removeAttribute('id');
  for (const child of copy.querySelectorAll('[id]')) child.removeAttribute('id');
  copy.inert = true;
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
    reverse.append(copyForTurn(forward ? leftLeaf : rightLeaf));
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
function captureJacket(forward) {
  let face = binding;
  if (!narrow.matches) {
    if (binding.dataset.spread === 'story') face = forward ? rightLeaf : leftLeaf;
    else face = forward ? jacketSpread.lastElementChild : jacketSpread.firstElementChild;
  }
  return { rect: face.getBoundingClientRect(), copy: copyForTurn(face) };
}
function animateJacket(snapshot, forward, onSettled) {
  const rect = binding.getBoundingClientRect();
  const sheet = element('div', 'jacket-turn' + (forward ? '' : ' backwards'));
  sheet.setAttribute('aria-hidden', 'true');
  sheet.style.left = (snapshot.rect.left - rect.left) + 'px';
  sheet.style.top = (snapshot.rect.top - rect.top) + 'px';
  sheet.style.width = snapshot.rect.width + 'px';
  sheet.style.height = snapshot.rect.height + 'px';
  const ms = turnSpeeds[turnSpeed].animationMs;
  sheet.style.setProperty('--turn-duration', ms + 'ms');
  sheet.append(snapshot.copy);
  binding.append(sheet);
  const done = () => {
    if (turnAnimation?.sheet !== sheet) return;
    finishAnimation();
    onSettled();
  };
  turnAnimation = { sheet, timer: setTimeout(done, ms + 100) };
  sheet.addEventListener('animationend', event => { if (event.target === sheet) done(); });
}
function goToPage(n, immediateVoice = false, book = activeBook) {
  if (!activeBook || n < 0 || n > book.pageCount + 1 || (book === activeBook && n === pageNumber)) return;
  clearPlayback();
  finishAnimation();
  const ticket = playbackVersion;
  const animate = !reduceMotion.matches;
  const changingBook = activeBook !== book;
  const forward = changingBook || n > pageNumber || (book === nextBook && n === 1);
  const jacket = animate && (binding.dataset.spread !== 'story' || spreadAt(book, n) !== 'story');
  const snapshot = jacket && captureJacket(forward);
  const oldArt = animate && !jacket && copyForTurn(leftLeaf);
  const oldWords = animate && !jacket && copyForTurn(rightLeaf);
  const focusedOnCover = binding.contains(document.activeElement);
  activeBook = book;
  pageNumber = n;
  if (changingBook) configureBook();
  history.replaceState(null, '', linkTo(activeBook, n));
  drawPage();
  if (focusedOnCover) $('#next').focus({ preventScroll: true });
  const settled = () => { if (!immediateVoice && ticket === playbackVersion && listening) startVoice(); };
  if (jacket) animateJacket(snapshot, forward, settled);
  else if (animate) animateTurn(forward, oldArt, oldWords, settled);
  else settled();
  if (immediateVoice && listening) startVoice();
}
async function openNextBook(automatic = false) {
  if (!activeBook || !nextBook || pageNumber !== activeBook.pageCount + 1) return;
  if (automatic && pausedAt !== null) return;
  if (stopAtReadingLimit() && automatic) return;
  const target = nextBook;
  const hash = location.hash;
  clearPlayback();
  const ticket = playbackVersion;
  if (!target.pages) {
    $('#audio-message').textContent = '正在翻開《' + target.title + '》…';
    try { await loadBook(target); }
    catch {
      if (ticket !== playbackVersion || location.hash !== hash || (automatic && pausedAt !== null)) return;
      parentMode();
      $('#audio-message').textContent = '下一本暫時連不上。點右側封面可以重試。';
      return;
    }
  }
  if (ticket !== playbackVersion || location.hash !== hash) return;
  if (automatic && (pausedAt !== null || stopAtReadingLimit())) return;
  if (continuousSession) continuousSession.bookFinished = false;
  goToPage(1, false, target);
}
function turnBy(delta) {
  if (!activeBook) return;
  if (delta === 1 && pageNumber === activeBook.pageCount + 1) openNextBook();
  else goToPage(pageNumber + delta);
}
function configureBook() {
  document.title = readingTitle(activeBook) + '｜枕邊故事燈';
  $('#reading-title').textContent = readingTitle(activeBook);
  textMode.hidden = !activeBook.hasZhuyin;
  binding.toggleAttribute('data-annotated', activeBook.hasZhuyin);
  $('#reader').classList.toggle('with-zhuyin', activeBook.hasZhuyin && showZhuyin);
  textMode.querySelector(showZhuyin ? '[value="on"]' : '[value="off"]').checked = true;
  const canReadLocally = Boolean(deviceSpeech && window.SpeechSynthesisUtterance);
  $('#listen').disabled = !activeBook.hasNarration && !canReadLocally;
  $('#voice-note').textContent = '';
  if (!activeBook.hasNarration) {
    $('#voice-note').textContent = canReadLocally ? '本書的正式旁白製作中，AI 朗讀會使用裝置的中文語音。' : '本書旁白錄製中，可以先親子共讀。';
    if (canReadLocally) deviceSpeech.getVoices();
  }
  renderReadingProgress();
}
function closeBook() {
  if ($('#reader').hidden) return;
  parentMode();
  finishAnimation();
  audio.removeAttribute('src');
  audio.load();
  activeBook = null;
  nextBook = null;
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
  const match = /^#read\/([a-z-]+)(?:\/(cover|back|\d+))?$/.exec(location.hash);
  const book = match && books.get(match[1]);
  if (!book) {
    const series = [...seriesFilter.options].find(option =>
      option.value && requestedHash === '#series/' + encodeURIComponent(option.value));
    if (series) {
      seriesFilter.value = series.value;
      selectedStoryType = '';
      artStyle.value = '';
      bookSearch.value = '';
      if ($('#reader').hidden) drawShelf();
    }
    closeBook();
    if (series || requestedHash === '#shelf') requestAnimationFrame(() => $('#shelf').scrollIntoView());
    return;
  }
  const n = match[2] === 'back' ? book.pageCount + 1 : Math.min(book.pageCount + 1, Number(match[2]) || 0);
  if (activeBook === book) { goToPage(n); return; }
  parentMode();
  finishAnimation();
  activeBook = null;
  document.title = readingTitle(book) + '｜枕邊故事燈';
  $('#home').hidden = true;
  $('#reader').hidden = false;
  $('#reading-title').textContent = readingTitle(book);
  const notice = $('#book-notice');
  if (!book.pages) {
    $('.reading-desk').hidden = true;
    notice.hidden = false;
    notice.textContent = '正在翻開繪本…';
    try {
      await loadBook(book);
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
  configureBook();
  drawPage();
  window.scrollTo(0, 0);
  $('#reading-title').focus({ preventScroll: true });
}

$('#hero-read').addEventListener('click', () => { lastTrigger = 'hero'; });
$('#catalog').addEventListener('click', event => {
  const card = event.target.closest('a.book-card');
  if (card) lastTrigger = card.hash.split('/')[1];
});
storyTypes.addEventListener('click', event => {
  const button = event.target.closest('button');
  if (!button) return;
  selectedStoryType = button.value;
  drawShelf();
});
bookSearch.addEventListener('input', drawShelf);
clearBookSearch.addEventListener('click', () => {
  bookSearch.value = '';
  bookSearch.focus();
  drawShelf();
});
artStyle.addEventListener('change', drawShelf);
seriesFilter.addEventListener('change', drawShelf);
$('#prev').addEventListener('click', () => turnBy(-1));
$('#next').addEventListener('click', () => turnBy(1));
$('#resume-page').addEventListener('click', () => { if (activeBook) goToPage(remembered(activeBook)); });
textMode.addEventListener('change', event => {
  showZhuyin = event.target.value === 'on';
  $('#reader').classList.toggle('with-zhuyin', showZhuyin);
  try { localStorage.setItem('lamp.zhuyin', event.target.value); } catch { /* The selection still applies for this visit. */ }
});
const continuousSwitch = $('#continuous');
continuousSwitch.checked = continuous;
function syncReadingLimit() {
  readingLimit.hidden = !continuous;
  stopBooks.parentElement.hidden = stopMode.value !== 'books';
  stopMinutes.hidden = stopMode.value !== 'minutes';
}
syncReadingLimit();
continuousSwitch.addEventListener('change', () => {
  continuous = continuousSwitch.checked;
  resetContinuousSession();
  syncReadingLimit();
  syncReadingProgress();
  try { localStorage.setItem('lamp.continuous', continuous ? 'on' : 'off'); } catch { /* Session preference still applies. */ }
  if (!continuous && activeBook && pageNumber === activeBook.pageCount + 1) parentMode();
});
readingLimit.addEventListener('change', () => {
  const count = stopBooks.valueAsNumber;
  if (Number.isSafeInteger(count) && count > 0) bookLimit = count;
  stopBooks.value = bookLimit;
  syncReadingLimit();
  syncReadingProgress();
  try {
    localStorage.setItem('lamp.readingLimit', JSON.stringify({ mode: stopMode.value, books: bookLimit, minutes: stopMinutes.value }));
  } catch { /* Session preference still applies. */ }
  if (pausedAt === null && activeBook && pageNumber === activeBook.pageCount + 1) stopAtReadingLimit();
});
for (const option of document.querySelectorAll('input[name="turn-speed"]')) {
  option.checked = option.value === turnSpeed;
  option.addEventListener('change', () => {
    turnSpeed = option.value;
    if (pendingTurn) scheduleNextPage(pendingTurn.endedAt);
    try { localStorage.setItem('lamp.turnSpeed', turnSpeed); } catch { /* Keep the choice for this visit. */ }
  });
}
$('#parent').addEventListener('click', parentMode);
pauseButton.addEventListener('click', () => { if (pausedAt === null) pauseReading(); else resumeReading(); });
$('#stop-reading').addEventListener('click', () => {
  parentMode();
  $('#audio-message').textContent = '已停止朗讀。';
});
$('#listen').addEventListener('click', () => {
  if (pausedAt !== null) { resumeReading(); return; }
  if (listening) return;
  clearPlayback();
  finishAnimation();
  showMode(true);
  startVoice();
});
let down = null;
let swiped = false;
binding.addEventListener('pointerdown', event => {
  if (!event.isPrimary || event.button !== 0) return;
  swiped = false;
  down = [event.clientX, event.clientY];
  if (!event.target.closest('button')) binding.setPointerCapture(event.pointerId);
});
binding.addEventListener('pointerup', event => {
  if (!down || !event.isPrimary) return;
  const dx = event.clientX - down[0], dy = event.clientY - down[1];
  down = null;
  if (Math.abs(dx) > 40 && Math.abs(dx) > Math.abs(dy) * 1.4) {
    swiped = true;
    turnBy(dx < 0 ? 1 : -1);
  }
});
binding.addEventListener('pointercancel', () => { down = null; });
binding.addEventListener('click', event => {
  if (event.target.closest('.open-jacket, #next-title') && (!swiped || event.detail === 0)) turnBy(1);
});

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
    if (event.target.matches('input, select')) return;
    event.preventDefault();
    turnBy(event.key === 'ArrowRight' ? 1 : -1);
  } else if (event.key === 'Escape') location.hash = 'shelf';
});
for (const button of document.querySelectorAll('.guide-open')) {
  button.addEventListener('click', () => {
    pauseReading();
    guide.showModal();
  });
}
guide.addEventListener('click', event => {
  if (event.target !== guide) return;
  const rect = guide.getBoundingClientRect();
  if (event.clientX < rect.left || event.clientX > rect.right || event.clientY < rect.top || event.clientY > rect.bottom) guide.close();
});
window.addEventListener('pagehide', parentMode);
document.addEventListener('visibilitychange', () => { if (document.hidden) pauseReading(); });
window.addEventListener('hashchange', () => { if (books.size) route(); });

async function loadLibrary() {
  const response = await fetch('./catalog.json?v=14', { cache: 'no-cache' });
  if (!response.ok) throw Error('Shelf could not be loaded');
  const catalog = await response.json();
  if (!catalog.length) throw Error('Shelf is empty');
  for (const book of catalog) books.set(book.id, book);
  buildShelfFilters(catalog);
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
