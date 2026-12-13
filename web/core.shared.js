// Shared runtime for direct file previews, HTTP previews and Android WebView.
(() => {
const THEMES = [
  { id: 'terracotta', name: '暖砂陶橙', kind: 'light', description: '暖白 · 陶橙 · 深灰', bg: '#F6F3EE', surface: '#FFFEFB', canvas: '#EDE7DF', line: '#E3D9CE', text: '#292622', muted: '#74695E', accent: '#B6573B', onAccent: '#FFFFFF', soft: '#F5E3D8', danger: '#AF3434' },
  { id: 'black-green', name: '黑曜青柠', kind: 'dark', description: '墨黑 · 青柠 · 雾灰', bg: '#111715', surface: '#1B2420', canvas: '#090E0B', line: '#354139', text: '#EEF1E9', muted: '#A6B2A8', accent: '#B5F36B', onAccent: '#18230E', soft: '#293B22', danger: '#FFAD9B' },
  { id: 'coast', name: '雾蓝海岸', kind: 'light', description: '雾白 · 海蓝 · 石灰', bg: '#F0F5FA', surface: '#FFFFFF', canvas: '#E4EBF3', line: '#CDDBE9', text: '#203044', muted: '#5D7188', accent: '#2766A1', onAccent: '#FFFFFF', soft: '#DFECF7', danger: '#B53743' },
  { id: 'lavender', name: '薰衣草庭', kind: 'light', description: '浅紫 · 鸢尾 · 墨紫', bg: '#F6F2FA', surface: '#FFFDFF', canvas: '#EBE4F2', line: '#DDD0E8', text: '#31263D', muted: '#776581', accent: '#79539D', onAccent: '#FFFFFF', soft: '#EEE2F6', danger: '#AE354E' },
  { id: 'rose', name: '玫瑰奶茶', kind: 'light', description: '奶白 · 玫瑰 · 可可', bg: '#FAF1F1', surface: '#FFFCFC', canvas: '#F0E2E1', line: '#E9CED1', text: '#3E292D', muted: '#84666B', accent: '#A84B64', onAccent: '#FFFFFF', soft: '#F6E0E6', danger: '#AB3232' },
  { id: 'celadon', name: '青瓷竹影', kind: 'light', description: '瓷白 · 松青 · 深墨', bg: '#EFF5F0', surface: '#FCFFFC', canvas: '#E0EBE2', line: '#CEDDD1', text: '#25382E', muted: '#60776A', accent: '#397559', onAccent: '#FFFFFF', soft: '#DCEEE1', danger: '#AE3B42' },
  { id: 'midnight', name: '午夜靛蓝', kind: 'dark', description: '夜蓝 · 星蓝 · 银白', bg: '#111827', surface: '#1B263B', canvas: '#0A0F1B', line: '#34435C', text: '#EDF2FC', muted: '#A2B1CB', accent: '#9DBEFF', onAccent: '#14223C', soft: '#283D60', danger: '#FFA8B2' },
  { id: 'nebula', name: '紫夜星云', kind: 'dark', description: '深紫 · 雾紫 · 星白', bg: '#1C1628', surface: '#2A203A', canvas: '#110D1B', line: '#483859', text: '#F5ECFF', muted: '#B5A4C9', accent: '#D4B2FA', onAccent: '#2D1845', soft: '#443057', danger: '#FFADC3' },
  { id: 'cocoa', name: '可可琥珀', kind: 'dark', description: '可可 · 琥珀 · 奶油', bg: '#211A17', surface: '#302621', canvas: '#16110F', line: '#514035', text: '#FBF0E3', muted: '#C0A997', accent: '#EDB66C', onAccent: '#34220C', soft: '#4C3824', danger: '#FFAA95' },
  { id: 'glacier', name: '石墨冰川', kind: 'dark', description: '石墨 · 冰蓝 · 冷白', bg: '#151B20', surface: '#202B32', canvas: '#0D1216', line: '#374750', text: '#EDF7FA', muted: '#A2BAC5', accent: '#89D4E5', onAccent: '#12323B', soft: '#25434F', danger: '#FFABB2' }
];
const themeById = id => THEMES.find(theme => theme.id === id) || THEMES[0];
const VIDEO_EXT = /\.(mp4|m4v|mkv|webm|mov|avi|3gp|ts|m2ts|mpeg|mpg|wmv|flv|ogv)$/i;
const emptyState = () => ({ version: 1, tracks: [], sources: [], playlists: [], positions: {}, settings: { theme: 'terracotta', speed: 1, volume: 1, repeat: 'off', shuffle: false } });
function loadState(raw) {
  try {
    const s = JSON.parse(raw);
    if (s?.version !== 1 || !Array.isArray(s.tracks) || !Array.isArray(s.playlists) || !Array.isArray(s.sources ?? [])) return emptyState();
    const result = { ...emptyState(), ...s, sources: s.sources ?? [], settings: { ...emptyState().settings, ...s.settings } };
    if (!result.tracks.every(t => t && typeof t.id === 'string' && typeof t.name === 'string') ||
        !result.playlists.every(p => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.trackIds)) ||
        !result.sources.every(source => source && typeof source.id === 'string' && typeof source.name === 'string')) return emptyState();
    result.settings.theme = themeById(result.settings.theme).id;
    result.positions = result.positions && typeof result.positions === 'object' && !Array.isArray(result.positions) ? result.positions : {};
    result.settings.speed = Math.max(.5, Math.min(3, Number(result.settings.speed) || 1));
    const volume = Number(result.settings.volume);
    result.settings.volume = Number.isFinite(volume) ? Math.max(0, Math.min(1, volume)) : 1;
    if (!['off', 'one', 'all'].includes(result.settings.repeat)) result.settings.repeat = 'off';
    return result;
  } catch { return emptyState(); }
}
function mergeScan(state, source, tracks) {
  const others = state.tracks.filter(t => t.sourceId !== source.id);
  const unique = new Map([...others, ...tracks].map(t => [t.id, t]));
  state.tracks = [...unique.values()].sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }));
  state.sources = [...state.sources.filter(s => s.id !== source.id), source];
  return state;
}
function orderedQueue(ids, start, shuffle, random = Math.random) {
  const unique = [...new Set(ids)];
  if (!shuffle) return unique;
  const rest = unique.filter(id => id !== start);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(random() * (i + 1));
    [rest[i], rest[j]] = [rest[j], rest[i]];
  }
  return unique.includes(start) ? [start, ...rest] : rest;
}
function nextIndex(index, length, repeat, direction = 1) {
  if (!length) return -1;
  const n = index + direction;
  if (n >= 0 && n < length) return n;
  return repeat === 'all' ? (n + length) % length : -1;
}
function clock(seconds) {
  const n = Math.max(0, Math.floor(Number(seconds) || 0));
  return n >= 3600 ? `${Math.floor(n / 3600)}:${String(Math.floor(n / 60) % 60).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}
const escapeHTML = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
function validateBackup(text) {
  if (text.length > 16 * 1024 * 1024) throw new Error('备份不能超过 16 MB');
  const raw = JSON.parse(text);
  if (raw?.version !== 1 || !Array.isArray(raw.playlists) || !Array.isArray(raw.tracks) || !Array.isArray(raw.sources) || raw.playlists.length > 500 || raw.tracks.length > 100000) throw new Error('备份格式不正确');
  const valid = s => typeof s === 'string' && s.length < 10000;
  if (!raw.tracks.every(t => t && valid(t.id) && valid(t.name) && valid(t.sourceId) && valid(t.uri)) || !raw.sources.every(s => s && valid(s.id) && valid(s.name)) || !raw.playlists.every(p => p && valid(p.id) && valid(p.name) && Array.isArray(p.trackIds) && p.trackIds.every(valid) && (!p.cover || /^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/.test(p.cover)))) throw new Error('备份包含无效数据');
  const s = loadState(text);
  s.positions = s.positions && typeof s.positions === 'object' && !Array.isArray(s.positions) ? Object.fromEntries(Object.entries(s.positions).filter(([,v]) => Number.isFinite(v) && v >= 0)) : {};
  s.settings.speed = Math.max(.5, Math.min(3, Number(s.settings.speed) || 1));
  s.settings.volume = Math.max(0, Math.min(1, Number(s.settings.volume) || 0));
  if (!['off', 'one', 'all'].includes(s.settings.repeat)) s.settings.repeat = 'off';
  s.tracks = [...new Map(s.tracks.map(t => [t.id, t])).values()];
  s.playlists = [...new Map(s.playlists.map(p => [p.id, { ...p, trackIds: [...new Set(p.trackIds)] }])).values()];
  return s;
}

function moveTrack(ids, id, direction) {
  const index = ids.indexOf(id), target = index + direction;
  if (![-1, 1].includes(direction) || index < 0 || target < 0 || target >= ids.length) return [...ids];
  const result = [...ids];
  [result[index], result[target]] = [result[target], result[index]];
  return result;
}
function subtitleVTT(text) {
  text = String(text).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  return /^WEBVTT(?:\s|$)/.test(text) ? text : 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
}
function groupLibrary(tracks, sources = []) {
  const groups = new Map(sources.map(source => [source.id, { id: source.id, name: source.name, tracks: [] }]));
  for (const track of tracks) {
    const id = track.sourceId || 'unfiled';
    if (!groups.has(id)) groups.set(id, { id, name: track.folder || '单独打开的文件', tracks: [] });
    groups.get(id).tracks.push(track);
  }
  return [...groups.values()];
}
function appendToPlaylists(state, trackIds, playlistIds) {
  const available = new Set(state.tracks.map(track => track.id));
  const ids = [...new Set(trackIds)].filter(id => available.has(id));
  const targets = new Set(playlistIds);
  for (const playlist of state.playlists) {
    if (targets.has(playlist.id)) playlist.trackIds = [...new Set([...playlist.trackIds, ...ids])];
  }
  return ids.length;
}
globalThis.VideoPlayCore = { THEMES, themeById, groupLibrary, appendToPlaylists, moveTrack, subtitleVTT, VIDEO_EXT, emptyState, loadState, mergeScan, orderedQueue, nextIndex, clock, escapeHTML, validateBackup };
})();
