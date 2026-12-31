/**
 * All sprite art, authored as SVG. Everything faces right (+x).
 * Functions taking `t` (0-1) draw one frame of a looping animation.
 */
import { SpeciesId, TIERS } from './config';

const TAU = Math.PI * 2;
const n = (v: number) => v.toFixed(1);

const svg = (w: number, h: number, body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" stroke-linejoin="round" stroke-linecap="round">${body}</svg>`;

const vgrad = (id: string, ...stops: string[]) =>
  `<linearGradient id="${id}" x1="0" y1="0" x2="0" y2="1">${stops
    .map((c, i) => `<stop offset="${i / (stops.length - 1)}" stop-color="${c}"/>`)
    .join('')}</linearGradient>`;

const eye = (x: number, y: number, r: number, iris = '#13202e') =>
  `<circle cx="${x}" cy="${y}" r="${r}" fill="#fff" stroke="#13202e" stroke-width="${n(r * 0.18)}"/>` +
  `<circle cx="${n(x + r * 0.2)}" cy="${y}" r="${n(r * 0.62)}" fill="${iris}"/>` +
  `<circle cx="${n(x + r * 0.2)}" cy="${y}" r="${n(r * 0.36)}" fill="#0a1018"/>` +
  `<circle cx="${n(x + r * 0.42)}" cy="${n(y - r * 0.3)}" r="${n(r * 0.24)}" fill="#fff"/>`;

function minnow(): string {
  return svg(76, 44, `
    <defs>${vgrad('b', '#3f86c9', '#9fdcf5', '#f2fdff')}</defs>
    <path d="M20 22 L4 9 Q9 22 4 35 Z" fill="#6db9e6" stroke="#215a8c" stroke-width="1.5"/>
    <path d="M32 13 Q38 4 48 7 L46 14 Z" fill="#6db9e6" stroke="#215a8c" stroke-width="1.5"/>
    <path d="M36 31 Q38 39 46 37 L45 30 Z" fill="#8fd0ee" stroke="#215a8c" stroke-width="1.5"/>
    <path d="M17 22 Q34 7 54 11 Q67 14 72 22 Q67 30 54 33 Q34 36 17 22 Z" fill="url(#b)" stroke="#215a8c" stroke-width="1.8"/>
    <path d="M22 22 Q40 17 56 20" stroke="#ffd45e" stroke-width="2.6" fill="none"/>
    <path d="M53 14 Q49 22 53 30" stroke="#215a8c" stroke-width="1.3" fill="none" opacity=".7"/>
    ${eye(61, 19, 4.4)}`);
}

function clownfish(): string {
  const body = 'M24 42 Q38 16 66 16 Q92 18 101 42 Q92 66 66 68 Q38 68 24 42 Z';
  const band = (d: string) => `<path d="${d}" fill="#fff" stroke="#24161a" stroke-width="3"/>`;
  return svg(108, 84, `
    <defs>${vgrad('b', '#ff7a1a', '#ff9d3a', '#ffc27a')}<clipPath id="c"><path d="${body}"/></clipPath></defs>
    <path d="M30 42 Q14 20 6 26 Q3 42 6 58 Q14 64 30 42 Z" fill="#ff8420" stroke="#24161a" stroke-width="3"/>
    <path d="M42 24 Q50 5 62 11 Q74 4 82 22 L70 26 Z" fill="#ff8420" stroke="#24161a" stroke-width="3"/>
    <path d="M48 62 Q50 80 64 77 L70 64 Z" fill="#ff8420" stroke="#24161a" stroke-width="3"/>
    <path d="${body}" fill="url(#b)"/>
    <g clip-path="url(#c)">
      ${band('M74 8 Q84 42 74 78 L85 78 Q95 42 85 8 Z')}
      ${band('M50 8 Q62 42 50 78 L62 78 Q70 42 62 8 Z')}
      ${band('M27 8 Q37 42 27 78 L35 78 Q43 42 35 8 Z')}
      <path d="M30 27 Q62 10 95 28" stroke="#fff" stroke-width="5" fill="none" opacity=".35"/>
    </g>
    <path d="${body}" fill="none" stroke="#24161a" stroke-width="2.5"/>
    <path d="M66 46 Q54 42 50 52 Q54 62 67 55 Z" fill="#ffab52" stroke="#24161a" stroke-width="2.5"/>
    ${eye(91, 36, 5.6, '#7a3a10')}
    <path d="M99 46 Q94 50 91 48" stroke="#24161a" stroke-width="2" fill="none"/>`);
}

function puffer(): string {
  const cx = 66, cy = 60;
  let spines = '';
  for (let i = 0; i < 22; i++) {
    const a = (i / 22) * TAU + 0.14;
    const p = (r: number, o: number) => `${n(cx + Math.cos(a + o) * r * 1.06)} ${n(cy + Math.sin(a + o) * r)}`;
    spines += `<path d="M${p(41, -0.09)} L${p(56, 0)} L${p(41, 0.09)} Z"/>`;
  }
  return svg(128, 120, `
    <defs>${vgrad('b', '#e39a13', '#ffd93f', '#fff3c4', '#fffdf2')}</defs>
    <path d="M26 60 Q10 40 4 48 Q8 60 4 72 Q10 80 26 60 Z" fill="#f0a820" stroke="#6b4300" stroke-width="2.5"/>
    <g fill="#ffe9a0" stroke="#6b4300" stroke-width="1.8">${spines}</g>
    <ellipse cx="${cx}" cy="${cy}" rx="45" ry="42" fill="url(#b)" stroke="#6b4300" stroke-width="2.5"/>
    <g fill="#a86400" opacity=".75">
      <ellipse cx="42" cy="38" rx="6" ry="4.5"/><ellipse cx="58" cy="29" rx="7" ry="4.5"/>
      <ellipse cx="33" cy="52" rx="4.5" ry="4"/><ellipse cx="54" cy="44" rx="4" ry="3.5"/><ellipse cx="74" cy="25" rx="4.5" ry="3"/>
    </g>
    <path d="M54 58 Q38 54 36 66 Q42 78 56 69 Z" fill="#f6b52c" stroke="#6b4300" stroke-width="2.2"/>
    <ellipse cx="80" cy="66" rx="7" ry="4" fill="#ff8d6b" opacity=".6"/>
    ${eye(87, 49, 10.5, '#1f7f8c')}
    <path d="M107 58 Q116 60 107 66 Q101 62 107 58 Z" fill="#ff9c7a" stroke="#6b4300" stroke-width="2"/>`);
}

function turtle(t: number): string {
  const f = Math.sin(t * TAU) * 20;
  const b = Math.sin(t * TAU + 1.2) * 12;
  const limb = 'fill="#6fbf62" stroke="#1d4a2b" stroke-width="2.5"';
  const front = `<path d="M0 0 Q16 -20 8 -44 Q-6 -54 -18 -46 Q-12 -26 -22 -6 Z" ${limb}/>
    <g fill="#3f8a45" opacity=".7"><circle cx="-4" cy="-38" r="4"/><circle cx="0" cy="-26" r="3.5"/><circle cx="-8" cy="-22" r="3"/></g>`;
  const back = `<path d="M0 0 Q-4 -18 -20 -24 Q-32 -18 -18 -2 Z" ${limb}/>`;
  const side = (flip: number) => `<g transform="translate(0 80) scale(1 ${flip})">
      <g transform="translate(120 -30) rotate(${n(f)})">${front}</g>
      <g transform="translate(46 -26) rotate(${n(b)})">${back}</g></g>`;
  const hex = (x: number, y: number, s = 1) =>
    `<path transform="translate(${x} ${y}) scale(${s})" d="M-15 0 L-8 -13 L8 -13 L15 0 L8 13 L-8 13 Z"/>`;
  return svg(176, 160, `
    <defs>
      <radialGradient id="s" cx=".55" cy=".4" r=".65"><stop offset="0" stop-color="#d79a4a"/><stop offset=".6" stop-color="#95602a"/><stop offset="1" stop-color="#5d3818"/></radialGradient>
      <clipPath id="c"><ellipse cx="80" cy="80" rx="50" ry="40"/></clipPath>
    </defs>
    <path d="M30 74 L12 80 L30 86 Z" ${limb}/>
    ${side(1)}${side(-1)}
    <path d="M122 66 Q142 58 158 66 Q172 80 158 94 Q142 102 122 94 Z" ${limb}/>
    <g fill="#3f8a45" opacity=".7"><circle cx="140" cy="80" r="4"/><circle cx="148" cy="73" r="3"/><circle cx="148" cy="87" r="3"/></g>
    ${eye(157, 69, 4.6)}${eye(157, 91, 4.6)}
    <ellipse cx="80" cy="80" rx="57" ry="46" fill="#c9b04e" stroke="#1d4a2b" stroke-width="2.5"/>
    <ellipse cx="80" cy="80" rx="50" ry="40" fill="url(#s)" stroke="#4a2b10" stroke-width="2"/>
    <g clip-path="url(#c)" fill="#e0a95a" fill-opacity=".35" stroke="#4a2b10" stroke-width="2.4">
      ${hex(80, 80)}${hex(105, 66)}${hex(105, 94)}${hex(55, 66)}${hex(55, 94)}${hex(80, 52)}${hex(80, 108)}${hex(130, 80)}${hex(30, 80)}
    </g>
    <ellipse cx="88" cy="60" rx="24" ry="8" fill="#fff" opacity=".18"/>`);
}

function shark(): string {
  const body = 'M40 74 Q92 42 170 42 Q246 44 288 76 Q284 84 268 88 Q222 110 160 106 Q92 100 40 74 Z';
  let teeth = '';
  for (let i = 0; i < 6; i++) teeth += `<path d="M${n(277 - i * 7)} ${n(87 + i * 0.5)} l-6 .6 l2.6 6 Z"/>`;
  return svg(300, 156, `
    <defs>${vgrad('b', '#3d5a7a', '#6c8fb2', '#8fb0cc')}<clipPath id="c"><path d="${body}"/></clipPath></defs>
    <path d="M56 74 Q30 50 14 20 Q8 16 8 24 Q14 58 26 74 Q18 92 14 112 Q16 120 22 114 Q36 92 56 78 Z" fill="#4b6b8d" stroke="#152a40" stroke-width="3"/>
    <path d="M132 50 Q140 18 122 6 Q160 12 186 48 Z" fill="#4b6b8d" stroke="#152a40" stroke-width="3"/>
    <path d="M78 64 Q78 50 70 46 Q88 48 96 60 Z" fill="#4b6b8d" stroke="#152a40" stroke-width="2.5"/>
    <path d="M96 92 Q90 108 80 112 Q102 112 116 98 Z" fill="#6c8fb2" stroke="#152a40" stroke-width="2.5"/>
    <path d="${body}" fill="url(#b)"/>
    <g clip-path="url(#c)">
      <path d="M30 78 Q110 92 180 84 Q240 78 300 86 L300 130 L30 130 Z" fill="#eaf3fa"/>
      <path d="M70 62 Q150 40 262 62" stroke="#fff" stroke-width="7" fill="none" opacity=".2"/>
    </g>
    <path d="${body}" fill="none" stroke="#152a40" stroke-width="3"/>
    <path d="M282 85 Q258 86 234 90 Q246 101 262 95 Q276 91 282 85 Z" fill="#7c1e2c" stroke="#152a40" stroke-width="2"/>
    <g fill="#fff">${teeth}</g>
    <g stroke="#152a40" stroke-width="2.5" fill="none" opacity=".75"><path d="M212 62 Q205 75 210 88"/><path d="M203 61 Q196 75 201 89"/><path d="M194 60 Q187 75 192 90"/></g>
    <path d="M184 90 Q172 126 142 146 Q138 118 152 92 Z" fill="#547699" stroke="#152a40" stroke-width="3"/>
    ${eye(246, 66, 6.5, '#e0b93a')}
    <path d="M236 57 L256 63" stroke="#152a40" stroke-width="3.5"/>`);
}

function dragon(t: number): string {
  const STEPS = 64;
  const X0 = 14, X1 = 372;
  // Centre line and half-thickness from tail (s=0) to neck (s=1).
  const cx = (s: number) => X0 + (X1 - X0) * s;
  const cy = (s: number) => 124 + (38 * (1 - s * 0.62)) * Math.sin(TAU * (1.45 * s - t));
  const half = (s: number) => 3 + 29 * Math.pow(Math.sin(Math.min(1, s * 1.25 + 0.02) * Math.PI * 0.5), 1.2) - 5 * Math.max(0, s - 0.8) * 5;
  const at = (s: number, k: number): [number, number] => {
    const e = 0.004;
    const a = Math.atan2(cy(s + e) - cy(s - e), cx(s + e) - cx(s - e));
    return [cx(s) - Math.sin(a) * half(s) * k, cy(s) + Math.cos(a) * half(s) * k];
  };
  const pt = (s: number, k: number) => at(s, k).map(n).join(' ');
  const strip = (k0: number, k1: number) => {
    const top: string[] = [], bottom: string[] = [];
    for (let i = 0; i <= STEPS; i++) {
      top.push(pt(i / STEPS, k0));
      bottom.unshift(pt(i / STEPS, k1));
    }
    return `M${top.concat(bottom).join(' L')} Z`;
  };

  let spikes = '', scales = '', ribs = '';
  for (let i = 1; i < 21; i++) {
    const s = i / 21;
    spikes += `<path d="M${pt(s - 0.022, -0.9)} L${pt(s - 0.034, -1.62)} L${pt(s + 0.024, -0.9)} Z"/>`;
  }
  for (let i = 3; i < 32; i++) {
    const s = i / 33;
    for (const k of i % 2 ? [-0.55, 0.05] : [-0.25]) scales += `<path d="M${pt(s, k - 0.22)} Q${pt(s - 0.022, k)} ${pt(s, k + 0.22)}"/>`;
    ribs += `<path d="M${pt(s, 0.46)} L${pt(s - 0.006, 0.96)}"/>`;
  }
  const leg = (s: number, swing: number) => {
    const [x, y] = at(s, 0.7);
    return `<g transform="translate(${n(x)} ${n(y)}) rotate(${n(18 + Math.sin(t * TAU + swing) * 16)})">
      <path d="M-11 -6 Q-20 16 -8 30 L6 28 Q-2 14 12 -4 Z" fill="#c2222f" stroke="#4a0a16" stroke-width="2.5"/>
      <path d="M-8 28 l-8 11 l10 -5 l2 11 l6 -11 l9 7 l-4 -13 Z" fill="#ffd45e" stroke="#4a0a16" stroke-width="2"/></g>`;
  };
  const wag = Math.sin(t * TAU) * 7;
  const [tx, ty] = at(0, 0);
  const headY = cy(1) - 124;
  const flame = (d: string) => `<path d="${d}" fill="#ff9d2e" stroke="#8a2a08" stroke-width="2.2"/>`;

  return svg(480, 240, `
    <defs>${vgrad('h', '#ff5b45', '#d3222f', '#a3142a')}
      <linearGradient id="b" x1="0" x2="1"><stop offset="0" stop-color="#ff8a2e"/><stop offset=".3" stop-color="#ea3a35"/><stop offset="1" stop-color="#cf2030"/></linearGradient></defs>
    <path d="M${n(tx + 16)} ${n(ty)} q-14 -26 -26 -22 q8 10 4 20 q-6 8 -2 24 q14 2 24 -22 Z" fill="#ff9d2e" stroke="#8a2a08" stroke-width="2.2"/>
    ${leg(0.36, 0)}${leg(0.8, 2)}
    <g fill="#ffb52e" stroke="#8a2a08" stroke-width="1.8">${spikes}</g>
    <path d="${strip(-1, 1)}" fill="url(#b)" stroke="#4a0a16" stroke-width="3"/>
    <path d="${strip(0.46, 0.96)}" fill="#ffdf8a"/>
    <g stroke="#b86a1c" stroke-width="1.8" fill="none" opacity=".8">${ribs}</g>
    <g stroke="#7d1020" stroke-width="2" fill="none" opacity=".6">${scales}</g>
    ${leg(0.42, 3)}${leg(0.86, 5)}
    <g transform="translate(0 ${n(headY)}) rotate(${n(wag * 0.5)} 380 124)">
      ${flame(`M396 88 Q360 ${n(62 + wag)} 330 ${n(76 + wag)} Q352 86 350 96 Q330 ${n(96 + wag)} 318 ${n(112 + wag)} Q342 112 346 124 Q330 ${n(132 + wag)} 326 ${n(150 + wag)} Q352 144 362 150 Q364 ${n(160 + wag)} 360 ${n(172 + wag)} Q392 164 400 142 Z`)}
      <g fill="#ffe9b0" stroke="#7a4a12" stroke-width="2.2">
        <path d="M396 94 Q380 62 344 46 Q358 44 370 50 Q366 40 358 32 Q384 40 394 58 Q406 74 412 92 Z"/>
      </g>
      <path d="M400 140 Q424 152 452 146 Q444 162 418 162 Q396 158 388 144 Z" fill="#b01a2c" stroke="#4a0a16" stroke-width="2.6"/>
      <path d="M402 136 L456 138 L450 147 Q424 152 402 142 Z" fill="#5c0a1a"/>
      <path d="M378 122 Q378 92 408 88 Q426 88 434 104 Q452 100 466 112 Q474 124 464 134 Q436 142 404 140 Q382 142 378 122 Z" fill="url(#h)" stroke="#4a0a16" stroke-width="3"/>
      <g fill="#fff" stroke="#4a0a16" stroke-width="1"><path d="M458 135 l-4 11 l-6 -9 Z"/><path d="M444 138 l-3 8 l-6 -7 Z"/><path d="M430 139 l-3 8 l-6 -7 Z"/><path d="M438 149 l3 -8 l5 7 Z"/></g>
      <ellipse cx="459" cy="116" rx="4" ry="3" fill="#4a0a16"/>
      <path d="M400 98 Q414 90 428 102" stroke="#ffb52e" stroke-width="5" fill="none"/>
      ${eye(415, 109, 8, '#ffcf2e')}
      <g fill="none" stroke="#ffd45e" stroke-width="3">
        <path d="M462 126 Q476 ${n(150 + wag)} 456 ${n(174 + wag)} Q444 ${n(186 - wag)} 452 ${n(198 - wag)}"/>
        <path d="M456 108 Q470 ${n(86 - wag)} 452 ${n(70 - wag)} Q440 ${n(60 + wag)} 446 ${n(48 + wag)}"/>
      </g>
      <path d="M408 160 Q404 ${n(178 + wag)} 392 ${n(184 + wag)} Q412 ${n(184 + wag)} 426 162 Z" fill="#ff9d2e" stroke="#8a2a08" stroke-width="2"/>
    </g>`);
}

/** Grey-blue on purpose: the hologram in holo.ts lays the colours over its lights and darks. */
function kraken(t: number): string {
  // A tapering arm from (x, y) that trails to the left, `bend` px off the straight line, with suckers underneath.
  const arm = (x: number, y: number, length: number, bend: number, thick: number, offset: number, front: boolean) => {
    const STEPS = 22;
    const at = (s: number): [number, number] => [
      x - length * s,
      y + bend * s ** 1.4 + (7 + 23 * s) * s * Math.sin(TAU * (1.15 * s - t + offset)),
    ];
    const top: string[] = [], bottom: string[] = [];
    let suckers = '';
    for (let i = 0; i <= STEPS; i++) {
      const s = i / STEPS;
      const [ax, ay] = at(Math.max(0, s - 0.01)), [bx, by] = at(s + 0.01), [px, py] = at(s);
      const a = Math.atan2(by - ay, bx - ax);
      const half = thick * (1 - s) ** 0.75 + 1.6;
      top.push(`${n(px - Math.sin(a) * half)} ${n(py + Math.cos(a) * half)}`);
      bottom.unshift(`${n(px + Math.sin(a) * half)} ${n(py - Math.cos(a) * half)}`);
      if (front && i > 1 && i < STEPS - 2 && i % 2 === 0) {
        const r = half * 0.3;
        suckers += `<circle cx="${n(px - Math.sin(a) * -half * 0.48)}" cy="${n(py + Math.cos(a) * -half * 0.48)}" r="${n(r)}"/>`;
      }
    }
    return `<path d="M${top.concat(bottom).join(' L')} Z" fill="${front ? 'url(#a)' : '#48608f'}" stroke="#10142e" stroke-width="3"/>
      <g fill="#f4f8ff" stroke="#2c3560" stroke-width="1.4">${suckers}</g>`;
  };
  const beat = Math.sin(t * TAU);
  // The mantle fills and empties as it swims.
  const m = 3 * beat;
  const mantle = `M306 ${n(104 - m)} Q352 ${n(40 - m)} 436 ${n(48 - m)} Q520 ${n(62 - m)} 550 140 Q528 ${n(214 + m)} 440 ${n(224 + m)} Q350 ${n(230 + m)} 304 ${n(186 + m)} Q284 146 306 ${n(104 - m)} Z`;
  return svg(560, 300, `
    <defs>${vgrad('b', '#f2f7ff', '#93aedd', '#46598f')}${vgrad('a', '#dfe9ff', '#8ba4d6', '#53689f')}<clipPath id="c"><path d="${mantle}"/></clipPath></defs>
    ${arm(330, 112, 268, -72, 17, 0.1, false)}${arm(330, 150, 312, -14, 17, 0.45, false)}${arm(330, 182, 276, 66, 17, 0.8, false)}
    <path d="M436 ${n(50 - m)} Q470 ${n(8 - m + beat * 4)} 520 ${n(14 + beat * 5)} Q532 62 526 98 Z" fill="#6f8bc2" stroke="#10142e" stroke-width="3"/>
    <path d="M440 ${n(222 + m)} Q474 ${n(272 + m - beat * 4)} 522 ${n(264 - beat * 5)} Q532 218 524 188 Z" fill="#586ea6" stroke="#10142e" stroke-width="3"/>
    ${arm(338, 116, 300, -40, 22, 0.3, true)}${arm(344, 196, 300, 44, 22, 0.65, true)}${arm(334, 154, 322, 2, 24, 0, true)}
    <path d="${mantle}" fill="url(#b)"/>
    <g clip-path="url(#c)">
      <path d="M330 ${n(90 - m)} Q420 ${n(44 - m)} 530 116" stroke="#fff" stroke-width="13" fill="none" opacity=".5"/>
      <g fill="#33447c" opacity=".55"><ellipse cx="452" cy="104" rx="17" ry="12"/><ellipse cx="492" cy="134" rx="13" ry="10"/><ellipse cx="446" cy="150" rx="11" ry="8"/><ellipse cx="484" cy="176" rx="16" ry="11"/><ellipse cx="424" cy="190" rx="12" ry="9"/><ellipse cx="522" cy="154" rx="8" ry="7"/></g>
      <g stroke="#2c3a6e" stroke-width="3" fill="none" opacity=".5"><path d="M404 60 Q388 140 402 222"/><path d="M414 60 Q398 140 412 222"/></g>
    </g>
    <path d="${mantle}" fill="none" stroke="#10142e" stroke-width="4"/>
    <ellipse cx="352" cy="134" rx="25" ry="23" fill="#dbe6ff" stroke="#10142e" stroke-width="3"/>
    ${eye(354, 136, 16, '#ffe14a')}
    <path d="M322 110 Q350 98 384 122" stroke="#10142e" stroke-width="9" fill="none"/>
    <path d="M318 192 Q334 182 352 190" stroke="#10142e" stroke-width="4" fill="none"/>`);
}

export interface SpeciesArt {
  draw: (t: number) => string;
  /** Tail wave amplitude in px, applied when building frames. 0 = `draw` animates itself. */
  wave: number;
}

export const SPECIES_ART: Record<SpeciesId, SpeciesArt> = {
  minnow: { draw: minnow, wave: 5 },
  clownfish: { draw: clownfish, wave: 6 },
  puffer: { draw: puffer, wave: 3 },
  turtle: { draw: turtle, wave: 0 },
  shark: { draw: shark, wave: 10 },
  dragon: { draw: dragon, wave: 0 },
  kraken: { draw: kraken, wave: 0 },
};

function barrel(tier: number): string {
  const [w, h] = TIERS[tier].barrel;
  const m = h / 2;
  const st = 'stroke="#101c2c" stroke-width="3"';
  const tube = (y: number, r: number, x0: number, x1: number) =>
    `<rect x="${x0}" y="${y - r}" width="${x1 - x0}" height="${r * 2}" rx="4" fill="url(#m)" ${st}/>
     <rect x="${x1 - 14}" y="${y - r - 4}" width="14" height="${r * 2 + 8}" rx="4" fill="url(#a)" ${st}/>
     <rect x="${x0 + 4}" y="${n(y - r * 0.6)}" width="${x1 - x0 - 22}" height="${n(r * 0.3)}" rx="2" fill="#fff" opacity=".45"/>`;
  const accents = [
    ['#ffe0a3', '#d08a35', '#7a4715'],
    ['#c9ffd2', '#35c46a', '#0f6b38'],
    ['#b9fbff', '#28b8d8', '#0b5b80'],
    ['#ffd0c2', '#f0563a', '#8a1d1a'],
    ['#ffd9f0', '#e2459a', '#74175f'],
  ];
  const metals = [
    ['#b9c9d8', '#71889f', '#3c4f63'],
    ['#c6d6cf', '#7a9488', '#3a5248'],
    ['#dbe6ef', '#7f98b0', '#34485e'],
    ['#c9cede', '#5f6884', '#262c44'],
    ['#fff0b8', '#e0a936', '#7c4f10'],
  ];
  const tubes = [
    tube(m, 14, 30, w - 2),
    tube(m, 20, 30, w - 2),
    tube(m - 17, 12, 34, w - 2) + tube(m + 17, 12, 34, w - 2),
    tube(m - 20, 15, 36, w - 2) + tube(m + 20, 15, 36, w - 2),
    tube(m - 28, 11, 40, w - 18) + tube(m + 28, 11, 40, w - 18) + tube(m, 18, 40, w - 2),
  ];
  const breech = m - 4;
  return svg(w, h, `
    <defs>${vgrad('m', ...metals[tier])}${vgrad('a', ...accents[tier])}</defs>
    ${tubes[tier]}
    <rect x="3" y="${m - breech}" width="60" height="${breech * 2}" rx="${Math.min(24, breech)}" fill="url(#m)" ${st}/>
    <rect x="54" y="${m - breech + 1}" width="13" height="${breech * 2 - 2}" rx="4" fill="url(#a)" ${st}/>
    <circle cx="${TIERS[tier].pivot}" cy="${m}" r="11" fill="url(#a)" ${st}/>`);
}

/** The round shot with a tail: the look of tier 1, and in white, to be tinted, of every tier with a trail from the shop. */
function roundShot(tier: number, plain = false): string {
  const [w, h] = TIERS[tier].shot;
  const r = TIERS[tier].radius;
  const hx = w - r - 4;
  const m = h / 2;
  const [core, mid] = plain ? ['#ffffff', '#ffffff'] : ['#fffbe0', '#ffc23d'];
  return svg(w, h, `
    <defs>
      <linearGradient id="t" x1="0" x2="1"><stop offset="0" stop-color="${mid}" stop-opacity="0"/><stop offset="1" stop-color="${mid}" stop-opacity=".85"/></linearGradient>
      <radialGradient id="g"><stop offset="0" stop-color="${core}"/><stop offset=".45" stop-color="${core}"/><stop offset=".75" stop-color="${mid}"/><stop offset="1" stop-color="${mid}" stop-opacity="0"/></radialGradient>
    </defs>
    <path d="M0 ${m} L${hx} ${m - r * 0.85} L${hx} ${m + r * 0.85} Z" fill="url(#t)"/>
    <circle cx="${hx}" cy="${m}" r="${r + 4}" fill="url(#g)"/>`);
}

/** Fades from nothing at the tail to full strength towards the head. */
const fade = (id: string, colour: string, from: number, to: number) =>
  `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${from}" y1="0" x2="${to}" y2="0"><stop offset="0" stop-color="${colour}" stop-opacity="0"/><stop offset=".55" stop-color="${colour}"/></linearGradient>`;

/** Tiers 2 and 3: a straight thin beam. */
function laser(w: number, h: number, hx: number, colour: string, twin: boolean): string {
  const m = h / 2;
  const line = (y: number, width: number, stroke: string, opacity = 1) =>
    `<path d="M4 ${y} H${hx}" stroke="url(#${stroke})" stroke-width="${width}" opacity="${opacity}"/>`;
  const beams = twin ? [m - 6, m + 6] : [m];
  return svg(w, h, `
    <defs>${fade('c', colour, 0, hx)}${fade('w', '#ffffff', 0, hx)}</defs>
    ${line(m, twin ? 27 : 20, 'c', 0.16)}${beams.map((y) => line(y, 9, 'c', 0.85) + line(y, 3.6, 'w')).join('')}`);
}

/** Tier 4: a bolt that jumps between fixed shapes. It stays within the width of the shot, as it hits one fish only. */
function lightning(w: number, h: number, hx: number, colour: string, frame: number): string {
  const m = h / 2;
  const bends = [[0, 9, -9, 7], [0, -8, 9, -8], [0, 6, -10, 9]][frame];
  const x = (i: number) => (hx * i) / bends.length;
  const points = [...bends.map((b, i): [number, number] => [x(i) + (i % 2) * 3, m + b]), [hx, m]];
  const bolt = `M${points.map(([px, py]) => `${n(px)} ${n(py)}`).join(' L')}`;
  // A short side spark from one of the bends.
  const [sx, sy] = points[1 + frame];
  const spark = `M${n(sx)} ${n(sy)} l-6 ${sy > m ? 5 : -5} l-5 ${sy > m ? -3 : 3}`;
  return svg(w, h, `
    <defs>${fade('c', colour, 0, hx)}${fade('w', '#ffffff', 0, hx)}</defs>
    <g fill="none"><path d="${bolt}" stroke="url(#c)" stroke-width="13" opacity=".25"/><path d="${spark}" stroke="url(#c)" stroke-width="3"/>
    <path d="${bolt}" stroke="url(#c)" stroke-width="7"/><path d="${bolt}" stroke="url(#w)" stroke-width="3"/></g>
    <circle cx="${hx}" cy="${m}" r="9" fill="${colour}" opacity=".5"/><circle cx="${hx}" cy="${m}" r="5" fill="#fff"/>`);
}

/** Tier 5: a compact ball of plasma with threads turning inside it and two strands behind. */
function plasma(w: number, h: number, hx: number, colour: string, frame: number): string {
  const m = h / 2, r = TIERS[4].radius, turn = (TAU * frame) / (3 * 3); // three threads, so a third of a turn is a full cycle
  const strand = (side: number) => `M${n(hx)} ${m} ${Array.from({ length: 13 }, (_, i) => {
    const s = i / 12;
    return `L${n(hx * (1 - s))} ${n(m + side * 11 * (1 - s) * Math.sin(TAU * (s + frame / 3)))}`;
  }).join(' ')}`;
  const thread = (k: number) => {
    const a = turn + (TAU * k) / 3;
    const at = (radius: number, angle: number) => `${n(hx + radius * Math.cos(angle))} ${n(m + radius * Math.sin(angle))}`;
    return `M${at(2, a)} Q${at(r * 0.6, a + 0.9)} ${at(r * 0.86, a + 0.35)}`;
  };
  return svg(w, h, `
    <defs>${fade('c', colour, 0, hx)}${fade('w', '#ffffff', 0, hx)}
      <radialGradient id="g"><stop offset="0" stop-color="#fff"/><stop offset=".28" stop-color="#ffd9f1"/><stop offset=".62" stop-color="${colour}"/><stop offset=".82" stop-color="#8a2be2" stop-opacity=".9"/><stop offset="1" stop-color="#8a2be2" stop-opacity="0"/></radialGradient></defs>
    <g fill="none">${[1, -1].map((side) => `<path d="${strand(side)}" stroke="url(#c)" stroke-width="7" opacity=".6"/><path d="${strand(side)}" stroke="url(#w)" stroke-width="2"/>`).join('')}</g>
    <circle cx="${hx}" cy="${m}" r="${r + 3}" fill="url(#g)"/>
    <g stroke="#fff" stroke-width="2.2" fill="none">${[0, 1, 2].map((k) => `<path d="${thread(k)}"/>`).join('')}</g>`);
}

/** Pictures each tier's shot goes through while it flies. */
export const SHOT_FRAMES = [1, 1, 1, 3, 3];
/**
 * Length of the picture and height. The shot itself is the head, `radius` + 4 px from the right end.
 * On auto-fire shots are speed / cadence apart, only 93 and 88 px in tiers 4 and 5, so those are short enough to leave a gap.
 */
const SHOT_SIZE = [TIERS[0].shot, [88, 32], [100, 40], [66, 42], [64, 48]] as const;

/** A shot's look follows from its tier alone. Only looks: what it hits is up to `radius` in the config. */
function tierShot(tier: number, frame: number): string {
  const [w, h] = SHOT_SIZE[tier];
  const hx = w - TIERS[tier].radius - 4;
  switch (tier) {
    case 0: return roundShot(0);
    case 1: return laser(w, h, hx, '#5ee86f', false);
    case 2: return laser(w, h, hx, '#35d6f5', true);
    case 3: return lightning(w, h, hx, '#8f8bff', frame);
    default: return plasma(w, h, hx, '#ff56b4', frame);
  }
}

const mount = (body: [string, string, string] = ['#3f6488', '#22405f', '#11243a']) => svg(220, 120, `
  <defs>${vgrad('b', ...body)}${vgrad('g', '#ffe39a', '#d79a35', '#7a4a12')}</defs>
  <path d="M12 118 Q18 78 62 68 L74 38 Q110 16 146 38 L158 68 Q202 78 208 118 Z" fill="url(#b)" stroke="#0a1626" stroke-width="3"/>
  <path d="M40 92 Q110 66 180 92" stroke="url(#g)" stroke-width="8" fill="none"/>
  <path d="M78 42 Q110 24 142 42" stroke="#8fb9dd" stroke-width="3" fill="none" opacity=".6"/>
  <g fill="url(#g)" stroke="#0a1626" stroke-width="2"><circle cx="34" cy="106" r="5"/><circle cx="186" cy="106" r="5"/></g>`);

const panel = (fill: string, stroke: string, width: number) =>
  svg(212, 176, `<rect x="4" y="4" width="204" height="168" rx="28" fill="${fill}" fill-opacity=".72" stroke="${stroke}" stroke-width="${width}"/>`);

const arrow = () => svg(88, 76, `
  <defs>${vgrad('b', '#2d6f9e', '#143a5c')}</defs>
  <rect x="3" y="3" width="82" height="70" rx="18" fill="url(#b)" stroke="#7fd0f2" stroke-width="3"/>
  <path d="M26 47 L44 28 L62 47" stroke="#e8faff" stroke-width="9" fill="none"/>`);

const fire = () => svg(160, 160, `
  <defs>${vgrad('b', '#ff9a4a', '#e2402c', '#8f1526')}</defs>
  <circle cx="80" cy="80" r="75" fill="#061a30" stroke="#ffd9a0" stroke-width="3"/>
  <circle cx="80" cy="80" r="64" fill="url(#b)" stroke="#4a0a16" stroke-width="3"/>
  <path d="M34 60 Q80 14 126 60" stroke="#fff" stroke-width="7" fill="none" opacity=".25"/>
  <g stroke="#fff6e0" stroke-width="7" fill="none"><circle cx="80" cy="80" r="25"/><path d="M80 44 V64 M80 96 V116 M44 80 H64 M96 80 H116"/></g>`);

const toggle = (fill: string, stroke: string, width = 90) =>
  svg(width, 64, `<rect x="3" y="3" width="${width - 6}" height="58" rx="18" fill="${fill}" stroke="${stroke}" stroke-width="3"/>`);

/** A loudspeaker or a note, struck through when off. */
const audio = (what: 'effects' | 'music', on: boolean) => svg(80, 52, `
  <rect x="2" y="2" width="76" height="48" rx="16" fill="#03142b" fill-opacity=".6" stroke="#7fd0f2" stroke-opacity=".45" stroke-width="2"/>
  <g transform="translate(40 26)" fill="${on ? '#ffd45e' : '#8fa9ba'}" stroke="${on ? '#ffd45e' : '#8fa9ba'}" stroke-width="3.5">
    ${what === 'effects'
    ? '<path d="M-17 -5 H-10 L-2 -12 V12 L-10 5 H-17 Z"/><path d="M5 -6 Q9 0 5 6 M11 -11 Q19 0 11 11" fill="none"/>'
    : '<path d="M-6 9 V-11 L11 -14 V6" fill="none"/><circle cx="-10" cy="10" r="4"/><circle cx="7" cy="7" r="4"/>'}
  </g>${on ? '' : '<path d="M22 42 L58 10" stroke="#03142b" stroke-width="9"/><path d="M22 42 L58 10" stroke="#ff7a6a" stroke-width="4.5"/>'}`);

const crosshair = () =>
  svg(72, 72, `<g stroke="#fff" stroke-width="4" fill="none"><circle cx="36" cy="36" r="22"/><path d="M36 4 V20 M36 52 V68 M4 36 H20 M52 36 H68"/></g><circle cx="36" cy="36" r="3" fill="#fff"/>`);

const radial = (size: number, ...stops: [number, number][]) => svg(size, size, `
  <defs><radialGradient id="g">${stops.map(([o, a]) => `<stop offset="${o}" stop-color="#fff" stop-opacity="${a}"/>`).join('')}</radialGradient></defs>
  <circle cx="${size / 2}" cy="${size / 2}" r="${size / 2}" fill="url(#g)"/>`);

/** What the hologram from the shop goes over. The mount is lighter than the usual one, which would vanish in the dark water. */
export const HOLO_GEAR_ART: [name: string, w: number, h: number, svg: string][] = [
  ...TIERS.flatMap((t, i): [string, number, number, string][] => [
    [`barrel${i}`, ...t.barrel, barrel(i)],
    [`plainShot${i}`, ...t.shot, roundShot(i, true)],
  ]),
  ['mount', 220, 120, mount(['#b4cce2', '#6c8dac', '#38546f'])],
];

/** Single-frame sprites: name, width, height, svg. */
export const STATIC_ART: [name: string, w: number, h: number, svg: string][] = [
  ...TIERS.flatMap((t, i): [string, number, number, string][] => [
    [`barrel${i}`, ...t.barrel, barrel(i)],
    ...Array.from({ length: SHOT_FRAMES[i] }, (_, f): [string, number, number, string] => [`shot${i}_${f}`, ...SHOT_SIZE[i], tierShot(i, f)]),
    [`plainShot${i}`, ...t.shot, roundShot(i, true)],
  ]),
  ['mount', 220, 120, mount()],
  ['panel', 212, 176, panel('#03142b', '#7fd0f2', 2.5)],
  ['panelWarning', 212, 176, panel('#d3142a', '#ff6a6a', 6)],
  ['arrow', 88, 76, arrow()],
  ['fire', 160, 160, fire()],
  ['toggleOff', 90, 64, toggle('#143a5c', '#4d86a8')],
  ['toggleOn', 90, 64, toggle('#1d9a5a', '#b8ffd6')],
  ['claim', 250, 64, toggle('#ffd45e', '#fff3cf', 250)],
  ...(['effects', 'music'] as const).flatMap((what): [string, number, number, string][] => [
    [`${what}On`, 80, 52, audio(what, true)],
    [`${what}Off`, 80, 52, audio(what, false)],
  ]),
  ['crosshair', 72, 72, crosshair()],
  ['glow', 128, 128, radial(128, [0, 1], [0.25, 0.6], [1, 0])],
  ['ring', 160, 160, radial(160, [0, 0], [0.7, 0], [0.88, 0.95], [1, 0])],
  ['spark', 24, 24, radial(24, [0, 1], [0.4, 0.9], [1, 0])],
  ['bubble', 28, 28, svg(28, 28, '<circle cx="14" cy="14" r="11.5" fill="#bfeaff" fill-opacity=".14" stroke="#d8f5ff" stroke-opacity=".8" stroke-width="2"/><path d="M8 12 Q9 8 13 7" stroke="#fff" stroke-width="2.2" fill="none"/>')],
  ['coin', 44, 44, svg(44, 44, `<defs>${vgrad('g', '#fff0a8', '#f7b92e', '#b5720f')}</defs><circle cx="22" cy="22" r="19" fill="url(#g)" stroke="#7a4a08" stroke-width="2.5"/><circle cx="22" cy="22" r="13" fill="none" stroke="#a8690e" stroke-width="2"/><path d="M14 22 Q20 15 27 22 L31 18 V26 L27 22 Q20 29 14 22 Z" fill="#a8690e"/>`)],
];
