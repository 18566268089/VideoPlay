(() => {
const { THEMES, themeById, groupLibrary, appendToPlaylists, moveTrack, subtitleVTT, VIDEO_EXT, loadState, mergeScan, orderedQueue, nextIndex, clock, validateBackup, escapeHTML: esc } = globalThis.VideoPlayCore;

const $ = s => document.querySelector(s);
const native = !!window.Android;
if (native) document.body.classList.add('native-app', 'compact-app');
if (new URLSearchParams(location.search).has('mobile')) document.body.classList.add('mobile-preview', 'compact-app');
const STORAGE = 'videoplay.v1';
let storedState = null;
try { storedState = localStorage.getItem(STORAGE); } catch { /* Continue with in-memory state when browser storage is disabled. */ }
let state = loadState(storedState);
let activeTab = 'library', detailId = null, current = null, queue = [], queueIndex = -1, audioOnly = false;
let naturalQueue = [], sleepUntil = 0;
let libraryFolder = null, selecting = false, libraryRootScroll = 0;
const selectedTracks = new Set();
let detailSelecting = false, detailMenuTrack = null, lastTheme = null, playlistScroll = 0;
const selectedDetailTracks = new Set();
const scrollPanels = { 'track-list': 'library-panel', 'playlist-list': 'playlists-panel', 'playlist-tracks': 'playlist-detail-panel', 'settings-scroll': 'settings-panel' };
const scrollPositions = new Map();
function listScrollTop(id) { return $(`#${scrollPanels[id]}`).hidden ? (scrollPositions.get(id) || 0) : ($(`#${id}`).scrollTop || 0); }
function setListScroll(id, value) { scrollPositions.set(id, value); $(`#${id}`).scrollTop = value; }
function captureVisibleScroll() { for (const [id, panel] of Object.entries(scrollPanels)) if (!$(`#${panel}`).hidden) scrollPositions.set(id, $(`#${id}`).scrollTop || 0); }
function restoreVisibleScroll() { for (const [id, panel] of Object.entries(scrollPanels)) if (!$(`#${panel}`).hidden) $(`#${id}`).scrollTop = scrollPositions.get(id) || 0; }
let nativeStatus = {}, sleepTimer, toastTimer, imageTarget, subtitleURL, scanBusy = false;
const urls = new Map();
const video = $('#video');
const pending = new Map();
let requestId = 0;
window.nativeReply = (id, result, error) => {
  const p = pending.get(id); if (!p) return;
  pending.delete(id); error ? p.reject(new Error(error)) : p.resolve(result);
};
function bridge(op, data = {}) {
  return new Promise((resolve, reject) => {
    const id = ++requestId;
    pending.set(id, { resolve, reject });
    try { window.Android.request(JSON.stringify({ id, op, ...data })); }
    catch (e) { pending.delete(id); reject(e); }
  });
}
function save() {
  try { localStorage.setItem(STORAGE, JSON.stringify(state)); }
  catch { toast('保存失败：存储空间不足，请导出备份并缩小封面'); }
}
function toast(text) {
  $('#toast').textContent = text; $('#toast').hidden = false;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $('#toast').hidden = true, 4500);
}
async function safely(fn) { try { return await fn(); } catch (e) { toast(e.message || '操作失败，请重试'); } }
function dialog(html, ok = '确定') {
  return new Promise(resolve => {
    const d = $('#dialog'); $('#dialog-body').innerHTML = html; $('#dialog-ok').textContent = ok;
    d.returnValue = ''; d.onclose = () => resolve(d.returnValue === 'ok'); d.showModal();
  });
}
const getTrack = id => state.tracks.find(t => t.id === id);
const getPlaylist = () => state.playlists.find(p => p.id === detailId);
const size = n => n ? (n / 1024 / 1024).toFixed(1) + ' MB' : '本地视频';
function switchTab(tab) {
  activeTab = tab; $('#add-menu').open = false;
  if (tab !== 'library') { selecting = false; selectedTracks.clear(); }
  if (tab !== 'playlists' && detailId) { detailId = null; window.history.replaceState(null, '', location.pathname + location.search); resetDetailSelection(); }
  document.querySelectorAll('[data-tab]').forEach(b => b.classList.toggle('active', b.dataset.tab === tab));
  render();
}
function trackHTML(t) {
  const progress = state.positions[t.id] || 0;
  return `<article class="track ${selecting && selectedTracks.has(t.id) ? 'selected-track' : ''}"><span class="selection-slot">${selecting ? `<input class="track-check" type="checkbox" data-select-track="${esc(t.id)}" aria-label="选择 ${esc(t.name)}" ${selectedTracks.has(t.id) ? 'checked' : ''}>` : ''}</span><div class="thumb" aria-hidden="true">▶</div><div class="track-main" role="button" tabindex="0" ${selecting ? 'data-select-track' : 'data-play'}="${esc(t.id)}"><div class="track-name">${esc(t.name)}</div><div class="track-meta">${esc(size(t.size))} · ${esc(t.folder || '单独文件')}${progress > 2 ? ` · 续播 ${clock(progress)}` : ''}${!native && !urls.has(t.id) ? ' · 需重新选择文件' : ''}</div></div><span class="row-action-slot"><button class="add" data-add="${esc(t.id)}" aria-label="添加到播放列表" ${selecting ? 'hidden' : ''}>＋</button></span></article>`;
}
function toggleVisibleSelection(tracks, selected) {
  if (!tracks.length) return;
  const remove = tracks.every(track => selected.has(track.id));
  for (const track of tracks) if (remove) selected.delete(track.id); else selected.add(track.id);
}
function setLibrarySelecting(value) {
  selecting = value; if (!value) selectedTracks.clear();
  render();
}
function setDetailSelecting(value) {
  detailSelecting = value; selectedDetailTracks.clear(); detailMenuTrack = null;
  renderPlaylistTracks(); updateSelectionDock();
}
function openLibraryFolder(id) {
  if (libraryFolder === null) libraryRootScroll = listScrollTop('track-list');
  libraryFolder = id; render(); setListScroll('track-list', 0);
}
function closeLibraryFolder() {
  libraryFolder = null; selecting = false; selectedTracks.clear();
  render(); setListScroll('track-list', libraryRootScroll);
}
function showImportedSource(id) {
  libraryFolder = id; selecting = false; selectedTracks.clear();
  $('#search').value = ''; switchTab('library'); setListScroll('track-list', 0);
}
function updateSelectionDock() {
  $('#selection-bar').hidden = !(activeTab === 'library' && selecting);
  $('#playlist-selection-bar').hidden = !(activeTab === 'playlists' && !!getPlaylist() && detailSelecting);
}
function render() {
  captureVisibleScroll();
  $('#library-count').textContent = state.tracks.length; $('#playlist-count').textContent = state.playlists.length;
  applyTheme(); renderThemes(); renderLibrary();
  $('#default-speed').value = state.settings.speed;
  $('#storage-status').textContent = native ? '安卓模式：目录授权和播放列表会在重启后保留。' : '电脑预览：播放列表会保留；浏览器重启后需要重新选择原目录以恢复文件访问。';
  renderPlaylists(); renderNavigation(); restoreVisibleScroll(); renderControls();
}
function libraryTracks() {
  const term = $('#search').value.trim().toLowerCase();
  const names = new Map(state.sources.map(source => [source.id, source.name]));
  const tracks = state.tracks.filter(track => (libraryFolder === null || track.sourceId === libraryFolder || (!track.sourceId && libraryFolder === 'unfiled')) &&
    `${track.name} ${track.folder || ''} ${names.get(track.sourceId) || ''}`.toLowerCase().includes(term));
  const sort = $('#sort').value;
  return tracks.sort((a, b) => sort === 'size' ? (b.size || 0) - (a.size || 0) : sort === 'recent' ? (b.added || 0) - (a.added || 0) : a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
}
function libraryGroups() { return groupLibrary(state.tracks, state.sources); }
function renderLibrary() {
  const scrollTop = listScrollTop('track-list');
  const existing = new Set(state.tracks.map(track => track.id));
  for (const id of selectedTracks) if (!existing.has(id)) selectedTracks.delete(id);
  const groups = libraryGroups();
  const folder = groups.find(group => group.id === libraryFolder);
  if (libraryFolder !== null && !folder) libraryFolder = null;
  const tracks = libraryTracks(), term = $('#search').value.trim();
  $('#library-heading').textContent = libraryFolder === null ? '我的文件夹' : folder.name;
  $('#back-folders').hidden = libraryFolder === null;
  $('#search').placeholder = libraryFolder === null ? '搜索视频或文件夹' : '搜索此文件夹中的视频';
  $('#library-browse-toolbar').hidden = selecting;
  $('#library-selection-toolbar').hidden = !selecting;
  document.body.classList.toggle('library-selection', selecting);
  $('#select-mode').disabled = !state.tracks.length;
  updateSelectionDock();
  $('#selection-count').textContent = `已选 ${selectedTracks.size} 项`;
  $('#batch-add').disabled = selectedTracks.size === 0;
  $('#selection-hint').textContent = selectedTracks.size ? `已选 ${selectedTracks.size} 个视频` : '请选择视频';
  const allSelected = tracks.length > 0 && tracks.every(track => selectedTracks.has(track.id));
  $('#select-all').textContent = allSelected ? '取消全选' : '全选';
  $('#select-all').setAttribute('aria-label', allSelected ? '取消全选当前结果' : '全选当前结果');
  $('#select-all').disabled = !tracks.length;
  if (libraryFolder === null) {
    const matching = new Set(tracks.map(track => track.id));
    const visibleGroups = groups.map(group => ({ ...group, matching: group.tracks.filter(track => matching.has(track.id)) })).filter(group => !term || group.matching.length);
    const sort = $('#sort').value;
    visibleGroups.sort((a, b) => sort === 'size' ? b.matching.reduce((n, t) => n + (t.size || 0), 0) - a.matching.reduce((n, t) => n + (t.size || 0), 0) : sort === 'recent' ? b.matching.reduce((latest, t) => Math.max(latest, t.added || 0), 0) - a.matching.reduce((latest, t) => Math.max(latest, t.added || 0), 0) : a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
    $('#track-list').innerHTML = visibleGroups.length ? `<div class="folder-grid">${visibleGroups.map(group => {
      const count = group.matching.filter(track => selectedTracks.has(track.id)).length;
      return `<article class="folder-card">${selecting ? `<input class="folder-check" type="checkbox" data-select-folder="${esc(group.id)}" aria-label="选择 ${esc(group.name)} 中的当前结果" ${group.matching.length && count === group.matching.length ? 'checked' : ''} ${!group.matching.length ? 'disabled' : ''}>` : ''}<button class="folder-open" data-folder="${esc(group.id)}"><span class="folder-icon" aria-hidden="true">▰</span><strong>${esc(group.name)}</strong><small>${term ? `${group.matching.length} 个匹配 / ` : ''}${group.tracks.length} 个视频${selecting && count ? ` · 已选 ${count}` : ''}</small><span class="folder-hint">打开文件夹 ›</span></button></article>`;
    }).join('')}</div>` : libraryEmpty(term);
    document.querySelectorAll('[data-select-folder]').forEach(input => {
      const ids = visibleGroups.find(group => group.id === input.dataset.selectFolder)?.matching.map(track => track.id) || [];
      input.indeterminate = ids.some(id => selectedTracks.has(id)) && !ids.every(id => selectedTracks.has(id));
    });
  } else {
    $('#track-list').innerHTML = tracks.length ? tracks.map(track => trackHTML(track)).join('') : libraryEmpty(term);
  }
  setListScroll('track-list', scrollTop);
  // Source actions stay inside the folder rather than repeating all folders on the home screen.
  const source = state.sources.find(source => source.id === libraryFolder);
  $('#sources').innerHTML = source ? `<div class="source"><span>${tracks.length} 个视频${term ? '（当前结果）' : ''}</span>${source.id.startsWith('content://') || source.id.startsWith('browser:') && source.id !== 'browser:单独打开的文件' ? `<button data-rescan="${esc(source.id)}">重新扫描</button>` : ''}<button data-forget="${esc(source.id)}">移除收录</button></div>` : `<span class="source-summary">${tracks.length} 个视频${term ? '（当前结果）' : ''}${libraryFolder === null ? ' · ' + groups.length + ' 个文件夹' : ''}</span>`;
}
function libraryEmpty(term) {
  return `<div class="empty"><span>▤</span>${term ? '没有找到匹配的视频或文件夹' : libraryFolder === null ? '你的随身影库，从这里开始' : '文件夹中还没有视频'}<p>${term ? '试试其他关键词' : '扫描目录或打开视频文件，内容会自动归入文件夹。'}</p></div>`;
}
async function batchAdd() {
  const ids = [...selectedTracks].filter(id => getTrack(id));
  if (!ids.length) return;
  if (!await dialog(`<h2>添加 ${ids.length} 个视频</h2><p class="help">选择目标播放列表，已有的视频会自动去重。</p>${state.playlists.map(p => `<label class="check-row"><input type="checkbox" name="batch-target" value="${esc(p.id)}">${esc(p.name)}</label>`).join('')}<label class="new-list-label" for="batch-list-name">${state.playlists.length ? '或新建播放列表' : '新建播放列表'}</label><input type="text" id="batch-list-name" maxlength="60" placeholder="输入新列表名称">`, '添加')) return;
  const targets = [...document.querySelectorAll('[name=batch-target]:checked')].map(input => input.value);
  const name = $('#batch-list-name').value.trim();
  if (name) {
    const playlist = { id: crypto.randomUUID(), name, cover: '', trackIds: [], audioOnly: false, shuffle: false };
    state.playlists.push(playlist); targets.push(playlist.id);
  }
  if (!targets.length) { toast('请选择目标列表或输入新列表名称'); return; }
  appendToPlaylists(state, ids, targets);
  save(); selecting = false; selectedTracks.clear(); render(); toast(`已将 ${ids.length} 个视频添加到播放列表`);
}
function applyTheme() {
  const theme = themeById(state.settings.theme);
  if (lastTheme === theme.id) return;
  state.settings.theme = theme.id; lastTheme = theme.id;
  const root = document.documentElement;
  root.dataset.theme = theme.id; root.style.colorScheme = theme.kind;
  const tokens = { bg: theme.bg, surface: theme.surface, canvas: theme.canvas, line: theme.line, text: theme.text, muted: theme.muted, accent: theme.accent, 'on-accent': theme.onAccent, soft: theme.soft, danger: theme.danger };
  for (const [key, value] of Object.entries(tokens)) root.style.setProperty(`--${key}`, value);
  $('#browser-theme').setAttribute('content', theme.bg);
  $('#app-icon').href = `data:image/svg+xml,${encodeURIComponent(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48"><rect width="48" height="48" rx="12" fill="${theme.accent}"/><path d="M18 12L36 24L18 36Z" fill="${theme.onAccent}"/></svg>`)}`;
  if (native) safely(() => bridge('theme', { themeId: theme.id }));
}
function renderThemes() {
  const activeTheme = themeById(state.settings.theme);
  $('#current-theme').textContent = activeTheme.name;
  $('#theme-current-swatch').style.background = activeTheme.accent;
  $('#theme-grid').innerHTML = THEMES.map(theme => `<button class="theme-card" data-theme-id="${theme.id}" aria-pressed="${theme.id === state.settings.theme}" style="--preview-bg:${theme.bg};--preview-surface:${theme.surface};--preview-accent:${theme.accent};--preview-text:${theme.text};--preview-line:${theme.line}"><span class="theme-preview" aria-hidden="true"><span class="preview-sidebar"></span><span class="preview-content"><i></i><b></b><b></b></span><span class="theme-check">${theme.id === state.settings.theme ? '✓' : ''}</span></span><strong>${theme.name}</strong><small>${theme.kind === 'light' ? '浅色' : '深色'} · ${theme.description}</small></button>`).join('');
}
function renderNavigation() {
  const detail = activeTab === 'playlists' && !!getPlaylist();
  for (const id of ['home-header', 'home-tabs']) $(`#${id}`).hidden = detail;
  for (const tab of ['library', 'playlists', 'settings']) $(`#${tab}-panel`).hidden = detail || activeTab !== tab;
  $('#playlist-detail-panel').hidden = !detail;
  document.body.classList.toggle('playlist-page', detail);
  updateSelectionDock();
  document.querySelectorAll('[data-tab]').forEach(button => button.classList.toggle('active', button.dataset.tab === activeTab));
}
function resetDetailSelection() { detailSelecting = false; selectedDetailTracks.clear(); detailMenuTrack = null; }
function openPlaylist(id) {
  if (!state.playlists.some(p => p.id === id)) return;
  if (!detailId) playlistScroll = listScrollTop('playlist-list');
  activeTab = 'playlists'; detailId = id; resetDetailSelection();
  $('#playlist-search').value = ''; $('#playlist-sort').value = 'manual';
  window.history.pushState({ playlistId: id }, '', `#playlist=${encodeURIComponent(id)}`);
  render(); setListScroll('playlist-tracks', 0);
}
function closePlaylist() {
  detailId = null; activeTab = 'playlists'; resetDetailSelection(); $('#playlist-menu').open = false;
  render(); setListScroll('playlist-list', playlistScroll);
}
function backToPlaylists() {
  if (window.history.state?.playlistId === detailId) window.history.back();
  else { window.history.replaceState(null, '', location.pathname + location.search); closePlaylist(); }
}
function routePlaylist() {
  let id = null;
  try { if (location.hash?.startsWith('#playlist=')) id = decodeURIComponent(location.hash.slice(10)); } catch {}
  if (id && state.playlists.some(p => p.id === id)) { activeTab = 'playlists'; detailId = id; resetDetailSelection(); render(); setListScroll('playlist-tracks', 0); }
  else if (detailId) closePlaylist();
}
window.addEventListener('popstate', routePlaylist);
window.handleBack = () => {
  if ($('#add-menu').open) { $('#add-menu').open = false; return true; }
  if ($('#theme-dialog').open) { $('#theme-dialog').close(); return true; }
  if ($('#dialog').open) { $('#dialog').close('cancel'); return true; }
  if (detailSelecting) { setDetailSelecting(false); return true; }
  if (selecting && activeTab === 'library') { setLibrarySelecting(false); return true; }
  if (detailId) { backToPlaylists(); return true; }
  if (activeTab === 'library' && libraryFolder !== null) { closeLibraryFolder(); return true; }
  return false;
};
function detailTracks() {
  const p = getPlaylist(); if (!p) return [];
  const term = $('#playlist-search').value.trim().toLowerCase();
  const tracks = p.trackIds.map(getTrack).filter(Boolean).filter(t => `${t.name} ${t.folder || ''}`.toLowerCase().includes(term));
  const sort = $('#playlist-sort').value;
  if (sort !== 'manual') tracks.sort((a, b) => sort === 'name' ? a.name.localeCompare(b.name, 'zh-CN', { numeric: true }) : sort === 'size' ? (b.size || 0) - (a.size || 0) : (b.added || 0) - (a.added || 0));
  return tracks;
}
function detailTrackHTML(track, index) {
  const position = state.positions[track.id] || 0, playing = current?.id === track.id;
  const checked = selectedDetailTracks.has(track.id), expanded = detailMenuTrack === track.id;
  return `<article class="detail-track ${playing ? 'is-current' : ''} ${checked ? 'selected-track' : ''}"><span class="selection-slot">${detailSelecting ? `<input class="track-check" type="checkbox" data-detail-select="${esc(track.id)}" aria-label="选择 ${esc(track.name)}" ${checked ? 'checked' : ''}>` : ''}</span><div class="detail-thumb" aria-hidden="true"><span>${playing ? '▶' : String(index + 1).padStart(2, '0')}</span></div><div class="track-main" role="button" tabindex="0" ${detailSelecting ? 'data-detail-select' : 'data-play'}="${esc(track.id)}"><div class="track-name">${esc(track.name)}</div><div class="track-meta">${position > 2 ? `已播至 ${clock(position)} · ` : ''}${esc(size(track.size))}${!native && !urls.has(track.id) ? ' · 需重新选择文件' : ''}</div></div><span class="row-action-slot">${detailSelecting ? '' : `<button class="row-overflow" data-track-menu="${esc(track.id)}" aria-label="管理 ${esc(track.name)}" aria-expanded="${expanded}">⋯</button>`}</span>${expanded && !detailSelecting ? `<div class="row-menu"><button data-move="${esc(track.id)}" data-direction="-1" ${$('#playlist-sort').value !== 'manual' || getPlaylist().trackIds.indexOf(track.id) === 0 ? 'disabled' : ''}>上移</button><button data-move="${esc(track.id)}" data-direction="1" ${$('#playlist-sort').value !== 'manual' || getPlaylist().trackIds.indexOf(track.id) === getPlaylist().trackIds.length - 1 ? 'disabled' : ''}>下移</button><button class="danger" data-remove="${esc(track.id)}">从列表移除</button></div>` : ''}</article>`;
}
function renderPlaylistTracks() {
  const scrollTop = listScrollTop('playlist-tracks');
  const p = getPlaylist(); if (!p) return;
  for (const id of selectedDetailTracks) if (!p.trackIds.includes(id)) selectedDetailTracks.delete(id);
  const tracks = detailTracks();
  $('#detail-count').textContent = $('#playlist-search').value.trim() ? `${tracks.length} / ${p.trackIds.length}` : p.trackIds.length;
  $('#playlist-browse-toolbar').hidden = detailSelecting;
  $('#playlist-selection-toolbar').hidden = !detailSelecting;
  $('#playlist-result-count').textContent = `${tracks.length} 个视频${$('#playlist-search').value.trim() ? '（当前结果）' : ''}`;
  $('#playlist-select-mode').disabled = !p.trackIds.some(id => getTrack(id));
  updateSelectionDock();
  $('#playlist-selection-count').textContent = `已选 ${selectedDetailTracks.size} 项`;
  $('#playlist-remove-selected').disabled = !selectedDetailTracks.size;
  $('#playlist-selection-hint').textContent = selectedDetailTracks.size ? `已选 ${selectedDetailTracks.size} 个视频` : '请选择视频';
  const allSelected = tracks.length > 0 && tracks.every(t => selectedDetailTracks.has(t.id));
  $('#playlist-select-all').textContent = allSelected ? '取消全选' : '全选';
  $('#playlist-select-all').setAttribute('aria-label', allSelected ? '取消全选当前结果' : '全选当前结果');
  $('#playlist-select-all').disabled = !tracks.length;
  $('#playlist-tracks').innerHTML = tracks.length ? tracks.map(detailTrackHTML).join('') : `<div class="empty"><span>♫</span>${$('#playlist-search').value.trim() ? '没有匹配的视频' : '列表中还没有可用的视频'}<p>${$('#playlist-search').value.trim() ? '换个关键词试试。' : '从右上角菜单选择「编辑视频」，一次添加你喜欢的内容。'}</p></div>`;
  setListScroll('playlist-tracks', scrollTop);
}
function renderPlaylists() {
  const scrollTop = listScrollTop('playlist-list');
  const p = getPlaylist();
  $('#playlist-heading').textContent = '我的播放列表';
  $('#playlist-list').innerHTML = state.playlists.length ? `<div class="playlist-grid">${state.playlists.map(p => `<button class="playlist-card" data-list="${esc(p.id)}"><div class="cover" data-cover="${esc(p.id)}"><span>♫</span></div><strong>${esc(p.name)}</strong><small>${p.trackIds.length} 个视频 · ${p.audioOnly ? '听音频' : '视频播放'}${p.shuffle ? ' · 随机' : ''}</small></button>`).join('')}</div>` : '<div class="empty"><span>♫</span>收藏不止一种方式<p>新建播放列表，把视频变成你的专属片单或歌单。</p></div>';
  setListScroll('playlist-list', scrollTop);
  if (p) {
    const missing = p.trackIds.filter(id => !getTrack(id)).length;
    $('#playlist-detail').innerHTML = `<section class="playlist-hero"><div class="cover detail-artwork" data-cover="${esc(p.id)}"><span>♫</span></div><div class="detail-info"><div class="eyebrow">我的播放列表</div><h1>${esc(p.name)}</h1><p class="detail-meta">${p.trackIds.length} 个视频 · ${p.audioOnly ? '听音频' : '视频播放'}</p><p class="detail-description">随时开始，接着上次的进度。</p></div><div class="detail-actions"><button class="primary" id="play-list">▶ 播放全部</button><button id="list-shuffle" aria-pressed="${!!p.shuffle}" class="${p.shuffle ? 'active-control' : ''}">⤨ 随机播放</button><button id="list-audio" aria-pressed="${!!p.audioOnly}" class="${p.audioOnly ? 'active-control' : ''}">♫ 听音频</button></div></section>${missing ? `<p class="help missing-tracks">${missing} 个文件当前不可用，请重新扫描原目录恢复访问。</p>` : ''}`;
    renderPlaylistTracks();
  }
  document.querySelectorAll('[data-cover]').forEach(el => {
    const cover = state.playlists.find(p => p.id === el.dataset.cover)?.cover;
    if (typeof cover === 'string' && /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(cover)) { el.style.backgroundImage = `url("${cover}")`; el.classList.add('custom-cover'); }
  });
}
async function scan(sourceId = null) {
  if (scanBusy) return;
  if (!native) {
    if (sourceId) toast('请重新选择原目录，恢复访问并更新扫描');
    $('#folder-input').click(); return;
  }
  scanBusy = true; $('#scan').disabled = true; $('#scan').textContent = '正在扫描…';
  try {
    const result = await bridge('scan', { sourceId });
    if (!result) return;
    mergeScan(state, result.source, result.tracks); save(); showImportedSource(result.source.id); toast(`扫描完成，发现 ${result.tracks.length} 个视频`);
  } finally { scanBusy = false; $('#scan').disabled = false; $('#scan').textContent = '▱ 扫描视频目录'; }
}
function acceptFiles(files, directory) {
  if (!files.length) return;
  const videos = Array.from(files).filter(f => VIDEO_EXT.test(f.name));
  if (!videos.length) { toast('没有发现支持的视频文件'); return; }
  const root = directory ? (videos[0].webkitRelativePath.split('/')[0] || '选择的目录') : '单独打开的文件';
  const source = { id: `browser:${root}`, name: root };
  const tracks = videos.map(f => {
    const path = f.webkitRelativePath || f.name;
    const id = `${source.id}/${path}`;
    if (urls.has(id)) URL.revokeObjectURL(urls.get(id));
    urls.set(id, URL.createObjectURL(f));
    return { id, uri: '', name: f.name, size: f.size, folder: path.includes('/') ? path.substring(0, path.lastIndexOf('/')) : root, sourceId: source.id, added: Date.now() };
  });
  if (directory) mergeScan(state, source, tracks);
  else mergeScan(state, source, [...state.tracks.filter(t => t.sourceId === source.id && !tracks.some(n => n.id === t.id)), ...tracks]);
  save(); showImportedSource(source.id); toast(`已载入 ${tracks.length} 个视频`);
}
function mediaItems() { return queue.map(getTrack).filter(Boolean).map(t => ({ id: t.id, uri: t.uri, name: t.name })); }
async function startQueue(ids, first, audio = false, shuffle = false) {
  const available = ids.filter(id => getTrack(id) && (native || urls.has(id)));
  if (!available.length || !available.includes(first)) { toast('请重新扫描或选择原文件，恢复视频访问'); return; }
  queue = orderedQueue(available, first, shuffle); queueIndex = queue.indexOf(first); audioOnly = audio;
  naturalQueue = [...available]; state.lastQueue = naturalQueue;
  state.settings.shuffle = shuffle; save();
  await playCurrent(true);
}
async function playCurrent(newQueue = false) {
  if (!native) saveProgress();
  current = getTrack(queue[queueIndex]); if (!current) return;
  $('#now-playing').hidden = native; $('#mini').hidden = false;
  if (native) {
    if (newQueue) await bridge('play', { items: mediaItems(), index: queueIndex, audioOnly, speed: state.settings.speed, repeat: state.settings.repeat, volume: state.settings.volume });
    else await bridge('command', { action: 'index', index: queueIndex });
  } else {
    playingId = null;
    video.querySelectorAll('track').forEach(t => t.remove());
    if (subtitleURL) { URL.revokeObjectURL(subtitleURL); subtitleURL = null; }
    video.src = urls.get(current.id);
    video.playbackRate = state.settings.speed; video.volume = state.settings.volume;
    video.onloadedmetadata = () => { if (state.positions[current.id] && state.positions[current.id] < video.duration - 3) video.currentTime = state.positions[current.id]; playingId = current.id; };
    await video.play();
  }
  render(); renderQueue();
  $('#now-playing').scrollTop = 0;
}
let playingId = null;
function saveProgress() {
  if (!native && playingId) { state.positions[playingId] = video.ended ? 0 : video.currentTime; save(); }
}
function renderControls() {
  document.body.classList.toggle('has-mini-player', !$('#mini').hidden);
  const playing = native ? nativeStatus.playing : !video.paused;
  $('#toggle').textContent = $('#mini-toggle').textContent = playing ? 'Ⅱ' : '▶';
  $('#shuffle').classList.toggle('active-control', state.settings.shuffle);
  $('#repeat').classList.toggle('active-control', state.settings.repeat !== 'off');
  $('#repeat').textContent = state.settings.repeat === 'one' ? '↻₁' : '↻';
  $('#repeat').title = ({ off: '循环关闭', all: '列表循环', one: '单曲循环' })[state.settings.repeat];
  $('#speed').value = state.settings.speed; $('#volume').value = state.settings.volume;
  $('#audio-mode').classList.toggle('active-control', audioOnly);
  $('#audio-mode').textContent = audioOnly ? '▻ 看视频' : '♫ 听音频';
  $('#visual').hidden = native;
  video.hidden = audioOnly;
  $('#audio-art').hidden = !audioOnly;
  $('#subtitle').textContent = native ? '字幕 / 音轨' : '字幕';
  if (current) {
    updateMediaSession(playing);
    $('#playing-title').textContent = $('#mini-title').textContent = current.name;
    $('#mode-label').textContent = audioOnly ? 'AUDIO ONLY · 纯音频' : 'NOW PLAYING';
  }
}
function renderQueue() {
  $('#queue').innerHTML = queue.map((id, i) => `<div class="queue-item ${i === queueIndex ? 'current' : ''}" tabindex="0" role="button" data-queue="${i}">${i === queueIndex ? '♫' : String(i + 1).padStart(2, '0')} <span>${esc(getTrack(id)?.name || '文件不可用')}</span></div>`).join('');
}
async function command(action, extra = {}) { if (native) await bridge('command', { action, ...extra }); }
async function toggle() {
  if (!current) return;
  if (native) await command('toggle'); else if (video.paused) await video.play(); else video.pause();
  renderControls();
}
async function skip(direction) {
  if (!current) return;
  if (native) { await command(direction === 1 ? 'next' : 'previous'); return; }
  const next = nextIndex(queueIndex, queue.length, state.settings.repeat, direction);
  if (next < 0) { video.pause(); return; }
  saveProgress(); queueIndex = next; await playCurrent();
}
function updateTimeline(pos, duration) {
  $('#elapsed').textContent = clock(pos); $('#duration').textContent = clock(duration);
  if (!native && 'mediaSession' in navigator && Number.isFinite(duration) && duration > 0) {
    try { navigator.mediaSession.setPositionState({ duration, playbackRate: video.playbackRate, position: Math.min(duration, Math.max(0, pos)) }); } catch {}
  }
  $('#mini-time').textContent = `${clock(pos)} / ${clock(duration)}`;
  for (const id of ['seek', 'mini-seek']) if (!$(`#${id}`).matches(':active')) $(`#${id}`).value = duration > 0 ? pos / duration * 100 : 0;
}
window.nativeStatus = status => {
  nativeStatus = status;
  if (typeof status.audioOnly === 'boolean') audioOnly = status.audioOnly;
  if (Number.isFinite(status.sleepUntil)) updateSleep(status.sleepUntil);
  if (Number.isFinite(status.speed)) state.settings.speed = status.speed;
  if (status.repeat) state.settings.repeat = status.repeat;
  if (Number.isFinite(status.volume)) state.settings.volume = status.volume;
  if (status.id && status.id !== current?.id) {
    current = getTrack(status.id); queueIndex = queue.indexOf(status.id); renderQueue(); renderPlaylistTracks();
  }
  if (status.position != null && status.id) state.positions[status.id] = status.position;
  updateTimeline(status.position || 0, status.duration || 0); renderControls();
};
window.nativeError = message => toast(message);

$('#theme-picker-open').onclick = () => { renderThemes(); $('#theme-dialog').showModal(); };
$('#theme-picker-close').onclick = () => $('#theme-dialog').close();
document.querySelectorAll('[data-tab]').forEach(b => b.onclick = () => switchTab(b.dataset.tab));
$('#brand-home').onclick = e => { e.preventDefault(); switchTab('library'); };
$('#scan').onclick = () => { $('#add-menu').open = false; return safely(() => scan()); };
$('#open-files').onclick = () => safely(async () => {
  $('#add-menu').open = false;
  if (native) { const result = await bridge('files'); if (result) { mergeScan(state, result.source, [...state.tracks.filter(t => t.sourceId === result.source.id && !result.tracks.some(n => n.id === t.id)), ...result.tracks]); save(); showImportedSource(result.source.id); } }
  else $('#files-input').click();
});
$('#folder-input').onchange = e => { acceptFiles(e.target.files, true); e.target.value = ''; };
$('#files-input').onchange = e => { acceptFiles(e.target.files, false); e.target.value = ''; };
$('#search').oninput = $('#sort').onchange = () => { render(); setListScroll('track-list', 0); };
$('#playlist-search').oninput = () => { renderPlaylistTracks(); setListScroll('playlist-tracks', 0); };
$('#playlist-sort').onchange = () => { detailMenuTrack = null; renderPlaylistTracks(); setListScroll('playlist-tracks', 0); };
$('#playlist-select-mode').onclick = () => setDetailSelecting(true);
$('#playlist-selection-exit').onclick = () => setDetailSelecting(false);
$('#playlist-select-all').onclick = () => { toggleVisibleSelection(detailTracks(), selectedDetailTracks); renderPlaylistTracks(); };
$('#playlist-remove-selected').onclick = () => safely(async () => {
  const p = getPlaylist(); if (!p || !selectedDetailTracks.size) return;
  if (!await dialog(`<h2>移除 ${selectedDetailTracks.size} 个视频？</h2><p class="help">仅从当前播放列表移除，原文件和视频库仍保留。</p>`, '移除')) return;
  p.trackIds = p.trackIds.filter(id => !selectedDetailTracks.has(id)); resetDetailSelection(); save(); render();
});
$('#detail-home').onclick = e => { e.preventDefault(); backToPlaylists(); };
$('#back-folders').onclick = closeLibraryFolder;
$('#select-mode').onclick = () => setLibrarySelecting(true);
$('#selection-exit').onclick = () => setLibrarySelecting(false);
$('#select-all').onclick = () => { toggleVisibleSelection(libraryTracks(), selectedTracks); render(); };
$('#batch-add').onclick = () => safely(batchAdd);
$('#new-playlist').onclick = () => safely(async () => {
  if (await dialog('<h2>新建播放列表</h2><input type="text" id="list-name" maxlength="60" placeholder="给这份收藏起个名字" required>', '创建')) {
    const name = $('#list-name').value.trim(); if (!name) return toast('请输入名称');
    const p = { id: crypto.randomUUID(), name, cover: '', trackIds: [], audioOnly: false, shuffle: false };
    state.playlists.push(p); save(); openPlaylist(p.id);
  }
});
document.addEventListener('click', e => safely(async () => {
  if (!e.target.closest('#add-menu')) $('#add-menu').open = false;
  const b = e.target.closest('button,[data-play],[data-queue],[data-select-track],[data-select-folder],[data-detail-select]'); if (!b) return;
  if (['rename-list', 'cover-list', 'edit-tracks', 'delete-list'].includes(b.id)) $('#playlist-menu').open = false;
  if (b.dataset.themeId) {
    const theme = THEMES.find(theme => theme.id === b.dataset.themeId); if (!theme) return;
    state.settings.theme = theme.id; save(); applyTheme(); renderThemes(); $('#theme-dialog').close();
  } else if (b.dataset.detailSelect) {
    const id = b.dataset.detailSelect; if (!getPlaylist()?.trackIds.includes(id)) return;
    if (selectedDetailTracks.has(id)) selectedDetailTracks.delete(id); else selectedDetailTracks.add(id);
    renderPlaylistTracks();
  } else if (b.dataset.trackMenu) { detailMenuTrack = detailMenuTrack === b.dataset.trackMenu ? null : b.dataset.trackMenu; renderPlaylistTracks(); }
  else if (b.dataset.folder) { openLibraryFolder(b.dataset.folder); }
  else if (b.dataset.selectTrack) {
    const id = b.dataset.selectTrack;
    if (getTrack(id)) { if (selectedTracks.has(id)) selectedTracks.delete(id); else selectedTracks.add(id); }
    render();
  } else if (b.dataset.selectFolder) {
    const tracks = libraryTracks().filter(track => track.sourceId === b.dataset.selectFolder || (!track.sourceId && b.dataset.selectFolder === 'unfiled'));
    const remove = tracks.every(track => selectedTracks.has(track.id));
    tracks.forEach(track => remove ? selectedTracks.delete(track.id) : selectedTracks.add(track.id)); render();
  } else if (b.dataset.play) {
    const p = activeTab === 'playlists' ? getPlaylist() : null;
    await startQueue(p ? detailTracks().map(t => t.id) : libraryTracks().map(t => t.id), b.dataset.play, p?.audioOnly || false, p?.shuffle || false);
  } else if (b.dataset.add) {
    if (!state.playlists.length) { toast('先在「播放列表」中新建一个列表'); switchTab('playlists'); return; }
    const id = b.dataset.add;
    if (await dialog(`<h2>添加到播放列表</h2>${state.playlists.map(p => `<label class="check-row"><input type="checkbox" name="target-list" value="${esc(p.id)}" ${p.trackIds.includes(id) ? 'checked' : ''}>${esc(p.name)}</label>`).join('')}`, '保存')) {
      const selected = new Set([...document.querySelectorAll('[name=target-list]:checked')].map(el => el.value));
      for (const p of state.playlists) { p.trackIds = p.trackIds.filter(t => t !== id); if (selected.has(p.id)) p.trackIds.push(id); }
      save(); render(); toast('播放列表已更新');
    }
  } else if (b.dataset.checkAll || b.dataset.uncheckAll) {
    const name = b.dataset.checkAll || b.dataset.uncheckAll;
    if (name === 'list-track') document.querySelectorAll('[name=list-track]').forEach(input => input.checked = !!b.dataset.checkAll);
  } else if (b.dataset.list) { openPlaylist(b.dataset.list); }
  else if (b.dataset.rescan) await scan(b.dataset.rescan);
  else if (b.dataset.forget) {
    if (await dialog('<h2>移除扫描目录？</h2><p class="help">从视频库移除记录，原视频文件会保留。列表中的引用可通过重新扫描恢复。</p>', '移除')) {
      const id = b.dataset.forget;
      state.tracks = state.tracks.filter(t => t.sourceId !== id); state.sources = state.sources.filter(s => s.id !== id); save(); render();
    }
  } else if (b.dataset.move) { const p = getPlaylist(); p.trackIds = moveTrack(p.trackIds, b.dataset.move, Number(b.dataset.direction)); save(); render(); }
  else if (b.dataset.remove) { const p = getPlaylist(); p.trackIds = p.trackIds.filter(id => id !== b.dataset.remove); save(); render(); }
  else if (b.dataset.queue !== undefined) { saveProgress(); queueIndex = Number(b.dataset.queue); await playCurrent(); }
  else if (b.id === 'back-list') { backToPlaylists(); }
  else if (b.id === 'rename-list') {
    const p = getPlaylist();
    if (await dialog(`<h2>重命名列表</h2><input type="text" id="list-name" maxlength="60" value="${esc(p.name)}" required>`, '保存')) { const name = $('#list-name').value.trim(); if (name) { p.name = name; save(); render(); } }
  } else if (b.id === 'cover-list') {
    imageTarget = detailId;
    if (native) { const cover = await bridge('image'); if (cover) { getPlaylist().cover = cover; save(); render(); } }
    else $('#image-input').click();
  } else if (b.id === 'delete-list') {
    if (await dialog('<h2>删除这个播放列表？</h2><p class="help">视频文件和视频库记录会保留。</p>', '删除')) { state.playlists = state.playlists.filter(p => p.id !== detailId); save(); backToPlaylists(); }
  } else if (b.id === 'edit-tracks') {
    const p = getPlaylist();
    if (!state.tracks.length) return toast('请先扫描视频目录');
    if (await dialog(`<h2>选择列表中的视频</h2><div class="dialog-selection"><button type="button" data-check-all="list-track">全选</button><button type="button" data-uncheck-all="list-track">取消全选</button></div>${state.tracks.map(t => `<label class="check-row"><input type="checkbox" name="list-track" value="${esc(t.id)}" ${p.trackIds.includes(t.id) ? 'checked' : ''}>${esc(t.name)}</label>`).join('')}`, '保存')) {
      const selected = new Set([...document.querySelectorAll('[name=list-track]:checked')].map(el => el.value));
      p.trackIds = [...p.trackIds.filter(id => selected.has(id) || !getTrack(id)), ...state.tracks.filter(t => selected.has(t.id) && !p.trackIds.includes(t.id)).map(t => t.id)]; save(); render();
    }
  } else if (b.id === 'list-audio' || b.id === 'list-shuffle') {
    const p = getPlaylist(); const key = b.id === 'list-audio' ? 'audioOnly' : 'shuffle'; p[key] = !p[key]; save(); render();
    const first = p.trackIds.find(id => getTrack(id) && (native || urls.has(id)));
    if (first) await startQueue(p.trackIds, first, p.audioOnly, p.shuffle);
  } else if (b.id === 'play-list') {
    const p = getPlaylist(); const first = p.trackIds.find(id => getTrack(id) && (native || urls.has(id)));
    if (!first) return toast('列表为空或文件不可用，请添加视频或重新扫描');
    await startQueue(p.trackIds, first, p.audioOnly, p.shuffle);
  }
}));
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('#add-menu').open) { $('#add-menu').open = false; return; }
  if (e.key === 'Escape' && !$('#dialog').open && !$('#theme-dialog').open) {
    if (detailSelecting) { e.preventDefault(); setDetailSelecting(false); return; }
    if (selecting) { e.preventDefault(); setLibrarySelecting(false); return; }
  }
  if (['INPUT', 'SELECT', 'TEXTAREA'].includes(e.target.tagName) || $('#dialog').open) return;
  if (e.target.matches('[data-play],[data-queue],[data-select-track],[data-detail-select]') && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.target.click(); return; }
  if (!current || e.target.closest('button,a')) return;
  if (e.code === 'Space') { e.preventDefault(); safely(toggle); }
  if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') { e.preventDefault(); const delta = e.key === 'ArrowRight' ? 10 : -10; safely(() => native ? command('seek', { seconds: (nativeStatus.position || 0) + delta }) : video.currentTime = Math.max(0, video.currentTime + delta)); }
});
$('#image-input').onchange = e => safely(async () => {
  const f = e.target.files[0]; if (!f) return;
  const bmp = await createImageBitmap(f); const c = document.createElement('canvas');
  c.width = c.height = 512; const ctx = c.getContext('2d'); const side = Math.min(bmp.width, bmp.height);
  ctx.drawImage(bmp, (bmp.width - side) / 2, (bmp.height - side) / 2, side, side, 0, 0, 512, 512); bmp.close();
  const p = state.playlists.find(p => p.id === imageTarget); if (p) p.cover = c.toDataURL('image/jpeg', .8); save(); render(); e.target.value = '';
});
$('#toggle').onclick = $('#mini-toggle').onclick = () => safely(toggle);
$('#prev').onclick = () => safely(() => skip(-1)); $('#next').onclick = $('#mini-next').onclick = () => safely(() => skip(1));
$('#seek').onchange = $('#mini-seek').onchange = e => safely(async () => {
  const duration = native ? nativeStatus.duration : video.duration;
  if (duration > 0) { const seconds = Number(e.target.value) / 100 * duration; if (native) await command('seek', { seconds }); else video.currentTime = seconds; }
});
$('#repeat').onclick = () => safely(async () => { state.settings.repeat = ({ off: 'all', all: 'one', one: 'off' })[state.settings.repeat]; save(); await command('repeat', { mode: state.settings.repeat }); renderControls(); });
$('#shuffle').onclick = () => safely(async () => {
  state.settings.shuffle = !state.settings.shuffle; save();
  if (current && queue.length) {
    const ids = naturalQueue.filter(id => queue.includes(id));
    queue = orderedQueue(ids.length === queue.length ? ids : queue, current.id, state.settings.shuffle); queueIndex = queue.indexOf(current.id);
    if (native) await bridge('reorder', { ids: queue });
    renderQueue();
  }
  renderControls();
});
async function setSpeed(value) { state.settings.speed = Number(value); save(); if (native) await command('speed', { speed: state.settings.speed }); else video.playbackRate = state.settings.speed; renderControls(); $('#default-speed').value = value; }
$('#speed').onchange = $('#default-speed').onchange = e => safely(() => setSpeed(e.target.value));
$('#volume').oninput = e => safely(async () => { state.settings.volume = Number(e.target.value); save(); if (native) await command('volume', { volume: state.settings.volume }); else video.volume = state.settings.volume; });
$('#audio-mode').onclick = () => safely(async () => { audioOnly = !audioOnly; if (native) await command('audio', { enabled: audioOnly }); renderControls(); });
$('#fullscreen').onclick = () => safely(async () => {
  if (!current) return;
  if (native) { audioOnly = false; await command('show'); renderControls(); }
  else { audioOnly = false; renderControls(); if (video.requestFullscreen) { video.controls = true; await video.requestFullscreen(); } else if (video.webkitEnterFullscreen) video.webkitEnterFullscreen(); }
});
document.addEventListener('fullscreenchange', () => { video.controls = !!document.fullscreenElement; });
$('#subtitle').onclick = () => safely(async () => { if (!current) return; if (native) await command('show'); else $('#subtitle-input').click(); });
$('#subtitle-input').onchange = e => safely(async () => {
  const f = e.target.files[0]; if (!f) return;
  const text = subtitleVTT(await f.text());
  video.querySelectorAll('track').forEach(t => t.remove()); if (subtitleURL) URL.revokeObjectURL(subtitleURL);
  subtitleURL = URL.createObjectURL(new Blob([text], { type: 'text/vtt' }));
  const t = document.createElement('track'); t.kind = 'subtitles'; t.label = f.name; t.srclang = 'zh'; t.src = subtitleURL; t.default = true; video.append(t); t.track.mode = 'showing'; toast('已加载字幕'); e.target.value = '';
});
$('#collapse-player').onclick = () => $('#now-playing').hidden = true;
$('#expand-player').onclick = () => { $('#now-playing').hidden = false; $('#now-playing').scrollTop = 0; };
$('#sleep').onchange = e => safely(async () => {
  const minutes = Number(e.target.value); clearTimeout(sleepTimer);
  updateSleep(minutes ? Date.now() + minutes * 60000 : 0);
  if (native) await command('sleep', { minutes });
  else if (minutes) sleepTimer = setTimeout(() => { video.pause(); updateSleep(0); toast('睡眠定时已暂停播放'); }, minutes * 60000);
  toast(minutes ? `将在 ${minutes} 分钟后暂停` : '已关闭睡眠定时');
});
$('#export').onclick = () => safely(async () => {
  const data = JSON.stringify(state, null, 2);
  if (native) { await bridge('export', { data }); toast('备份已保存'); }
  else { const url = URL.createObjectURL(new Blob([data], { type: 'application/json' })); const a = document.createElement('a'); a.href = url; a.download = 'videoplay-backup.json'; a.click(); setTimeout(() => URL.revokeObjectURL(url), 1000); }
});
async function importState(text) {
  const restored = validateBackup(text);
  if (!await dialog('<h2>恢复备份？</h2><p class="help">将替换当前视频库和播放列表。跨设备恢复后，需要重新选择目录授权。</p>', '恢复')) return;
  saveProgress();
  if (native) { await command('sleep', { minutes: 0 }); await command('stop'); }
  clearTimeout(sleepTimer); updateSleep(0);
  if (!native) { video.pause(); video.removeAttribute('src'); video.load(); }
  current = null; playingId = null; queue = []; naturalQueue = []; queueIndex = -1;
  if (!native && 'mediaSession' in navigator) { navigator.mediaSession.metadata = null; navigator.mediaSession.playbackState = 'none'; }
  $('#now-playing').hidden = true; $('#mini').hidden = true;
  libraryFolder = null; selecting = false; selectedTracks.clear();
  state = restored;
  detailId = null; resetDetailSelection(); window.history.replaceState(null, '', location.pathname + location.search); save(); render(); toast('备份已恢复，请重新扫描以确认文件访问权限');
}
$('#import').onclick = () => safely(async () => { if (native) { const text = await bridge('import'); if (text) await importState(text); } else $('#import-input').click(); });
$('#import-input').onchange = e => safely(async () => { const f = e.target.files[0]; if (f) await importState(await f.text()); e.target.value = ''; });
video.addEventListener('timeupdate', () => updateTimeline(video.currentTime, video.duration));
video.addEventListener('play', renderControls); video.addEventListener('pause', () => { saveProgress(); renderControls(); });
video.addEventListener('ended', () => safely(async () => { if (current) state.positions[current.id] = 0; save(); if (state.settings.repeat === 'one') { video.currentTime = 0; await video.play(); } else await skip(1); }));
video.addEventListener('error', () => { if (video.error) toast('播放失败：文件不可用或浏览器不支持此编码，请尝试安卓端'); });
setInterval(() => { if (!native && sleepUntil) updateSleep(sleepUntil); if (!native && current && !video.paused) saveProgress(); else if (native && current) save(); }, 5000);
window.addEventListener('pagehide', saveProgress);

function updateSleep(deadline) {
  sleepUntil = deadline;
  const minutes = deadline > Date.now() ? Math.ceil((deadline - Date.now()) / 60000) : 0;
  $('#sleep-status').textContent = minutes ? `约 ${minutes} 分钟后暂停` : '定时未开启';
  if (!minutes) $('#sleep').value = '0';
  else if ($('#sleep').value === '0') $('#sleep').value = String([15, 30, 60].find(n => n >= minutes) || 60);
}
function updateMediaSession(playing) {
  if (native || !('mediaSession' in navigator)) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({ title: current.name, artist: 'VideoPlay' });
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
  } catch {}
}
if (!native && 'mediaSession' in navigator) {
  const actions = {
    play: () => current && video.play(), pause: () => video.pause(),
    previoustrack: () => skip(-1), nexttrack: () => skip(1),
    seekbackward: d => { video.currentTime = Math.max(0, video.currentTime - (d.seekOffset || 10)); },
    seekforward: d => { if (Number.isFinite(video.duration)) video.currentTime = Math.min(video.duration, video.currentTime + (d.seekOffset || 10)); },
    seekto: d => { if (Number.isFinite(d.seekTime) && Number.isFinite(video.duration)) video.currentTime = Math.min(video.duration, Math.max(0, d.seekTime)); }
  };
  for (const [action, handler] of Object.entries(actions)) {
    try { navigator.mediaSession.setActionHandler(action, detail => safely(() => handler(detail))); } catch {}
  }
}
$('#pip').hidden = native || !document.pictureInPictureEnabled;
$('#pip').onclick = () => safely(async () => {
  if (!current) return toast('请先播放视频');
  if (document.pictureInPictureElement) await document.exitPictureInPicture();
  else { audioOnly = false; renderControls(); await video.requestPictureInPicture(); }
});

render(); routePlaylist();
if (native) safely(async () => {
  const initial = await bridge('init');
  state.positions = { ...state.positions, ...initial.positions };
  if (initial.ids?.length) {
    queue = initial.ids; naturalQueue = state.lastQueue || [...queue]; current = getTrack(initial.id); queueIndex = queue.indexOf(initial.id); audioOnly = initial.audioOnly;
    if (current) { $('#mini').hidden = false; renderQueue(); }
  }
  updateSleep(initial.sleepUntil || 0);
  save(); render();
});

})();
