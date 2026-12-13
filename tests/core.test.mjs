import { test } from 'node:test';
import assert from 'node:assert/strict';
import { THEMES, themeById, moveTrack, subtitleVTT, emptyState, loadState, mergeScan, orderedQueue, nextIndex, clock, escapeHTML, VIDEO_EXT, validateBackup } from '../web/core.js';
test('目录重扫剔除失效文件、保留其他目录和列表引用', () => {
  const state = emptyState(); state.tracks = [{ id: 'a', sourceId: 'one' }, { id: 'b', sourceId: 'two' }]; state.playlists = [{ trackIds: ['a'] }];
  mergeScan(state, { id: 'one', name: '目录1' }, [{ id: 'c', name: 'c.mp4', sourceId: 'one' }]);
  assert.deepEqual(state.tracks.map(t => t.id).sort(), ['b', 'c']); assert.deepEqual(state.playlists[0].trackIds, ['a']);
});
test('乱序保持起播文件、无重复和遗漏，输入不变', () => {
  const ids = ['a', 'b', 'c', 'd', 'a'];
  const result = orderedQueue(ids, 'c', true, () => .1);
  assert.equal(result[0], 'c'); assert.equal(new Set(result).size, 4); assert.equal(ids.length, 5);
  assert.deepEqual(orderedQueue(ids, 'c', false), ['a', 'b', 'c', 'd']);
});
test('循环边界与空队列', () => {
  assert.equal(nextIndex(2, 3, 'off'), -1); assert.equal(nextIndex(2, 3, 'all'), 0);
  assert.equal(nextIndex(0, 3, 'all', -1), 2); assert.equal(nextIndex(0, 0, 'all'), -1);
});
test('损坏状态可恢复且兼容缺省设置', () => {
  assert.deepEqual(loadState('bad json'), emptyState());
  assert.equal(loadState('{"version":1,"tracks":[],"playlists":[]}').settings.speed, 1);
});
test('文件名转义、格式识别和长视频时间', () => {
  assert.equal(escapeHTML('<x>"&\''), '&lt;x&gt;&quot;&amp;&#39;');
  assert.equal(clock(7325), '2:02:05'); assert.equal(clock(NaN), '0:00');
  assert.ok(VIDEO_EXT.test('中文测试.MKV')); assert.ok(!VIDEO_EXT.test('movie.mp4.exe'));
});
test('备份拒绝无效封面和不完整记录，限制播放参数并去重', () => {
  const s = emptyState(); s.playlists = [{ id: 'p', name: 'test', cover: 'https://tracker.invalid/x', trackIds: [] }];
  assert.throws(() => validateBackup(JSON.stringify(s)), /无效数据/);
  s.playlists[0].cover = ''; s.playlists[0].trackIds = ['a', 'a'];
  s.settings.speed = 100; s.settings.volume = -5; s.positions = { a: -1, b: 'bad', c: 12 };
  const result = validateBackup(JSON.stringify(s));
  assert.equal(result.settings.speed, 3); assert.equal(result.settings.volume, 0);
  assert.deepEqual(result.playlists[0].trackIds, ['a']); assert.deepEqual(result.positions, { c: 12 });
  s.tracks = [{ name: 'missing-id' }]; assert.throws(() => validateBackup(JSON.stringify(s)), /无效数据/);
});

test('播放列表排序保留所有成员，首尾操作不丢失项目', () => {
  const ids = ['a', 'missing', 'b'];
  assert.deepEqual(moveTrack(ids, 'b', -1), ['a', 'b', 'missing']);
  assert.deepEqual(moveTrack(ids, 'a', -1), ids);
  assert.deepEqual(moveTrack(ids, 'b', 1), ids);
  assert.deepEqual(moveTrack(ids, 'unknown', -1), ids);
  assert.deepEqual(ids, ['a', 'missing', 'b']);
});
test('字幕支持带 BOM 的 VTT 和 Windows 换行的 SRT', () => {
  assert.equal(subtitleVTT('\uFEFFWEBVTT\r\n\r\n00:00:01.000 --> 00:00:02.000\r\n字幕'), 'WEBVTT\n\n00:00:01.000 --> 00:00:02.000\n字幕');
  assert.equal(subtitleVTT('1\r\n00:00:01,000 --> 00:00:02,000\r\n字幕'), 'WEBVTT\n\n1\n00:00:01.000 --> 00:00:02.000\n字幕');
});
test('旧数据缺少目录与进度仍能加载，异常播放参数不会中断初始化', () => {
  const state = loadState(JSON.stringify({ version: 1, tracks: [], playlists: [], positions: null, settings: { speed: -1, volume: 90 } }));
  assert.deepEqual(state.sources, []); assert.deepEqual(state.positions, {});
  assert.equal(state.settings.speed, .5); assert.equal(state.settings.volume, 1);
  assert.deepEqual(loadState(JSON.stringify({ version: 1, tracks: [null], playlists: [] })), emptyState());
});

test('主题选择随备份恢复，未知主题安全回退到白橙', () => {
  assert.equal(THEMES.length, 10); assert.equal(new Set(THEMES.map(t => t.id)).size, 10);
  assert.equal(THEMES.filter(t => t.kind === 'light').length, 5);
  assert.equal(themeById('unknown').id, 'terracotta');
  const state = emptyState(); state.settings.theme = 'nebula';
  assert.equal(validateBackup(JSON.stringify(state)).settings.theme, 'nebula');
  state.settings.theme = 'url(unsafe)';
  assert.equal(loadState(JSON.stringify(state)).settings.theme, 'terracotta');
});
test('十套主题正文和按钮文字的对比度均可读', () => {
  function luminance(hex) {
    const channels = hex.slice(1).match(/../g).map(x => parseInt(x, 16) / 255).map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
    return channels[0] * .2126 + channels[1] * .7152 + channels[2] * .0722;
  }
  function contrast(a, b) { const x = luminance(a), y = luminance(b); return (Math.max(x, y) + .05) / (Math.min(x, y) + .05); }
  for (const theme of THEMES) {
    assert.ok(contrast(theme.text, theme.bg) >= 4.5, theme.id + ' body');
    assert.ok(contrast(theme.muted, theme.surface) >= 4.5, theme.id + ' metadata');
    assert.ok(contrast(theme.onAccent, theme.accent) >= 4.5, theme.id + ' buttons');
  }
});
