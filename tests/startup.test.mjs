import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import vm from 'node:vm';
import { webcrypto } from 'node:crypto';

const html = await readFile(new URL('../web/index.html', import.meta.url), 'utf8');
const scripts = [...html.matchAll(/<script\b([^>]*)\bsrc="([^"]+)"[^>]*><\/script>/g)];
const sources = await Promise.all(scripts.map(async ([, , src]) => [src, await readFile(new URL('../web/' + src, import.meta.url), 'utf8')]));
function start({ stored = null, storageBlocked = false, native = false, mediaSession = null, hash = '', nativeRequest = null } = {}) {
  let saved = stored;
  const listeners = {}, windowListeners = {}, bodyClasses = new Set();
  const location = { pathname: '/index.html', search: '', hash };
  const historyEntries = [{ state: null, hash: '' }];
  const history = { state: null, pushState(state, _, url) { this.state = state; location.hash = url; historyEntries.push({ state, hash: url }); }, replaceState(state, _, url) { this.state = state; location.hash = url.startsWith('#') ? url : ''; historyEntries[historyEntries.length - 1] = { state, hash: location.hash }; }, back() { if (historyEntries.length > 1) historyEntries.pop(); const previous = historyEntries.at(-1); this.state = previous.state; location.hash = previous.hash; windowListeners.popstate?.(); } };
  const elements = new Map([...html.matchAll(/<[^>]*\bid="([^"]+)"[^>]*>/g)].map(([tag, id]) => [id, {
    id, hidden: /\bhidden\b/.test(tag), value: ({ 'playlist-sort': 'manual', sort: 'name', speed: '1', 'default-speed': '1', volume: '1' })[id] || '',
    scrollTop: 0, click() { this.clicked = true; }, style: {}, textContent: '', innerHTML: '', dataset: {}, paused: true,
    setAttribute(name, value) { this[name] = value; }, classList: { toggle() {}, add() {} }, querySelectorAll: () => [], addEventListener() {}, matches: () => false, scrollIntoView() {},
    duration: 120, currentTime: 0, playbackRate: 1, volume: 1,
    play() { this.paused = false; this.onloadedmetadata?.(); return Promise.resolve(); }, pause() { this.paused = true; }
  }]));
  let parsedDialog = '', inputs = [];
  function dialogInputs() {
    const markup = elements.get('dialog-body').innerHTML;
    if (parsedDialog !== markup) {
      parsedDialog = markup;
      inputs = [...markup.matchAll(/<input\b[^>]*>/g)].map(([tag]) => {
        const attr = name => tag.match(new RegExp('\\b' + name + '="([^"]*)"'))?.[1] || '';
        return { id: attr('id'), name: attr('name'), value: attr('value'), checked: /\bchecked\b/.test(tag) };
      });
    }
    return inputs;
  }
  elements.get('theme-dialog').showModal = () => { elements.get('theme-dialog').open = true; };
  elements.get('theme-dialog').close = () => { elements.get('theme-dialog').open = false; };
  elements.get('dialog').close = value => { const d = elements.get('dialog'); d.returnValue = value; d.open = false; d.onclose?.(); };
  elements.get('dialog').showModal = () => { elements.get('dialog').open = true; };
  const tabs = ['library', 'playlists', 'settings'].map(tab => ({ dataset: { tab }, classList: { toggle() {} } }));
  const context = vm.createContext({
    document: {
      body: { classList: { add(...names) { names.forEach(name => bodyClasses.add(name)); }, toggle(name, enabled) { if (enabled) bodyClasses.add(name); else bodyClasses.delete(name); return enabled; }, contains(name) { return bodyClasses.has(name); } } },
      documentElement: { dataset: {}, style: { setProperty(name, value) { this[name] = value; } } },
      querySelector(selector) { const element = elements.get(selector.slice(1)) || dialogInputs().find(input => input.id === selector.slice(1)); assert.ok(element, `Missing element ${selector}`); return element; },
      querySelectorAll: selector => { if (selector === '[data-tab]') return tabs; const name = selector.match(/^\[name=([^\]]+)\]/)?.[1]; return name ? dialogInputs().filter(input => input.name === name && (!selector.endsWith(':checked') || input.checked)) : []; }, addEventListener(name, fn) { listeners[name] = fn; }
    },
    window: { ...(native ? { Android: { request(raw) { nativeRequest?.(JSON.parse(raw)); } } } : {}), history, scrollY: 0, scrollTo() {}, addEventListener(name, handler) { windowListeners[name] = handler; } },
    location, navigator: mediaSession ? { mediaSession } : {}, MediaMetadata: class { constructor(data) { Object.assign(this, data); } }, URLSearchParams, URL, Map, Set, console, crypto: webcrypto,
    localStorage: { getItem() { if (storageBlocked) throw new Error('Storage disabled'); return stored; }, setItem(key, value) { saved = value; } },
    setTimeout: () => 1, clearTimeout() {}, setInterval() {}
  });
  for (const [name, source] of sources) vm.runInContext(source, context, { filename: name });
  return { bodyClasses, document: context.document, history, dialogInputs, closeDialog(ok) { const d = elements.get('dialog'); d.returnValue = ok ? 'ok' : 'cancel'; d.open = false; d.onclose(); }, elements, tabs, context, saved: () => JSON.parse(saved), click: data => { const target = { id: data.id || '', dataset: data }; return listeners.click({ target: { closest: () => target } }); } };
}
test('直接打开 HTML 的脚本无需模块加载，并成功切换全部标签', () => {
  assert.equal(scripts.length, 2);
  assert.ok(scripts.every(([, attributes]) => !/type="module"/.test(attributes)));
  const { elements, tabs } = start();
  for (const tab of tabs) {
    tab.onclick();
    for (const name of ['library', 'playlists', 'settings']) assert.equal(elements.get(`${name}-panel`).hidden, name !== tab.dataset.tab);
  }
  assert.match(elements.get('track-list').innerHTML, /从这里开始/);
  assert.match(elements.get('playlist-list').innerHTML, /新建播放列表/);
});
test('浏览器禁止本地存储时导航仍可用', () => {
  const { tabs, elements } = start({ storageBlocked: true });
  tabs[2].onclick(); assert.equal(elements.get('settings-panel').hidden, false);
});
test('原生状态同步倍速、循环、后台定时并恢复播放界面', () => {
  const { context, elements } = start({ native: true });
  context.window.nativeStatus({ speed: 1.5, repeat: 'all', sleepUntil: Date.now() + 60000 });
  assert.equal(elements.get('speed').value, 1.5);
  assert.match(elements.get('sleep-status').textContent, /分钟后暂停/);
  context.window.nativeStatus({ sleepUntil: 0 });
  assert.equal(elements.get('sleep').value, '0');
});

test('列表排序经点击事件保存，刷新后成员顺序不丢失', async () => {
  const stored = JSON.stringify({ version: 1, tracks: [{ id: 'a', name: 'A.mp4' }, { id: 'b', name: 'B.mp4' }], sources: [], playlists: [{ id: 'p', name: '片单', trackIds: ['a', 'b'] }], settings: {} });
  const app = start({ stored });
  app.tabs[1].onclick(); await app.click({ list: 'p' });
  assert.match(app.elements.get('playlist-tracks').innerHTML, /B.mp4/);
  await app.click({ move: 'b', direction: '-1' });
  assert.deepEqual(app.saved().playlists[0].trackIds, ['b', 'a']);
  const restored = start({ stored: JSON.stringify(app.saved()) });
  restored.tabs[1].onclick(); await restored.click({ list: 'p' });
  const detail = restored.elements.get('playlist-tracks').innerHTML;
  assert.ok(detail.indexOf('B.mp4') < detail.indexOf('A.mp4'));
});
test('浏览器本地视频可启动，锁屏媒体控制可暂停、继续、跳转', async () => {
  const actions = {};
  const mediaSession = { setActionHandler(name, fn) { actions[name] = fn; }, setPositionState() {} };
  const app = start({ mediaSession });
  const file = Object.assign(new Blob(['test'], { type: 'video/mp4' }), { name: 'sample.mp4', webkitRelativePath: '' });
  app.elements.get('files-input').onchange({ target: { files: [file], value: '' } });
  const id = app.saved().tracks[0].id;
  await app.click({ play: id });
  const video = app.elements.get('video');
  assert.equal(video.paused, false);
  assert.equal(mediaSession.metadata.title, 'sample.mp4');
  assert.equal(mediaSession.playbackState, 'playing');
  await actions.pause(); assert.equal(video.paused, true);
  await actions.play(); assert.equal(video.paused, false);
  await actions.seekto({ seekTime: 45 }); assert.equal(video.currentTime, 45);
  await actions.seekforward({ seekOffset: 100 }); assert.equal(video.currentTime, 120);
  await actions.seekbackward({ seekOffset: 200 }); assert.equal(video.currentTime, 0);
  URL.revokeObjectURL(video.src);
});

function libraryFixture() {
  return { version: 1, sources: [{ id: 'files', name: '单独打开的文件' }, { id: 'dir', name: '课程目录' }],
    tracks: [{ id: 'a', name: 'A.mp4', sourceId: 'files', folder: '单独打开的文件' }, { id: 'b', name: 'B.mp4', sourceId: 'files', folder: '单独打开的文件' }, { id: 'c', name: 'C.mp4', sourceId: 'dir', folder: '课程目录' }],
    playlists: [{ id: 'p', name: '已有列表', trackIds: ['c', 'a'] }], settings: {} };
}
test('旧版单独打开的海量文件自动折叠为文件夹，不在首页铺开', async () => {
  const fixture = libraryFixture();
  fixture.tracks = Array.from({ length: 1000 }, (_, i) => ({ id: String(i), name: `video-${i}.mp4`, sourceId: 'files' }));
  const app = start({ stored: JSON.stringify(fixture) });
  const home = app.elements.get('track-list').innerHTML;
  assert.match(home, /data-folder="files"/);
  assert.match(home, /1000 个视频/);
  assert.doesNotMatch(home, /data-play=/);
  await app.click({ folder: 'files' });
  assert.equal((app.elements.get('track-list').innerHTML.match(/data-play=/g) || []).length, 1000);
  app.elements.get('back-folders').onclick();
  assert.doesNotMatch(app.elements.get('track-list').innerHTML, /data-play=/);
});
test('文件夹内全选只选择当前目录，多选标题点击不会启动播放', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  await app.click({ folder: 'files' });
  app.elements.get('select-mode').onclick();
  app.elements.get('select-all').onclick();
  assert.equal(app.elements.get('selection-count').textContent, '已选 2 项');
  assert.match(app.elements.get('track-list').innerHTML, /data-select-track="a"/);
  assert.doesNotMatch(app.elements.get('track-list').innerHTML, /data-play=/);
  await app.click({ selectTrack: 'a' });
  assert.equal(app.elements.get('selection-count').textContent, '已选 1 项');
  assert.equal(app.elements.get('video').paused, true);
  app.elements.get('selection-exit').onclick();
  assert.equal(app.elements.get('batch-add').disabled, true);
});
test('搜索结果全选不包含隐藏文件，批量添加保留旧成员、顺序并去重', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.elements.get('search').value = 'B.mp4'; app.elements.get('search').oninput();
  app.elements.get('select-mode').onclick(); app.elements.get('select-all').onclick();
  assert.equal(app.elements.get('selection-count').textContent, '已选 1 项');
  const adding = app.elements.get('batch-add').onclick();
  app.dialogInputs().find(input => input.name === 'batch-target').checked = true;
  app.closeDialog(true); await adding;
  assert.deepEqual(app.saved().playlists[0].trackIds, ['c', 'a', 'b']);
  assert.equal(app.elements.get('selection-bar').hidden, true);
});
test('整文件夹多选支持跨目录保留选择，取消对话框不修改列表', async () => {
  const fixture = libraryFixture();
  const app = start({ stored: JSON.stringify(fixture) });
  app.elements.get('select-mode').onclick(); await app.click({ selectFolder: 'files' });
  assert.equal(app.elements.get('selection-count').textContent, '已选 2 项');
  await app.click({ folder: 'dir' }); app.elements.get('select-all').onclick();
  assert.equal(app.elements.get('selection-count').textContent, '已选 3 项');
  const adding = app.elements.get('batch-add').onclick(); app.closeDialog(false); await adding;
  assert.equal(app.elements.get('selection-count').textContent, '已选 3 项');
  assert.deepEqual(app.saved().playlists, fixture.playlists);
});
test('无播放列表时可从多选直接新建列表，一次收录全部所选文件', async () => {
  const fixture = libraryFixture(); fixture.playlists = [];
  const app = start({ stored: JSON.stringify(fixture) });
  app.elements.get('select-mode').onclick(); app.elements.get('select-all').onclick();
  const adding = app.elements.get('batch-add').onclick();
  app.dialogInputs().find(input => input.id === 'batch-list-name').value = '我的收藏';
  app.closeDialog(true); await adding;
  assert.equal(app.saved().playlists[0].name, '我的收藏');
  assert.deepEqual(app.saved().playlists[0].trackIds, ['a', 'b', 'c']);
});
test('播放列表编辑支持一次全选和取消全选', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.tabs[1].onclick(); await app.click({ list: 'p' });
  const editing = app.click({ id: 'edit-tracks' });
  await app.click({ checkAll: 'list-track' });
  assert.ok(app.dialogInputs().filter(input => input.name === 'list-track').every(input => input.checked));
  await app.click({ uncheckAll: 'list-track' });
  assert.ok(app.dialogInputs().filter(input => input.name === 'list-track').every(input => !input.checked));
  await app.click({ checkAll: 'list-track' }); app.closeDialog(true); await editing;
  assert.deepEqual(app.saved().playlists[0].trackIds, ['c', 'a', 'b']);
});

test('十套主题即时切换并持久化，页面与播放器数据不被重置', async () => {
  const fixture = libraryFixture();
  const app = start({ stored: JSON.stringify(fixture) });
  assert.equal(app.document.documentElement.dataset.theme, 'terracotta');
  const ids = ['terracotta', 'black-green', 'coast', 'lavender', 'rose', 'celadon', 'midnight', 'nebula', 'cocoa', 'glacier'];
  assert.equal((app.elements.get('theme-grid').innerHTML.match(/data-theme-id=/g) || []).length, 10);
  for (const themeId of ids) {
    await app.click({ themeId });
    assert.equal(app.document.documentElement.dataset.theme, themeId);
    assert.equal(app.saved().settings.theme, themeId);
    assert.deepEqual(app.saved().tracks, fixture.tracks);
    assert.deepEqual(app.saved().playlists, fixture.playlists);
  }
  const restored = start({ stored: JSON.stringify(app.saved()) });
  assert.equal(restored.document.documentElement.dataset.theme, 'glacier');
  assert.equal(restored.document.documentElement.style.colorScheme, 'dark');
  assert.match(restored.elements.get('current-theme').textContent, /石墨冰川/);
});
test('详情是独立场景，隐藏首页并支持返回、浏览器历史和深链接', async () => {
  const fixture = libraryFixture();
  const app = start({ stored: JSON.stringify(fixture) });
  app.tabs[1].onclick(); await app.click({ list: 'p' });
  assert.equal(app.elements.get('playlist-detail-panel').hidden, false);
  for (const id of ['home-header', 'home-tabs', 'playlists-panel']) assert.equal(app.elements.get(id).hidden, true);
  assert.equal(app.history.state.playlistId, 'p');
  await app.click({ id: 'back-list' });
  assert.equal(app.elements.get('playlist-detail-panel').hidden, true);
  assert.equal(app.elements.get('playlists-panel').hidden, false);
  assert.equal(app.elements.get('home-header').hidden, false);
  const deepLink = start({ stored: JSON.stringify(fixture), hash: '#playlist=p' });
  assert.equal(deepLink.elements.get('playlist-detail-panel').hidden, false);
  assert.match(deepLink.elements.get('playlist-detail').innerHTML, /已有列表/);
  assert.equal(deepLink.context.window.handleBack(), true);
  assert.equal(deepLink.elements.get('playlist-detail-panel').hidden, true);
});
test('详情搜索排序不修改原始顺序，全选只移除搜索匹配的列表成员', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.tabs[1].onclick(); await app.click({ list: 'p' });
  app.elements.get('playlist-sort').value = 'name'; app.elements.get('playlist-sort').onchange();
  let rows = app.elements.get('playlist-tracks').innerHTML;
  assert.ok(rows.indexOf('A.mp4') < rows.indexOf('C.mp4'));
  app.elements.get('playlist-search').value = 'C.mp4'; app.elements.get('playlist-search').oninput();
  rows = app.elements.get('playlist-tracks').innerHTML;
  assert.match(rows, /C.mp4/); assert.doesNotMatch(rows, /A.mp4/);
  app.elements.get('playlist-select-mode').onclick(); app.elements.get('playlist-select-all').onclick();
  assert.equal(app.elements.get('playlist-selection-count').textContent, '已选 1 项');
  const removing = app.elements.get('playlist-remove-selected').onclick(); app.closeDialog(true); await removing;
  assert.deepEqual(app.saved().playlists[0].trackIds, ['a']);
  assert.equal(app.saved().tracks.length, 3);
});
test('安卓返回在多选时先退出多选，再退出详情，空列表仍可进入管理', async () => {
  const fixture = libraryFixture(); fixture.playlists[0].trackIds = [];
  const app = start({ stored: JSON.stringify(fixture) });
  app.tabs[1].onclick(); await app.click({ list: 'p' });
  assert.match(app.elements.get('playlist-tracks').innerHTML, /还没有可用的视频/);
  app.elements.get('playlist-select-mode').onclick();
  assert.equal(app.context.window.handleBack(), true);
  assert.equal(app.elements.get('playlist-detail-panel').hidden, false);
  assert.equal(app.elements.get('playlist-selection-bar').hidden, true);
  assert.equal(app.context.window.handleBack(), true);
  assert.equal(app.elements.get('playlist-detail-panel').hidden, true);
});

test('主题选项默认收起，点击设置项才弹出，选中后收起并保留配色', async () => {
  const app = start(); app.tabs[2].onclick();
  assert.ok(!app.elements.get('theme-dialog').open);
  app.elements.get('theme-picker-open').onclick();
  assert.equal(app.elements.get('theme-dialog').open, true);
  await app.click({ themeId: 'coast' });
  assert.equal(app.elements.get('theme-dialog').open, false);
  assert.equal(app.elements.get('current-theme').textContent, '雾蓝海岸');
  assert.equal(app.saved().settings.theme, 'coast');
  app.elements.get('theme-picker-open').onclick();
  assert.equal(app.context.window.handleBack(), true);
  assert.equal(app.elements.get('theme-dialog').open, false);
  assert.equal(app.document.documentElement.dataset.theme, 'coast');
});

test('视频库顶部原位切换，多选前后固定行槽保留，退出清空选择', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  await app.click({ folder: 'files' });
  const normal = app.elements.get('track-list').innerHTML;
  assert.equal((normal.match(/class="selection-slot"/g) || []).length, 2);
  assert.equal((normal.match(/class="row-action-slot"/g) || []).length, 2);
  assert.equal(app.elements.get('library-browse-toolbar').hidden, false);
  assert.equal(app.elements.get('library-selection-toolbar').hidden, true);
  app.elements.get('track-list').scrollTop = 320;
  app.elements.get('select-mode').onclick();
  assert.equal(app.elements.get('track-list').scrollTop, 320);
  const selected = app.elements.get('track-list').innerHTML;
  assert.equal((selected.match(/class="selection-slot"/g) || []).length, 2);
  assert.equal((selected.match(/class="row-action-slot"/g) || []).length, 2);
  assert.equal((selected.match(/class="thumb"/g) || []).length, 2);
  assert.equal(app.elements.get('library-browse-toolbar').hidden, true);
  assert.equal(app.elements.get('library-selection-toolbar').hidden, false);
  assert.equal(app.elements.get('selection-hint').textContent, '请选择视频');
  assert.equal(app.elements.get('selection-bar').hidden, false);
  app.elements.get('select-all').onclick();
  app.elements.get('selection-exit').onclick();
  assert.equal(app.elements.get('selection-count').textContent, '已选 0 项');
  assert.equal(app.elements.get('selection-bar').hidden, true);
  assert.equal(app.elements.get('library-browse-toolbar').hidden, false);
});
test('全选按钮切换为取消全选，只清除当前搜索结果，保留其他目录选择', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.elements.get('select-mode').onclick(); app.elements.get('select-all').onclick();
  assert.equal(app.elements.get('select-all').textContent, '取消全选');
  app.elements.get('search').value = 'A.mp4'; app.elements.get('search').oninput();
  app.elements.get('select-all').onclick();
  assert.equal(app.elements.get('select-all').textContent, '全选');
  assert.equal(app.elements.get('selection-count').textContent, '已选 2 项');
  app.elements.get('select-all').onclick();
  assert.equal(app.elements.get('selection-count').textContent, '已选 3 项');
  app.elements.get('search').value = 'missing'; app.elements.get('search').oninput();
  assert.equal(app.elements.get('select-all').disabled, true);
  assert.equal(app.elements.get('batch-add').disabled, false);
});
test('详情多选全选可撤销，安卓返回先退出选择并保留详情', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.tabs[1].onclick(); await app.click({ list: 'p' });
  const normal = app.elements.get('playlist-tracks').innerHTML;
  app.elements.get('playlist-select-mode').onclick();
  assert.equal(app.elements.get('playlist-selection-toolbar').hidden, false);
  assert.equal(app.elements.get('playlist-browse-toolbar').hidden, true);
  assert.equal(app.elements.get('playlist-selection-bar').hidden, false);
  const selected = app.elements.get('playlist-tracks').innerHTML;
  for (const className of ['selection-slot', 'row-action-slot', 'detail-thumb']) {
    assert.equal((selected.match(new RegExp('class="' + className + '"', 'g')) || []).length, (normal.match(new RegExp('class="' + className + '"', 'g')) || []).length);
  }
  app.elements.get('playlist-select-all').onclick();
  assert.equal(app.elements.get('playlist-select-all').textContent, '取消全选');
  app.elements.get('playlist-select-all').onclick();
  assert.equal(app.elements.get('playlist-selection-count').textContent, '已选 0 项');
  assert.equal(app.elements.get('playlist-remove-selected').disabled, true);
  assert.equal(app.context.window.handleBack(), true);
  assert.equal(app.elements.get('playlist-detail-panel').hidden, false);
  assert.equal(app.elements.get('playlist-selection-bar').hidden, true);
  assert.equal(app.elements.get('playlist-browse-toolbar').hidden, false);
});
test('离开多选页面隐藏底部操作，原有播放状态不受影响', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.elements.get('select-mode').onclick(); app.elements.get('select-all').onclick();
  assert.equal(app.elements.get('selection-bar').hidden, false);
  app.elements.get('mini').hidden = false;
  app.elements.get('video').paused = false;
  app.tabs[2].onclick();
  assert.equal(app.elements.get('selection-bar').hidden, true);
  assert.equal(app.elements.get('playlist-selection-bar').hidden, true);
  assert.equal(app.elements.get('mini').hidden, false);
  assert.equal(app.elements.get('video').paused, false);
  app.tabs[0].onclick();
  assert.equal(app.elements.get('library-selection-toolbar').hidden, true);
});

test('安卓紧凑布局在所有主 Tab 共用同一个可见顶部菜单', () => {
  const app = start({ native: true, stored: JSON.stringify(libraryFixture()) });
  assert.ok(app.bodyClasses.has('native-app')); assert.ok(app.bodyClasses.has('compact-app'));
  for (const tab of app.tabs) {
    tab.onclick();
    assert.equal(app.elements.get('home-header').hidden, false);
    assert.equal(app.elements.get('home-tabs').hidden, false);
    assert.ok(app.elements.has('add-menu'));
  }
  assert.ok(!html.includes('id="home-hero"'));
});
test('只有迷你播放器可见时才增加底部空间，多选开关不改变该状态', () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  assert.equal(app.bodyClasses.has('has-mini-player'), false);
  app.elements.get('select-mode').onclick();
  assert.equal(app.bodyClasses.has('has-mini-player'), false);
  app.elements.get('selection-exit').onclick();
  app.elements.get('mini').hidden = false; app.context.window.nativeStatus({});
  assert.equal(app.bodyClasses.has('has-mini-player'), true);
  app.elements.get('select-mode').onclick();
  assert.equal(app.bodyClasses.has('has-mini-player'), true);
  app.elements.get('selection-exit').onclick();
  assert.equal(app.bodyClasses.has('has-mini-player'), true);
});

test('从设置打开文件，取消仍停留设置，成功后定位新文件夹', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) }); app.tabs[2].onclick();
  app.elements.get('add-menu').open = true;
  await app.elements.get('open-files').onclick();
  assert.equal(app.elements.get('add-menu').open, false);
  assert.equal(app.elements.get('files-input').clicked, true);
  app.elements.get('files-input').onchange({ target: { files: [], value: '' } });
  assert.equal(app.elements.get('settings-panel').hidden, false);
  const file = Object.assign(new Blob(['video'], { type: 'video/mp4' }), { name: 'new.mp4', webkitRelativePath: '' });
  app.elements.get('files-input').onchange({ target: { files: [file], value: '' } });
  assert.equal(app.elements.get('library-panel').hidden, false);
  assert.equal(app.elements.get('settings-panel').hidden, true);
  assert.equal(app.elements.get('library-heading').textContent, '单独打开的文件');
  assert.match(app.elements.get('track-list').innerHTML, /new.mp4/);
  assert.equal(app.elements.get('track-list').scrollTop, 0);
});
test('安卓扫描取消保留当前 Tab，扫描成功切换视频库并定位目录', async () => {
  const requests = [];
  const app = start({ native: true, nativeRequest: request => requests.push(request), stored: JSON.stringify(libraryFixture()) });
  app.tabs[1].onclick(); app.elements.get('add-menu').open = true;
  const cancelled = app.elements.get('scan').onclick();
  let request = requests.findLast(request => request.op === 'scan');
  app.context.window.nativeReply(request.id, null, null); await cancelled;
  assert.equal(app.elements.get('playlists-panel').hidden, false);
  const scanning = app.elements.get('scan').onclick(); request = requests.findLast(request => request.op === 'scan');
  app.context.window.nativeReply(request.id, { source: { id: 'content://new', name: '新目录' }, tracks: [{ id: 'new', name: 'New.mp4', sourceId: 'content://new', uri: 'content://new/movie' }] }, null);
  await scanning;
  assert.equal(app.elements.get('library-panel').hidden, false);
  assert.equal(app.elements.get('library-heading').textContent, '新目录');
  assert.match(app.elements.get('track-list').innerHTML, /New.mp4/);
  assert.equal(app.elements.get('scan').disabled, false);
});
test('文件夹和列表只保留各自滚动位置，搜索重置列表不会修改其他页面', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.elements.get('track-list').scrollTop = 150;
  await app.click({ folder: 'files' });
  assert.equal(app.elements.get('track-list').scrollTop, 0);
  app.elements.get('track-list').scrollTop = 320;
  app.elements.get('select-mode').onclick(); assert.equal(app.elements.get('track-list').scrollTop, 320);
  app.elements.get('selection-exit').onclick(); app.tabs[2].onclick();
  app.elements.get('settings-scroll').scrollTop = 90;
  app.tabs[0].onclick(); assert.equal(app.elements.get('track-list').scrollTop, 320);
  app.elements.get('search').value = 'A'; app.elements.get('search').oninput();
  assert.equal(app.elements.get('track-list').scrollTop, 0);
  app.elements.get('back-folders').onclick(); assert.equal(app.elements.get('track-list').scrollTop, 150);
  app.tabs[1].onclick(); app.elements.get('playlist-list').scrollTop = 200;
  await app.click({ list: 'p' }); app.elements.get('playlist-tracks').scrollTop = 280;
  app.elements.get('playlist-select-mode').onclick(); assert.equal(app.elements.get('playlist-tracks').scrollTop, 280);
  app.elements.get('playlist-selection-exit').onclick(); await app.click({ id: 'back-list' });
  assert.equal(app.elements.get('playlist-list').scrollTop, 200);
  app.tabs[2].onclick(); assert.equal(app.elements.get('settings-scroll').scrollTop, 90);
});
test('加号菜单优先由安卓返回关闭，不误退当前列表', async () => {
  const app = start({ stored: JSON.stringify(libraryFixture()) });
  app.tabs[1].onclick(); app.elements.get('add-menu').open = true;
  assert.equal(app.context.window.handleBack(), true);
  assert.equal(app.elements.get('add-menu').open, false);
  assert.equal(app.elements.get('playlists-panel').hidden, false);
});
