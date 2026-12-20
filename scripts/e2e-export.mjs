// End-to-end export check: real ffmpeg, generated fixtures, pixel and audio assertions on the output.
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, readFileSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';

const require = createRequire(import.meta.url);
const { runExport } = require('../dist-electron/electron/exporter.js');
const { importMedia, sampleFrames } = require('../dist-electron/electron/media.js');
const { MEDIA_CLIP_DEFAULTS, normalizeProject, transformAt } = require('../dist-electron/shared/project.js');
const { AUTO_LIMIT, autoLight, detailPlan, FILTERS, gblurKernel, glowBright, gradePixel, HALATION_TINT, starBright, isLutNeutral, isNeutral, pickColor, vignettePixel } = require('../dist-electron/shared/color.js');
/** A grade that moves the first four controls, so the lut3d path is checked end to end. */
const GRADE = pickColor({ brightness: 0.15, contrast: -0.1, saturation: -0.2, temperature: 0.3 });
/** The Photos-style light and color controls added later, all moved at once. */
export const LIGHT = pickColor({ exposure: 0.3, brilliance: 0.4, highlights: -0.5, shadows: 0.4, blackPoint: 0.3, vibrance: 0.5, tint: -0.4 });
/** A strong dark vignette with a tight radius, so both the center and the corners are clearly checked. */
export const VIGNETTE = pickColor({ vignette: 0.8, vignetteRadius: -0.3 });
/** Filter index of a FILTERS name (0 = none). */
export const filterIndex = (name) => FILTERS.findIndex((f) => f.name === name) + 1;
const FILTERED = pickColor({ filter: filterIndex('dramaticWarm'), filterAmount: 0.7, exposure: 0.2, saturation: 0.3 });

/** Gray levels of the steps fixture, above and below y = 960. */
export const STEP = [60, 190];

/** Stripes of the swatch fixture, top to bottom, 480px each. */
export const SWATCHES = [[70, 160, 60], [70, 50, 200], [220, 150, 110], [128, 128, 128]];

const root = resolve(import.meta.dirname, '..');

export function freshDir(name) {
  const dir = join(root, '.e2e', name);
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(join(dir, 'cache'), { recursive: true });
  return dir;
}

function ff(args) {
  execFileSync('ffmpeg', ['-y', '-v', 'error', ...args], { stdio: ['ignore', 'ignore', 'inherit'] });
}

export function makeFixtures(target) {
  const f = (n) => join(target, n);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=4', '-f', 'lavfi', '-i', 'sine=f=440:d=4',
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-shortest', f('land.mp4')]);
  ff(['-f', 'lavfi', '-i', 'testsrc2=s=1920x1080:r=30:d=3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f('flat.mp4')]);
  ff(['-display_rotation:v:0', '90', '-i', f('flat.mp4'), '-c', 'copy', f('rot.mp4')]);
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=800x800', '-frames:v', '1', f('pic.png')]);
  ff(['-f', 'lavfi', '-i', 'sine=f=880:d=3', '-c:a', 'aac', f('tone.m4a')]);
  ff(['-f', 'lavfi', '-i', 'color=c=0xFF00FF:s=401x121', '-frames:v', '1', f('txt.png')]);
  const hex = (c) => `0x${c.map((v) => v.toString(16).padStart(2, '0')).join('')}`;
  ff([...SWATCHES.flatMap((c) => ['-f', 'lavfi', '-i', `color=c=${hex(c)}:s=1080x480`]),
    '-filter_complex', '[0:v][1:v][2:v][3:v]vstack=inputs=4', '-frames:v', '1', f('swatch.png')]);
  ff(['-f', 'lavfi', '-i', 'color=c=red:s=320x568:r=30:d=2', '-f', 'lavfi', '-i', 'color=c=blue:s=320x568:r=30:d=2',
    '-filter_complex', '[0:v][1:v]concat=n=2:v=1:a=0', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f('split.mp4')]);
  // Motion graphic: see-through VP9 webm with an opaque green square in the middle.
  ff(['-f', 'lavfi', '-i', 'color=c=black@0.0:s=1080x1920:r=30:d=2,format=rgba', '-f', 'lavfi', '-i', 'color=c=0x00FF00:s=400x400:r=30:d=2,format=rgba',
    '-filter_complex', '[0][1]overlay=340:760:format=auto,format=yuva420p', '-c:v', 'libvpx-vp9', '-pix_fmt', 'yuva420p',
    '-auto-alt-ref', '0', '-b:v', '1M', f('motion.webm')]);
  // Detail fixtures: a gray step at y = 960 for sharpness and definition, and colored noise for noise reduction.
  ff(['-f', 'lavfi', '-i', `color=c=0x${STEP[0].toString(16).repeat(3)}:s=1080x960`, '-f', 'lavfi', '-i', `color=c=0x${STEP[1].toString(16).repeat(3)}:s=1080x960`,
    '-filter_complex', '[0:v][1:v]vstack=inputs=2', '-frames:v', '1', f('steps.png')]);
  ff(['-f', 'lavfi', '-i', 'color=c=0x808080:s=1080x1920,format=yuv444p,noise=alls=60:allf=u', '-frames:v', '1', f('noise.png')]);
  // A green box sliding right over red, for subject masks: it covers the frame center around t = 1 only.
  ff(['-filter_complex', "color=c=red:s=540x960:d=2:r=30[bg];color=c=0x00C000:s=200x200:d=2:r=30[b];[bg][b]overlay=x='40+t*130':y=380",
    '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-t', '2', f('box.mp4')]);
  return f;
}

export function samplePixel(file, t, x, y, size = 8) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', `crop=${size}:${size}:${x}:${y},scale=1:1:flags=area`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return [buf[0], buf[1], buf[2]];
}

function volumeOf(file, from, to) {
  const res = spawnSync('ffmpeg', ['-hide_banner', '-ss', String(from), '-to', String(to), '-i', file,
    '-af', 'volumedetect', '-vn', '-f', 'null', '-'], { encoding: 'utf8' });
  const m = /max_volume: (-?[\d.]+|-inf) dB/.exec(res.stderr);
  if (!m) throw new Error(`no max_volume in: ${res.stderr}`);
  return m[1] === '-inf' ? -Infinity : Number(m[1]);
}

/**
 * Three cuts of split.mp4 (red 0-2s, blue 2-4s) with 1s dissolves into the second and third.
 * x: red 0-1.5. y: source 2.1-3.6 at 1.5-3.0, so its dissolve reads 1.6-2.1 from before its in point (red until 2.0).
 * z: source 0-1.5 at 3.0-4.5; y has no source after 4.0 and z none before 0, so those halves hold a frame.
 */
export function dissolveProject(base, split) {
  const T = { scale: 1, x: 0, y: 0 };
  const M = MEDIA_CLIP_DEFAULTS;
  return {
    ...base,
    assets: [...base.assets, split],
    markers: [],
    tracks: [
      { id: 't-1', kind: 'text', muted: false, hidden: false, clips: [] },
      { id: 'v-main', kind: 'video', muted: false, hidden: false, clips: [
        { ...M, id: 'dx', assetId: split.id, start: 0, in: 0, out: 1.5, transform: T },
        { ...M, id: 'dy', assetId: split.id, start: 1.5, in: 2.1, out: 3.6, transform: T, dissolve: 1 },
        { ...M, id: 'dz', assetId: split.id, start: 3, in: 0, out: 1.5, transform: T, dissolve: 1 },
      ] },
      { id: 'a-1', kind: 'audio', muted: false, hidden: false, clips: [] },
    ],
  };
}

/** Expected center color at t for dissolveProject: [red weight, blue weight]. */
export const DISSOLVE_SAMPLES = [
  [0.5, 1, 0],
  [1.25, 1, 0],
  [1.5, 0.5, 0.5],
  [1.75, 0.25, 0.75],
  [2.25, 0, 1],
  [3.0, 0.5, 0.5],
  [3.75, 1, 0],
];

async function checkDissolve(f, base, dir) {
  const split = await importMedia(f('split.mp4'), join(dir, 'cache'));
  const out = join(dir, 'dissolve.mp4');
  const result = await runExport(dissolveProject(base, split), 1920, out, [], () => {}).done;
  check('dissolve export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  const dur = Number(JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', out],
    { encoding: 'utf8' })).format.duration);
  check('dissolves keep the timeline length (4.5s)', Math.abs(dur - 4.5) < 0.1, String(dur));
  const red = samplePixel(out, 0.5, 536, 956);
  const blue = samplePixel(out, 2.25, 536, 956);
  for (const [t, wr, wb] of DISSOLVE_SAMPLES) {
    const got = samplePixel(out, t, 536, 956);
    const want = red.map((r, i) => Math.round(r * wr + blue[i] * wb));
    const off = Math.max(...got.map((v, i) => Math.abs(v - want[i])));
    check(`dissolve at ${t}s is ${Math.round(wb * 100)}% blue`, off <= 15, `got ${got} want ${want}`);
  }
}

/**
 * Back-to-back cuts on frame times that 4-decimal rounding pushes past their frame (41/30 -> 1.3667) or truncation
 * pulls a frame early (74/30), a 24fps source, and a 0.9x clip that runs to its source's end: no output frame may
 * fall between two clips.
 */
async function checkCutFrames(f, base, dir) {
  ff(['-f', 'lavfi', '-i', 'color=c=green:s=320x568:r=24:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', f('g24.mp4')]);
  const split = await importMedia(f('split.mp4'), join(dir, 'cache'));
  const g24 = await importMedia(f('g24.mp4'), join(dir, 'cache'));
  const T = { scale: 1, x: 0, y: 0 };
  const M = MEDIA_CLIP_DEFAULTS;
  const a = 41 / 30;
  const b = 74 / 30;
  const c = b + g24.duration;
  const project = {
    ...base,
    assets: [...base.assets, split, g24],
    markers: [],
    tracks: [
      { id: 't-1', kind: 'text', muted: false, hidden: false, clips: [] },
      { id: 'v-main', kind: 'video', muted: false, hidden: false, clips: [
        { ...M, id: 'ka', assetId: split.id, start: 0, in: 0, out: a, transform: T },
        { ...M, id: 'kb', assetId: split.id, start: a, in: a, out: b, transform: T },
        { ...M, id: 'kc', assetId: g24.id, start: b, in: 0, out: g24.duration, transform: T },
        { ...M, id: 'kd', assetId: split.id, start: c, in: 3, out: split.duration, speed: 0.9, transform: T },
      ] },
      { id: 'a-1', kind: 'audio', muted: false, hidden: false, clips: [] },
    ],
  };
  const out = join(dir, 'cuts.mp4');
  const result = await runExport(project, 1920, out, [], () => {}).done;
  check('cut frames export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  const res = spawnSync('ffmpeg', ['-hide_banner', '-i', out, '-vf', 'blackdetect=d=0:pix_th=0.06', '-an', '-f', 'null', '-'],
    { encoding: 'utf8' });
  const blacks = res.stderr.match(/black_start:[\d.]+/g) ?? [];
  check('no black frame between back-to-back cuts', blacks.length === 0, blacks.join(' '));
}

const STYLE = { font: 'black', size: 68, color: '#FFFFFF', strokeColor: '#13293D', strokeWidth: 5, background: null,
  align: 'center', highlight: '', highlightColor: '#FFD166', highlightDigits: false };

function textClip(id, start, anim) {
  return { id, start, in: 0, out: 1.5, text: id, preset: 'sub', style: STYLE, x: 0.5, y: 0.5, anim };
}

/** The ffmpeg side of text: pop (scale + pad per frame), fade (alpha), rise (overlay y), hidden tracks. */
async function checkTextLayers(f, base, dir) {
  const png = readFileSync(f('txt.png')).toString('base64');
  const layer = (clipId, y) => ({ clipId, pngBase64: png, x: 340, y, w: 401, h: 121, variants: [], intro: null });
  const project = {
    ...base,
    tracks: [
      { id: 't-hidden', kind: 'text', muted: false, hidden: true, clips: [{ ...textClip('th', 0, 'none'), out: 7 }] },
      { id: 't-1', kind: 'text', muted: false, hidden: false, clips: [
        textClip('tp', 0.5, 'pop'), textClip('tf', 2.5, 'fade'), textClip('tr', 4.5, 'rise'),
      ] },
      ...base.tracks,
    ],
  };
  const out = join(dir, 'text.mp4');
  const result = await runExport(project, 1920, out, [layer('tp', 300), layer('tf', 700), layer('tr', 1100)], () => {}).done;
  check('text export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  const magenta = (p) => p[0] > 200 && p[1] < 70 && p[2] > 200;
  const probe = (name, t, x, y, want) => {
    const p = samplePixel(out, t, x, y);
    check(name, magenta(p) === want, p.join(','));
  };
  probe('pop: center visible while settling', 0.72, 536, 356, true);
  probe('pop: corner empty while scaled down', 0.54, 342, 302, false);
  probe('pop: corner filled once settled', 1.5, 342, 302, true);
  probe('pop: gone after clip end', 2.2, 536, 356, false);
  probe('fade: faint at start', 2.54, 536, 756, false);
  probe('fade: opaque mid clip', 3.3, 536, 756, true);
  probe('rise: top edge empty while below target', 4.54, 536, 1102, false);
  probe('rise: top edge filled once settled', 5.5, 536, 1102, true);
  probe('hidden text track not rendered', 1.0, 536, 1000, false);
}

/** Speed (setpts + atempo), clip volume and fades. refDb is the same tone at volume 1. */
async function checkSpeedAndAudio(f, base, assets, dir, refDb) {
  const split = await importMedia(f('split.mp4'), join(dir, 'cache'));
  const T = { scale: 1, x: 0, y: 0 };
  const M = MEDIA_CLIP_DEFAULTS;
  const project = {
    ...base,
    assets: [...base.assets, split],
    tracks: [
      { id: 'v-main', kind: 'video', muted: false, hidden: false, clips: [
        { ...M, id: 's1', assetId: split.id, start: 0, in: 0, out: 4, transform: T, speed: 2 },
        { ...M, id: 's2', assetId: assets.pic.id, start: 2, in: 0, out: 2, transform: T },
      ] },
      { id: 'a-1', kind: 'audio', muted: false, hidden: false, clips: [
        { ...M, id: 's3', assetId: assets.tone.id, start: 0, in: 0, out: 2, transform: T, speed: 0.5, volume: 0.5, fadeIn: 1, fadeOut: 1 },
      ] },
    ],
  };
  const out = join(dir, 'speed.mp4');
  const result = await runExport(project, 1920, out, [], () => {}).done;
  check('speed export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  const dur = Number(JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format', out],
    { encoding: 'utf8' })).format.duration);
  check('2x video and 0.5x audio give 4s', Math.abs(dur - 4) < 0.1, String(dur));
  const red = samplePixel(out, 0.5, 536, 956);
  const blue = samplePixel(out, 1.5, 536, 956);
  check('2x: source red half at 0.5s', red[0] > 180 && red[2] < 70, red.join(','));
  check('2x: source blue half already at 1.5s', blue[2] > 180 && blue[0] < 70, blue.join(','));
  const steady = volumeOf(out, 1.2, 2.8);
  check('0.5x audio still playing at 3.2s', volumeOf(out, 3.2, 3.4) > -40, `${volumeOf(out, 3.2, 3.4)} dB`);
  check('volume 50% is about -6 dB', Math.abs(steady - (refDb - 6.02)) < 1.5, `${steady} vs ref ${refDb}`);
  check('fade in starts quiet', volumeOf(out, 0, 0.1) < steady - 12, `${volumeOf(out, 0, 0.1)} dB`);
  check('fade out ends quiet', volumeOf(out, 3.9, 4.0) < steady - 12, `${volumeOf(out, 3.9, 4.0)} dB`);
}

/** Color correction through ffmpeg lut3d matches the shared pixel function. */
async function checkColor(base, swatch, dir) {
  const T = { scale: 1, x: 0, y: 0 };
  const clip = { id: 'g1', assetId: swatch.id, start: 0, in: 0, out: 1, transform: T, ...MEDIA_CLIP_DEFAULTS };
  const project = {
    ...base,
    tracks: [{ id: 'v-main', kind: 'video', muted: false, hidden: false, clips: [
      { ...clip, color: GRADE },
      { ...clip, id: 'g2', start: 1, color: pickColor({ saturation: -1 }) },
      { ...clip, id: 'g3', start: 2, color: LIGHT },
      { ...clip, id: 'g4', start: 3, color: FILTERED },
    ] }],
  };
  const out = join(dir, 'color.mp4');
  const result = await runExport(project, 1920, out, [], () => {}).done;
  check('color export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  SWATCHES.forEach((src, i) => {
    const want = gradePixel(src.map((v) => v / 255), GRADE).map((v) => Math.round(v * 255));
    const got = samplePixel(out, 0.5, 536, i * 480 + 236);
    const off = Math.max(...got.map((v, k) => Math.abs(v - want[k])));
    check(`grade on ${src.join(',')}`, off <= 6, `got ${got.join(',')} want ${want.join(',')}`);
  });
  const gray = samplePixel(out, 1.5, 536, 480 + 236);
  check('saturation -100% gives gray', Math.max(...gray) - Math.min(...gray) <= 4, gray.join(','));
  SWATCHES.forEach((src, i) => {
    const want = gradePixel(src.map((v) => v / 255), LIGHT).map((v) => Math.round(v * 255));
    const got = samplePixel(out, 2.5, 536, i * 480 + 236);
    const off = Math.max(...got.map((v, k) => Math.abs(v - want[k])));
    check(`light controls on ${src.join(',')}`, off <= 6, `got ${got.join(',')} want ${want.join(',')}`);
  });
  // The first four controls keep their original formula, so older projects look the same.
  const legacy = ([r, g, b], c) => {
    r *= 1 + 0.1 * c.temperature;
    b *= 1 - 0.1 * c.temperature;
    const l = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const k = 1 + c.saturation;
    const tone = (x) => Math.pow(Math.min(1, Math.max(0, 0.5 + (Math.min(1, Math.max(0, x)) - 0.5) * (1 + c.contrast))), Math.pow(2, -c.brightness));
    return [l + (r - l) * k, l + (g - l) * k, l + (b - l) * k].map(tone);
  };
  const drift = Math.max(...SWATCHES.flatMap((src) => {
    const a = gradePixel(src.map((v) => v / 255), GRADE);
    const b = legacy(src.map((v) => v / 255), GRADE);
    return a.map((v, k) => Math.abs(v - b[k]));
  }));
  check('the first four controls are unchanged by the new ones', drift < 1e-12, String(drift));
  const light = (key, value, src) => gradePixel(src, pickColor({ [key]: value }));
  const mid = [0.5, 0.5, 0.5];
  check('exposure + brightens, - darkens', light('exposure', 0.5, mid)[0] > 0.6 && light('exposure', -0.5, mid)[0] < 0.4);
  check('highlights - pulls bright tones down, leaves dark ones', light('highlights', -1, [0.9, 0.9, 0.9])[0] < 0.85 && Math.abs(light('highlights', -1, [0.1, 0.1, 0.1])[0] - 0.1) < 0.005);
  check('shadows + lifts dark tones, leaves bright ones', light('shadows', 1, [0.1, 0.1, 0.1])[0] > 0.2 && Math.abs(light('shadows', 1, [0.95, 0.95, 0.95])[0] - 0.95) < 0.005);
  check('black point + takes near-black to black', light('blackPoint', 1, [0.1, 0.1, 0.1])[0] === 0);
  const muted = [0.5, 0.45, 0.4];
  const vivid = [0.9, 0.2, 0.1];
  const spread = (c) => Math.max(...c) - Math.min(...c);
  const gain = (src) => spread(light('vibrance', 1, src)) / spread(src);
  check('vibrance boosts muted colors more than vivid ones', gain(muted) > gain(vivid) + 0.3, `${gain(muted)} vs ${gain(vivid)}`);
  check('tint + is magenta (less green)', light('tint', 1, mid)[1] < 0.5 && light('tint', 1, mid)[0] === 0.5);
  SWATCHES.forEach((src, i) => {
    const want = gradePixel(src.map((v) => v / 255), FILTERED).map((v) => Math.round(v * 255));
    const got = samplePixel(out, 3.5, 536, i * 480 + 236);
    const off = Math.max(...got.map((v, k) => Math.abs(v - want[k])));
    check(`filter on ${src.join(',')}`, off <= 6, `got ${got.join(',')} want ${want.join(',')}`);
  });
  checkFilters();
}

/** What each filter does to a few colors, and how the filter fields sit with the sliders. */
function checkFilters() {
  check('nine filters', FILTERS.length === 9, FILTERS.map((f) => f.name).join());
  const look = (name, src, amount = 1, extra = {}) => gradePixel(src, pickColor({ ...extra, filter: filterIndex(name), filterAmount: amount }));
  const spread = (c) => Math.max(...c) - Math.min(...c);
  const sky = [0.35, 0.55, 0.8];
  const skin = [0.8, 0.6, 0.5];
  check('no filter or 0% strength leaves the LUT neutral',
    isLutNeutral(pickColor({ filter: 0, filterAmount: 1 })) && isLutNeutral(pickColor({ filter: 3, filterAmount: 0 })) && !isLutNeutral(pickColor({ filter: 3, filterAmount: 0.1 })));
  for (const name of ['mono', 'silvertone', 'noir']) {
    check(`${name} is gray`, [sky, skin].every((src) => spread(look(name, src)) < 1e-9), look(name, sky).join(','));
  }
  check('vivid is more colorful than the picture', spread(look('vivid', sky)) > spread(sky) * 1.2, String(spread(look('vivid', sky))));
  check('dramatic is less colorful and more contrasty',
    spread(look('dramatic', sky)) < spread(sky) && look('dramatic', [0.2, 0.2, 0.2])[0] < 0.17 && look('dramatic', [0.8, 0.8, 0.8])[0] > 0.8);
  const warmth = (c) => c[0] - c[2];
  for (const kind of ['vivid', 'dramatic']) {
    const base = warmth(look(kind, [0.5, 0.5, 0.5]));
    check(`${kind} warm is warmer, cool is cooler`,
      warmth(look(`${kind}Warm`, [0.5, 0.5, 0.5])) > base + 0.05 && warmth(look(`${kind}Cool`, [0.5, 0.5, 0.5])) < base - 0.05);
  }
  check('noir is darker in the shadows than mono', look('noir', [0.25, 0.25, 0.25])[0] < look('mono', [0.25, 0.25, 0.25])[0] - 0.05);
  check('silvertone lifts black', look('silvertone', [0, 0, 0])[0] > 0.04);
  const none = gradePixel(skin, pickColor({}));
  const half = look('noir', skin, 0.5);
  const full = look('noir', skin);
  check('strength mixes the filter in', half.every((v, k) => Math.abs(v - (none[k] + full[k]) / 2) < 1e-9), half.join(','));
  check('sliders still work under a filter', look('noir', skin, 1, { exposure: 0.5 })[0] > full[0] + 0.05);
  let threw = '';
  try {
    gradePixel(skin, pickColor({ filter: 42, filterAmount: 1 }));
  } catch (err) {
    threw = err.message;
  }
  check('an unknown filter is an error', threw.includes('unknown filter 42'), threw);
}

/** Vignettes through the mask blend: dark and light, after a LUT, fitted to a crop, and on a keyframed clip. */
async function checkVignette(base, swatch, dir) {
  const T = { scale: 1, x: 0, y: 0 };
  const clip = { ...MEDIA_CLIP_DEFAULTS, id: 'n1', assetId: swatch.id, start: 0, in: 0, out: 1, transform: T };
  const still = [{ t: 0, scale: 1, x: 0, y: 0, ease: 'linear' }, { t: 1, scale: 1, x: 0, y: 0, ease: 'linear' }];
  const cases = [
    { t: 0.5, color: VIGNETTE, crop: { l: 0, t: 0, r: 0, b: 0 } },
    { t: 1.5, color: pickColor({ ...LIGHT, vignette: -0.7, vignetteRadius: -0.4, vignetteSoftness: 0.5 }), crop: { l: 0, t: 0, r: 0, b: 0 } },
    { t: 2.5, color: pickColor({ vignette: 1, vignetteRadius: -1 }), crop: { l: 0.2, t: 0.1, r: 0, b: 0.3 } },
    { t: 3.5, color: pickColor({ vignette: 0.9, vignetteSoftness: -0.5 }), crop: { l: 0.25, t: 0, r: 0, b: 0 }, keys: still },
  ];
  const project = {
    ...base,
    tracks: [{ id: 'v-main', kind: 'video', muted: false, hidden: false, clips: cases.map((c, i) =>
      ({ ...clip, id: `n${i}`, start: i, color: c.color, crop: c.crop, ...(c.keys ? { keys: c.keys } : {}) })) }],
  };
  const out = join(dir, 'vignette.mp4');
  const result = await runExport(project, 1920, out, [], () => {}).done;
  check('vignette export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  for (const [i, c] of cases.entries()) {
    const box = { x: c.crop.l * 1080, y: c.crop.t * 1920, w: (1 - c.crop.l - c.crop.r) * 1080, h: (1 - c.crop.t - c.crop.b) * 1920 };
    const pts = [[box.x + box.w / 2 - 4, 700], [box.x + 12, box.y + 12], [box.x + box.w - 20, box.y + box.h - 20], [box.x + 40, 1180],
      [box.x + box.w / 2 - 4, 1180]];
    for (const [x, y] of pts.map(([x, y]) => [Math.round(x), Math.round(y)])) {
      const want = vignetteWant(c.color, x + 4, y + 4, box);
      const got = samplePixel(out, c.t, x, y);
      const off = Math.max(...got.map((v, k) => Math.abs(v - want[k])));
      check(`vignette case ${i} at ${x},${y}`, off <= 6, `got ${got.join(',')} want ${want.join(',')}`);
    }
  }
  const corner = vignettePixel([0.5, 0.5, 0.5], VIGNETTE, 0, 0)[0];
  const center = vignettePixel([0.5, 0.5, 0.5], VIGNETTE, 0.5, 0.5)[0];
  const lit = vignettePixel([0.5, 0.5, 0.5], pickColor({ vignette: -1 }), 0, 0)[0];
  check('vignette + darkens corners, leaves the center, - lightens', corner < 0.3 && center === 0.5 && lit > 0.8, `${corner} ${center} ${lit}`);
  check('radius and softness alone change nothing', isNeutral(pickColor({ vignetteRadius: 0.5, vignetteSoftness: -0.3 })));
}

/** What the shared functions give for the swatch pixel at x, y of the output, inside a picture at box. */
export function vignetteWant(color, x, y, box) {
  const src = SWATCHES[Math.min(3, Math.floor(y / 480))].map((v) => v / 255);
  return vignettePixel(gradePixel(src, color), color, (x - box.x) / box.w, (y - box.y) / box.h).map((v) => Math.round(v * 255));
}

/** Values of channel ch (green by default) down column x of the frame at t, the whole height. */
export function column(file, t, x, ch = 1) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', `crop=2:ih:${x}:0`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  return Array.from({ length: buf.length / 6 }, (_, i) => buf[i * 6 + ch]);
}

/** Standard deviation of a block's green values, a noise measure. */
export function blockSpread(file, t, x, y, size = 64) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', `crop=${size}:${size}:${x}:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  const g = Array.from({ length: buf.length / 3 }, (_, i) => buf[i * 3 + 1]);
  const mean = g.reduce((a, b) => a + b, 0) / g.length;
  return Math.sqrt(g.reduce((a, b) => a + (b - mean) ** 2, 0) / g.length);
}

/**
 * The steps fixture's column after the detail passes, from the shared plan: the picture is uniform across, so the
 * separable kernels reduce to one dimension (edges clamped, as in ffmpeg unsharp), and the star's rays across leave
 * the bright pass as it is. Channel ch, green by default; the cases keep the picture gray, so the luma is the value.
 */
export function detailColumn(color, h, ch = 1) {
  const plan = detailPlan(color, 1080, h);
  let col = Array.from({ length: h }, (_, y) => STEP[y < h / 2 ? 0 : 1] / 255);
  const convolve = (src, kernel) => {
    const r = (kernel.length - 1) / 2;
    return src.map((_, y) => kernel.reduce((sum, w, j) => sum + w * src[Math.min(h - 1, Math.max(0, y + j - r))], 0));
  };
  const gauss = (sigma) => {
    const r = Math.ceil(3 * sigma);
    const g = Array.from({ length: 2 * r + 1 }, (_, j) => Math.exp(-((j - r) ** 2) / (2 * sigma ** 2)));
    const total = g.reduce((a, b) => a + b, 0);
    return g.map((v) => v / total);
  };
  const against = (kernel, k) => {
    const blur = convolve(col, kernel);
    col = col.map((a, y) => Math.min(1, Math.max(0, a + k * (a - blur[y]))));
  };
  col = col.map((v) => gradePixel([v, v, v], color)[ch]);
  if (plan.definition) against(gauss(plan.definition.sigma), plan.definition.k);
  if (plan.sharpness) {
    let row = [1];
    for (let i = 0; i < 2 * plan.sharpness.steps; i++) row = [...row, 0].map((v, j) => v + (j > 0 ? row[j - 1] : 0));
    against(row.map((v) => v / 4 ** plan.sharpness.steps), plan.sharpness.k);
  }
  if (plan.blur) col = convolve(col, gauss(plan.blur.sigma));
  if (plan.glow) {
    const { sigma, threshold, amount } = plan.glow;
    const b = convolve(col.map((v) => glowBright(v, threshold)), gauss(sigma));
    col = col.map((a, y) => Math.min(1, a + amount * b[y] * (1 - a)));
  }
  const screen = (b, amount, gain = 1) => {
    col = col.map((a, y) => Math.min(1, a + amount * Math.min(1, gain * b[y]) * (1 - a)));
  };
  if (plan.halation) {
    const { sigma, threshold, gain, amount } = plan.halation;
    screen(convolve(col.map((v) => HALATION_TINT[ch] * glowBright(v, threshold)), gblurKernel(sigma, Math.ceil(6 * sigma))), amount, gain);
  }
  if (plan.star) {
    const { sigma, threshold, gain, amount } = plan.star;
    const lit = col.map((v) => starBright([v, v, v], threshold)[0]);
    screen(lit, amount, gain);
    screen(convolve(lit, gblurKernel(sigma, Math.ceil(6 * sigma))), amount, gain);
  }
  return col.map((v) => Math.round(v * 255));
}

/** Sharpness, definition and noise reduction through unsharp, gblur + mix and median + mix. */
async function checkDetail(base, dir, f) {
  const cache = join(dir, 'cache');
  const steps = await importMedia(f('steps.png'), cache);
  const noise = await importMedia(f('noise.png'), cache);
  const T = { scale: 1, x: 0, y: 0 };
  const cases = [
    { asset: steps, color: pickColor({ sharpness: 1 }) },
    { asset: steps, color: pickColor({ sharpness: -1 }) },
    { asset: steps, color: pickColor({ definition: 1 }) },
    { asset: steps, color: pickColor({ definition: -1, sharpness: 0.5 }) },
    { asset: noise, color: pickColor({}) },
    { asset: noise, color: pickColor({ noiseReduction: 1 }) },
    { asset: noise, color: pickColor({ noiseReduction: 0.5, sharpness: 0.3, vignette: 0.5 }) },
    { asset: steps, color: pickColor({ blur: 0.5 }) },
    { asset: steps, color: pickColor({ glow: 1, glowSize: 0.3 }) },
    { asset: steps, color: pickColor({ glow: 0.6, glowThreshold: -0.6, glowSize: -0.5, exposure: 0.2 }) },
    { asset: steps, color: pickColor({ halation: 1 }) },
    { asset: steps, color: pickColor({ star: 1, exposure: 0.6 }) },
    { asset: steps, color: pickColor({ halation: 0.6, star: 0.7, starLength: 0.6, exposure: 0.6 }) },
  ];
  const project = {
    ...base,
    assets: [...base.assets, steps, noise],
    tracks: [{ id: 'v-main', kind: 'video', muted: false, hidden: false, clips: cases.map((c, i) =>
      ({ ...MEDIA_CLIP_DEFAULTS, id: `d${i}`, assetId: c.asset.id, start: i, in: 0, out: 1, transform: T, color: c.color })) }],
  };
  const out = join(dir, 'detail.mp4');
  const result = await runExport(project, 1920, out, [], () => {}).done;
  check('detail export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  const names = ['sharpness +', 'sharpness -', 'definition +', 'definition - with sharpness', null, null, null, 'blur', 'glow', 'glow from midtones',
    'halation', 'star', 'halation and longer star'];
  const compared = [...names.map((name, i) => [i, name, 1]), [10, 'halation in red', 0], [12, 'halation and longer star in red', 0]];
  for (const [i, name, ch] of compared) {
    if (!name) continue;
    const want = detailColumn(cases[i].color, 1920, ch);
    const got = column(out, i + 0.5, 540, ch);
    const rows = Array.from({ length: 141 }, (_, k) => 890 + k);
    // The halation's and the star's gains steepen the edge, where h264 moves values by a row (red more, its chroma
    // is subsampled), so those are matched against the reference a row either way.
    const shift = i >= 10 ? 1 : 0;
    const diff = (y) => Math.min(...Array.from({ length: 2 * shift + 1 }, (_, j) => Math.abs(got[y] - want[y + j - shift])));
    const off = Math.max(...rows.map(diff));
    const worst = rows.reduce((a, y) => (diff(y) > diff(a) ? y : a), rows[0]);
    check(`${name} matches the reference across the edge`, off <= 6, `max off ${off} at y ${worst}: got ${got[worst]} want ${want[worst]}`);
  }
  const edge = (c) => detailColumn(pickColor(c), 1920);
  check('sharpness + overshoots the edge, - softens it', edge({ sharpness: 1 })[958] < STEP[0] && edge({ sharpness: -1 })[959] > STEP[0] + 20,
    `${edge({ sharpness: 1 })[958]} ${edge({ sharpness: -1 })[959]}`);
  check('definition + reaches farther than sharpness', edge({ definition: 1 })[935] < STEP[0] - 3 && edge({ sharpness: 1 })[935] === STEP[0]);
  const plain = blockSpread(out, 4.5, 500, 900);
  const reduced = blockSpread(out, 5.5, 500, 900);
  check('noise reduction lowers the noise', reduced < plain * 0.75, `${reduced.toFixed(1)} vs ${plain.toFixed(1)}`);
  check('noise reduction with sharpness and vignette exports', blockSpread(out, 6.5, 500, 900) < plain);
  check('blur softens the edge both ways', edge({ blur: 0.5 })[950] > STEP[0] + 10 && edge({ blur: 0.5 })[970] < STEP[1] - 10);
  const glow = edge({ glow: 1 });
  check('glow lights the dark side of the edge and the bright side', glow[945] > STEP[0] + 10 && glow[1100] > STEP[1] + 10, `${glow[945]} ${glow[1100]}`);
  check('glow leaves tones under the threshold alone far from light', edge({ glow: 1, glowThreshold: 0.8 })[100] === STEP[0]);
  const warm = [0, 1].map((ch) => detailColumn(pickColor({ halation: 1 }), 1920, ch)[945] - STEP[0]);
  check('halation fringes the dark side in warm red', warm[1] > 0 && warm[0] > 2 * warm[1], `red +${warm[0]} green +${warm[1]}`);
  const star = (c) => edge({ star: 1, exposure: 0.6, ...c });
  check('star rays light the dark side and stop short of the far end', star({})[930] > star({})[100] + 10 && star({})[100] === edge({ exposure: 0.6 })[100],
    `${star({})[930]} ${star({})[100]}`);
  check('longer star rays reach farther', star({ starLength: 1 })[880] > star({ starLength: -1 })[880] + 10, `${star({ starLength: 1 })[880]} ${star({ starLength: -1 })[880]}`);
  check('star leaves a picture without bright points alone', edge({ star: 1 }).every((v, y) => v === STEP[y < 960 ? 0 : 1]));
}

/** Leftmost and rightmost red pixel on row y at t, or null when the row has no red. */
function redSpan(file, t, y) {
  const buf = execFileSync('ffmpeg', ['-v', 'error', '-ss', String(t), '-i', file, '-frames:v', '1',
    '-vf', `crop=1080:2:0:${y}`, '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1']);
  let lo = -1;
  let hi = -1;
  for (let x = 0; x < 1080; x++) {
    const [r, g, b] = [buf[x * 3], buf[x * 3 + 1], buf[x * 3 + 2]];
    if (r > 150 && g < 90 && b < 90) {
      if (lo === -1) lo = x;
      hi = x;
    }
  }
  return lo === -1 ? null : [lo, hi + 1];
}

/** Position and size keyframes: a cropped red square slides right and grows, eased, then holds. */
/** Auto color on made-up pixels (ramps of gray), and the frames it reads from real files. */
async function checkAuto(f, assets) {
  const ramp = (lo, hi, n = 1000) => new Uint8Array(Array.from({ length: n }, (_, i) => Math.round(lo + ((hi - lo) * i) / (n - 1))).flatMap((v) => [v, v, v]));
  const median = (rgb, c) => {
    const l = [];
    for (let i = 0; i < rgb.length; i += 3) l.push(gradePixel([rgb[i] / 255, rgb[i + 1] / 255, rgb[i + 2] / 255], c)[1]);
    return l.sort((a, b) => a - b)[l.length >> 1];
  };
  const none = pickColor({});
  const dark = autoLight(ramp(0, 100), none);
  const bright = autoLight(ramp(150, 255), none);
  const hazy = autoLight(ramp(80, 170), none);
  const full = autoLight(ramp(0, 255), none);
  check('auto brightens a dark picture toward the middle', dark.exposure > 0.2 && median(ramp(0, 100), pickColor(dark)) > median(ramp(0, 100), none) + 0.05,
    JSON.stringify(dark));
  check('auto darkens a bright picture', bright.exposure < -0.1, JSON.stringify(bright));
  check('auto deepens the blacks of a hazy picture and leaves its exposure', hazy.blackPoint > 0.2 && hazy.exposure === 0, JSON.stringify(hazy));
  check('auto barely moves a full-range picture', full.exposure === 0 && full.blackPoint === 0 && full.shadows === 0 && Math.abs(full.highlights) <= 0.15,
    JSON.stringify(full));
  const all = [dark, bright, hazy, full];
  check('auto stays within its limits and sets only its five fields',
    all.every((a) => Object.keys(a).sort().join() === 'blackPoint,exposure,highlights,shadows,vibrance' &&
      Object.values(a).every((v) => Math.abs(v) <= AUTO_LIMIT) && a.highlights >= -0.3 && a.exposure >= -0.3));
  check('auto leaves a bright picture of white bright', autoLight(ramp(200, 250), none).exposure >= -0.3);
  const vivid = new Uint8Array(Array.from({ length: 1000 }, (_, i) => [[220, 40, 40], [40, 200, 60], [50, 60, 220]][i % 3]).flat());
  check('auto adds more vibrance to a muted picture', autoLight(ramp(40, 220), none).vibrance > autoLight(vivid, none).vibrance + 0.2,
    `${autoLight(ramp(40, 220), none).vibrance} vs ${autoLight(vivid, none).vibrance}`);
  const dim = autoLight(ramp(20, 140), none);
  const withContrast = autoLight(ramp(20, 140), pickColor({ contrast: 0.5 }));
  check('auto works through the other settings of the clip', withContrast.exposure !== dim.exposure,
    `${withContrast.exposure} vs ${dim.exposure}`);
  const video = await sampleFrames(assets.land.path, [0.4, 1.2, 2, 2.8, 3.6]);
  check('frame samples: five small frames of a video', video.length === 5 * 64 * 64 * 3, String(video.length));
  const pic = await sampleFrames(f('pic.png'), [0]);
  check('frame samples: one red frame of a picture', pic.length === 64 * 64 * 3 && pic[0] > 200 && pic[1] < 40, `${pic.length} ${pic.slice(0, 3)}`);
}

async function checkKeyframes(base, pic, dir) {
  const keys = [
    { t: 0, scale: 0.2, x: -0.2, y: 0, ease: 'smooth' },
    { t: 2, scale: 0.4, x: 0.2, y: 0, ease: 'linear' },
  ];
  const clip = { ...MEDIA_CLIP_DEFAULTS, id: 'k1', assetId: pic.id, start: 0, in: 0, out: 2.5, transform: { scale: 1, x: 0, y: 0 },
    crop: { l: 0.25, t: 0, r: 0, b: 0 }, keys };
  const project = { ...base, tracks: [{ id: 'v-main', kind: 'video', muted: false, hidden: false, clips: [clip] }] };
  const out = join(dir, 'keys.mp4');
  const result = await runExport(project, 1920, out, [], () => {}).done;
  check('keyframe export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') return;
  // 800x800 cover-fits 1080x1920 at 2.4x; the crop keeps the right three quarters.
  for (const t of [0, 1, 2.3]) {
    const tr = transformAt(clip, t);
    const w = 800 * 2.4 * tr.scale;
    const left = (1080 - w) / 2 + tr.x * 1080 + 0.25 * w;
    const want = [Math.max(0, left), Math.min(1080, left + 0.75 * w)];
    const got = redSpan(out, t, 960);
    const off = got ? Math.max(Math.abs(got[0] - want[0]), Math.abs(got[1] - want[1])) : Infinity;
    check(`keyframed square at ${t}s`, off <= 4, `got ${got?.join('-')} want ${want.map(Math.round).join('-')}`);
  }
}

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? `  (${detail})` : ''}`);
  if (!ok) failures++;
}

export async function buildFixtureProject(f, cacheDir) {
  const land = await importMedia(f('land.mp4'), cacheDir);
  const rot = await importMedia(f('rot.mp4'), cacheDir);
  const pic = await importMedia(f('pic.png'), cacheDir);
  const tone = await importMedia(f('tone.m4a'), cacheDir);
  const swatch = await importMedia(f('swatch.png'), cacheDir);
  const T = { scale: 1, x: 0, y: 0 };
  return {
    assets: { land, rot, pic, tone, swatch },
    project: normalizeProject({
      version: 1, width: 1080, height: 1920, fps: 30,
      assets: [land, rot, pic, tone, swatch],
      markers: [],
      tracks: [
        { id: 'v-top', kind: 'video', muted: false, hidden: false, clips: [
          { id: 'c-top', assetId: pic.id, start: 1, in: 0, out: 1, transform: { scale: 0.3, x: 0, y: 0 } },
        ] },
        { id: 'v-main', kind: 'video', muted: false, hidden: false, clips: [
          { id: 'c1', assetId: land.id, start: 0, in: 0.5, out: 3.5, transform: T },
          { id: 'c2', assetId: pic.id, start: 3, in: 0, out: 2, transform: T },
          { id: 'c3', assetId: rot.id, start: 5, in: 0, out: 2, transform: T },
        ] },
        { id: 'a-1', kind: 'audio', muted: false, hidden: false, clips: [
          { id: 'c4', assetId: tone.id, start: 2, in: 0, out: 3, transform: T },
        ] },
      ],
    }),
  };
}

async function main() {
  const dir = freshDir('export');
  const f = makeFixtures(dir);
  const { assets, project } = await buildFixtureProject(f, join(dir, 'cache'));
  check('rotated phone clip reads as portrait', assets.rot.width === 1080 && assets.rot.height === 1920,
    `${assets.rot.width}x${assets.rot.height}`);
  check('filmstrip created', Boolean(assets.land.thumbPath));
  check('waveform created', Boolean(assets.tone.wavePath));

  const out = join(dir, 'out.mp4');
  const job = runExport(project, 1920, out, [], () => {});
  const result = await job.done;
  check('export finished', result.type === 'done', result.type === 'error' ? result.message : result.type);
  if (result.type !== 'done') process.exit(1);

  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-print_format', 'json', '-show_format',
    '-show_streams', out], { encoding: 'utf8' }));
  const v = info.streams.find((s) => s.codec_type === 'video');
  const a = info.streams.find((s) => s.codec_type === 'audio');
  check('1080x1920 h264', v.width === 1080 && v.height === 1920 && v.codec_name === 'h264', `${v.width}x${v.height} ${v.codec_name}`);
  check('aac audio', a?.codec_name === 'aac');
  const dur = Number(info.format.duration);
  check('duration 7s', Math.abs(dur - 7) < 0.1, String(dur));

  const notBlack = (p) => p[0] + p[1] + p[2] > 60;
  const isRed = (p) => p[0] > 180 && p[1] < 70 && p[2] < 70;
  check('landscape clip fills frame edge (no letterbox)', notBlack(samplePixel(out, 0.5, 4, 1200)), samplePixel(out, 0.5, 4, 1200).join(','));
  check('overlay image centered at 1.5s', isRed(samplePixel(out, 1.5, 536, 956)), samplePixel(out, 1.5, 536, 956).join(','));
  check('overlay gone at 2.5s', !isRed(samplePixel(out, 2.5, 536, 956)), samplePixel(out, 2.5, 536, 956).join(','));
  check('image clip fills frame at 4s', isRed(samplePixel(out, 4, 4, 4)), samplePixel(out, 4, 4, 4).join(','));
  check('rotated clip fills corner at 6s', notBlack(samplePixel(out, 6, 4, 1900)), samplePixel(out, 6, 4, 1900).join(','));

  check('clip audio present 0-1s', volumeOf(out, 0.2, 0.8) > -30, `${volumeOf(out, 0.2, 0.8)} dB`);
  check('audio track present 3.5-4.5s', volumeOf(out, 3.6, 4.4) > -30, `${volumeOf(out, 3.6, 4.4)} dB`);
  check('silent after 5.2s', volumeOf(out, 5.3, 6.8) < -60, `${volumeOf(out, 5.3, 6.8)} dB`);

  await checkTextLayers(f, project, dir);
  await checkSpeedAndAudio(f, project, assets, dir, volumeOf(out, 3.6, 4.4));
  await checkColor(project, assets.swatch, dir);
  await checkVignette(project, assets.swatch, dir);
  await checkDetail(project, dir, f);
  await checkAuto(f, assets);
  await checkDissolve(f, project, dir);
  await checkCutFrames(f, project, dir);
  await checkKeyframes(project, assets.pic, dir);

  if (failures > 0) {
    console.error(`${failures} check(s) failed`);
    process.exit(1);
  }
  console.log('export e2e: all checks passed');
}

if (process.argv[1] === import.meta.filename) {
  main().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
