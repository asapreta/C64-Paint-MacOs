/*
 * C64 Paint — núcleo (sem dependência de DOM).
 * Modelo de imagem, restrições de cor do VIC-II, formatos Koala / Art Studio
 * e conversor de imagens (PNG/JPG) para telas de Commodore 64.
 */
(function (root) {
  'use strict';

  // ------------------------------------------------------------------ Paletas
  const PALETTES = {
    colodore: ['000000','ffffff','813338','75cec8','8e3c97','56ac4d','2e2c9b','edf171',
               '8e5029','553800','c46c71','4a4a4a','7b7b7b','a9ff9f','706deb','b2b2b2'],
    pepto:    ['000000','ffffff','68372b','70a4b2','6f3d86','588d43','352879','b8c76f',
               '6f4f25','433900','9a6759','444444','6c6c6c','9ad284','6c5eb5','959595'],
    vice:     ['000000','fdfefc','be1a24','30e6c6','b41ae2','1fd21e','211bae','dff60a',
               'b84104','6a3304','fe4a57','424540','70746f','59fe59','5f53fe','a4a7a2'],
  };
  const PALETTE_NAMES = { colodore: 'Colodore', pepto: 'Pepto (PAL)', vice: 'VICE clássica' };
  const COLOR_NAMES = ['Preto','Branco','Vermelho','Ciano','Roxo','Verde','Azul','Amarelo',
                       'Laranja','Marrom','Rosa','Cinza escuro','Cinza médio','Verde claro','Azul claro','Cinza claro'];

  function hexToRgb(h) { return [parseInt(h.substr(0,2),16), parseInt(h.substr(2,2),16), parseInt(h.substr(4,2),16)]; }
  function paletteRgb(name) { return (PALETTES[name] || PALETTES.colodore).map(hexToRgb); }

  // Distância perceptual simples ("redmean")
  function dist2(r1,g1,b1,r2,g2,b2) {
    const rm = (r1 + r2) / 2, dr = r1 - r2, dg = g1 - g2, db = b1 - b2;
    return (2 + rm/256) * dr*dr + 4 * dg*dg + (2 + (255 - rm)/256) * db*db;
  }

  // -------------------------------------------------------- Modelo de imagem
  // mode 'mc'  : 160x200, bloco 4x8, fundo global + 3 cores por bloco
  // mode 'hires': 320x200, bloco 8x8, 2 cores por bloco
  class C64Image {
    constructor(mode, fill) {
      this.mode = mode === 'hires' ? 'hires' : 'mc';
      this.w = this.mode === 'mc' ? 160 : 320;
      this.h = 200;
      this.cw = this.mode === 'mc' ? 4 : 8;   // largura do bloco em pixels lógicos
      this.ch = 8;
      this.limit = this.mode === 'mc' ? 3 : 2; // cores locais por bloco
      this.px = new Uint8Array(this.w * this.h);
      this.bg = 0;      // $D021 (multicolor)
      this.border = 0;  // $D020 (só visual / Art Studio)
      if (fill) this.px.fill(fill);
      this.clashMode = 'least'; // 'least' = substitui a menos usada, 'under' = substitui a cor sob o pincel
    }
    clone() {
      const c = new C64Image(this.mode);
      c.px.set(this.px); c.bg = this.bg; c.border = this.border; c.clashMode = this.clashMode;
      return c;
    }
    get(x, y) { return this.px[y * this.w + x]; }

    // Contagem de cores locais do bloco que contém (x,y). Em MC o fundo não conta.
    cellCounts(x, y) {
      const x0 = x - x % this.cw, y0 = y - y % this.ch;
      const counts = new Map();
      for (let j = 0; j < this.ch; j++) {
        let i = (y0 + j) * this.w + x0;
        for (let k = 0; k < this.cw; k++, i++) {
          const c = this.px[i];
          if (this.mode === 'mc' && c === this.bg) continue;
          counts.set(c, (counts.get(c) || 0) + 1);
        }
      }
      return counts;
    }
    // Pinta respeitando as restrições do VIC-II
    set(x, y, c) {
      if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
      const idx = y * this.w + x, old = this.px[idx];
      if (old === c) return;
      if (this.mode === 'mc' && c === this.bg) { this.px[idx] = c; return; }
      const counts = this.cellCounts(x, y);
      if (counts.has(c) || counts.size < this.limit) { this.px[idx] = c; return; }
      // Conflito: substitui uma cor do bloco inteiro
      let target = -1;
      const oldIsLocal = !(this.mode === 'mc' && old === this.bg);
      if (this.clashMode === 'under' && oldIsLocal) target = old;
      else {
        let best = 1e9;
        for (const [col, n] of counts) if (n < best) { best = n; target = col; }
      }
      this.replaceInCell(x, y, target, c);
      this.px[idx] = c;
    }
    replaceInCell(x, y, from, to) {
      const x0 = x - x % this.cw, y0 = y - y % this.ch;
      for (let j = 0; j < this.ch; j++) {
        let i = (y0 + j) * this.w + x0;
        for (let k = 0; k < this.cw; k++, i++) if (this.px[i] === from) this.px[i] = to;
      }
    }
    // Troca a cor de fundo global: pixels de fundo passam a usar a nova cor
    setBackground(c) {
      if (this.mode !== 'mc') { this.bg = c; return; }
      const old = this.bg;
      if (old === c) return;
      for (let i = 0; i < this.px.length; i++) if (this.px[i] === old) this.px[i] = c;
      this.bg = c;
    }
    // Quantos blocos estão no limite de cores (útil para diagnóstico)
    fullCells() {
      const out = [];
      for (let cy = 0; cy < 25; cy++) for (let cx = 0; cx < 40; cx++)
        if (this.cellCounts(cx * this.cw, cy * 8).size >= this.limit) out.push(cy * 40 + cx);
      return out;
    }

    // RGBA 320x200 (MC com pixels duplos)
    toRGBA(pal, out) {
      const rgb = Array.isArray(pal[0]) ? pal : paletteRgb(pal);
      out = out || new Uint8ClampedArray(320 * 200 * 4);
      const sx = this.mode === 'mc' ? 2 : 1;
      let o = 0;
      for (let y = 0; y < 200; y++) for (let x = 0; x < 320; x++) {
        const c = rgb[this.px[y * this.w + ((x / sx) | 0)]];
        out[o++] = c[0]; out[o++] = c[1]; out[o++] = c[2]; out[o++] = 255;
      }
      return out;
    }

    // ---------------------------------------------- Codificação em bytes C64
    encode() {
      const bitmap = new Uint8Array(8000), screen = new Uint8Array(1000), color = new Uint8Array(1000);
      for (let cy = 0; cy < 25; cy++) for (let cx = 0; cx < 40; cx++) {
        const ci = cy * 40 + cx, x0 = cx * this.cw, y0 = cy * 8;
        // ordena as cores locais por frequência (estável e determinístico)
        const counts = [...this.cellCounts(x0, y0).entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0]);
        if (this.mode === 'mc') {
          const s = counts.map(e => e[0]);
          const c1 = s[0] ?? 0, c2 = s[1] ?? 0, c3 = s[2] ?? 0;
          screen[ci] = (c1 << 4) | c2; color[ci] = c3;
          for (let j = 0; j < 8; j++) {
            let b = 0;
            for (let k = 0; k < 4; k++) {
              const p = this.px[(y0 + j) * this.w + x0 + k];
              const v = p === this.bg ? 0 : p === c1 ? 1 : p === c2 ? 2 : 3;
              b |= v << (6 - 2 * k);
            }
            bitmap[ci * 8 + j] = b;
          }
        } else {
          const s = counts.map(e => e[0]);
          // "papel" = cor mais frequente (bit 0), "tinta" = outra (bit 1)
          const paper = s[0] ?? 0, ink = s[1] ?? (paper === 0 ? 1 : 0);
          screen[ci] = (ink << 4) | paper;
          for (let j = 0; j < 8; j++) {
            let b = 0;
            for (let k = 0; k < 8; k++) if (this.px[(y0 + j) * this.w + x0 + k] === ink) b |= 0x80 >> k;
            bitmap[ci * 8 + j] = b;
          }
        }
      }
      return { bitmap, screen, color, bg: this.bg & 15, border: this.border & 15 };
    }
    static decode(mode, bitmap, screen, color, bg, border) {
      const im = new C64Image(mode);
      im.bg = bg & 15; im.border = (border || 0) & 15;
      for (let cy = 0; cy < 25; cy++) for (let cx = 0; cx < 40; cx++) {
        const ci = cy * 40 + cx, sc = screen[ci];
        for (let j = 0; j < 8; j++) {
          const b = bitmap[ci * 8 + j], y = cy * 8 + j;
          if (mode === 'mc') {
            for (let k = 0; k < 4; k++) {
              const v = (b >> (6 - 2 * k)) & 3;
              im.px[y * 160 + cx * 4 + k] = v === 0 ? im.bg : v === 1 ? sc >> 4 : v === 2 ? sc & 15 : color[ci] & 15;
            }
          } else {
            for (let k = 0; k < 8; k++)
              im.px[y * 320 + cx * 8 + k] = (b & (0x80 >> k)) ? sc >> 4 : sc & 15;
          }
        }
      }
      return im;
    }
  }

  // ------------------------------------------------------------------ Formatos
  // Koala Painter: $6000, 8000 bitmap + 1000 screen + 1000 color + 1 fundo = 10003 bytes
  function toKoala(im) {
    if (im.mode !== 'mc') throw new Error('Koala só existe para multicolor.');
    const e = im.encode(), out = new Uint8Array(10003);
    out[0] = 0x00; out[1] = 0x60;
    out.set(e.bitmap, 2); out.set(e.screen, 8002); out.set(e.color, 9002); out[10002] = e.bg;
    return out;
  }
  function fromKoala(bytes) {
    let off;
    if (bytes.length >= 10003 && bytes.length <= 10010) off = 2;
    else if (bytes.length === 10001) off = 0;
    else throw new Error('Tamanho inválido para Koala (' + bytes.length + ' bytes; esperado 10003).');
    return C64Image.decode('mc', bytes.subarray(off, off + 8000), bytes.subarray(off + 8000, off + 9000),
      bytes.subarray(off + 9000, off + 10000), bytes[off + 10000], 0);
  }
  // OCP Art Studio (hires): $2000, 8000 bitmap + 1000 screen + borda + 6 = 9009 bytes
  function toArtStudio(im) {
    if (im.mode !== 'hires') throw new Error('Art Studio é formato hi-res.');
    const e = im.encode(), out = new Uint8Array(9009);
    out[0] = 0x00; out[1] = 0x20;
    out.set(e.bitmap, 2); out.set(e.screen, 8002); out[9002] = e.border;
    return out;
  }
  function fromArtStudio(bytes) {
    let off = 2;
    if (bytes.length === 9007 || bytes.length === 9000) off = 0;
    if (bytes.length < off + 9000) throw new Error('Tamanho inválido para Art Studio (' + bytes.length + ' bytes).');
    const border = bytes.length > off + 9000 ? bytes[off + 9000] : 0;
    return C64Image.decode('hires', bytes.subarray(off, off + 8000), bytes.subarray(off + 8000, off + 9000), null, 0, border);
  }
  // Detecção por tamanho / extensão
  function fromC64File(name, bytes) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    if (['koa','kla','koala'].includes(ext) || (bytes.length >= 10001 && bytes.length <= 10010)) return fromKoala(bytes);
    if (['art','aas','hpi','ocp'].includes(ext) || (bytes.length >= 9000 && bytes.length <= 9010)) return fromArtStudio(bytes);
    throw new Error('Formato não reconhecido: ' + name);
  }

  // ----------------------------------------------- Importação exata de PNG
  // Se o PNG já é uma tela C64 (cores exatas de uma paleta conhecida, 320x200
  // ou múltiplo inteiro, ou 384x272 com borda), importa sem perdas.
  function tryExactImport(rgba, w, h) {
    let crop = null;
    for (let s = 1; s <= 4; s++) {
      if (w === 320 * s && h === 200 * s) crop = { x: 0, y: 0, s };
      if (w === 384 * s && h === 272 * s) crop = { x: 32 * s, y: 35 * s, s };
    }
    if (!crop) return null;
    // mapeia cada pixel para (paleta, índice) exato
    const pals = Object.keys(PALETTES).map(n => ({ n, rgb: paletteRgb(n) }));
    let chosen = null;
    const idx = new Uint8Array(320 * 200);
    for (const p of pals) {
      let ok = true;
      for (let y = 0; y < 200 && ok; y++) for (let x = 0; x < 320; x++) {
        const sx = crop.x + x * crop.s, sy = crop.y + y * crop.s;
        const o = (sy * w + sx) * 4;
        const r = rgba[o], g = rgba[o + 1], b = rgba[o + 2];
        // verifica bloco uniforme quando escalado
        if (crop.s > 1) {
          const o2 = ((sy + crop.s - 1) * w + sx + crop.s - 1) * 4;
          if (Math.abs(rgba[o2] - r) > 6 || Math.abs(rgba[o2 + 1] - g) > 6 || Math.abs(rgba[o2 + 2] - b) > 6) { ok = false; break; }
        }
        let found = -1;
        for (let c = 0; c < 16; c++) {
          const q = p.rgb[c];
          if (Math.abs(q[0] - r) <= 6 && Math.abs(q[1] - g) <= 6 && Math.abs(q[2] - b) <= 6) { found = c; break; }
        }
        if (found < 0) { ok = false; break; }
        idx[y * 320 + x] = found;
      }
      if (ok) { chosen = p.n; break; }
    }
    if (!chosen) return null;
    // borda
    let border = 0;
    if (crop.x > 0) {
      const r = rgba[0], g = rgba[1], b = rgba[2], prgb = paletteRgb(chosen);
      for (let c = 0; c < 16; c++) if (Math.abs(prgb[c][0] - r) <= 6 && Math.abs(prgb[c][1] - g) <= 6 && Math.abs(prgb[c][2] - b) <= 6) border = c;
    }
    // multicolor? (pares horizontais iguais)
    let isMC = true;
    for (let i = 0; i < idx.length; i += 2) if (idx[i] !== idx[i + 1]) { isMC = false; break; }
    if (isMC) {
      const im = new C64Image('mc');
      for (let y = 0; y < 200; y++) for (let x = 0; x < 160; x++) im.px[y * 160 + x] = idx[y * 320 + x * 2];
      // encontra um fundo que torne todos os blocos válidos (prefere o mais frequente)
      const freq = new Array(16).fill(0); im.px.forEach(c => freq[c]++);
      const order = [...Array(16).keys()].sort((a, b) => freq[b] - freq[a]);
      for (const bg of order) {
        let valid = true;
        for (let cy = 0; cy < 25 && valid; cy++) for (let cx = 0; cx < 40; cx++) {
          const set = new Set();
          for (let j = 0; j < 8; j++) for (let k = 0; k < 4; k++) {
            const c = im.px[(cy * 8 + j) * 160 + cx * 4 + k]; if (c !== bg) set.add(c);
          }
          if (set.size > 3) { valid = false; break; }
        }
        if (valid) { im.bg = bg; im.border = border; return { image: im, palette: chosen }; }
      }
    }
    // hires?
    const im = new C64Image('hires');
    im.px.set(idx); im.border = border;
    for (let ci = 0; ci < 1000; ci++) {
      if (im.cellCounts((ci % 40) * 8, ((ci / 40) | 0) * 8).size > 2) return { image: null, palette: chosen, indices: idx, reason: 'cores por bloco excedem o limite' };
    }
    return { image: im, palette: chosen };
  }

  // ------------------------------------------------------------- Conversor
  // src: RGBA já redimensionado para (mc ? 160 : 320) x 200
  // opts: { mode, palette, dither: 'none'|'fs'|'bayer4'|'bayer8', strength 0..1, bg: -1 auto | 0..15,
  //         colorMetric }
  const BAYER4 = [0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5].map(v => (v + 0.5) / 16 - 0.5);
  const BAYER8 = (() => {
    const m = [], b = [[0,2],[3,1]];
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      let v = 0;
      for (let bit = 0; bit < 3; bit++) {
        const xi = (x >> bit) & 1, yi = (y >> bit) & 1;
        v += b[yi][xi] << (2 * (2 - bit));
      }
      m.push((v + 0.5) / 64 - 0.5);
    }
    return m;
  })();

  function combos(n, k, from) {
    const out = [], cur = [];
    (function rec(start) {
      if (cur.length === k) { out.push(cur.slice()); return; }
      for (let i = start; i < n; i++) { cur.push(from[i]); rec(i + 1); cur.pop(); }
    })(0);
    return out;
  }

  function convert(src, opts) {
    const mode = opts.mode === 'hires' ? 'hires' : 'mc';
    const W = mode === 'mc' ? 160 : 320, H = 200, CW = mode === 'mc' ? 4 : 8, N = CW * 8;
    const pal = paletteRgb(opts.palette || 'colodore');
    const enabled = opts.enabled || [...Array(16).keys()]; // cores permitidas
    const strength = opts.strength == null ? 1 : opts.strength;

    // distâncias pixel x cor
    const D = new Float32Array(W * H * 16);
    for (let i = 0; i < W * H; i++) {
      const r = src[i * 4], g = src[i * 4 + 1], b = src[i * 4 + 2];
      for (let c = 0; c < 16; c++) D[i * 16 + c] = enabled.includes(c) ? dist2(r, g, b, pal[c][0], pal[c][1], pal[c][2]) : 1e12;
    }
    const cellPix = (cx, cy) => { const a = []; for (let j = 0; j < 8; j++) for (let k = 0; k < CW; k++) a.push((cy * 8 + j) * W + cx * CW + k); return a; };
    const cells = []; for (let cy = 0; cy < 25; cy++) for (let cx = 0; cx < 40; cx++) cells.push(cellPix(cx, cy));

    // Com pontilhamento, a escolha das cores de cada bloco considera também as
    // misturas entre pares de cores (25/50/75 %), com uma penalidade que cresce
    // com a distância entre as duas cores (misturas muito contrastantes = ruído).
    const dither = opts.dither || 'none';
    const useMix = dither !== 'none' && strength > 0;
    const penK = 0.1 + (1 - strength) * 0.9;
    const SEL_RATIOS = [0.25, 0.5, 0.75];
    const PAIR = new Float32Array(256);
    for (let a = 0; a < 16; a++) for (let b = 0; b < 16; b++) PAIR[a * 16 + b] = dist2(pal[a][0], pal[a][1], pal[a][2], pal[b][0], pal[b][1], pal[b][2]);

    function bestForCell(pix, fixed, k) {
      // votos: cor mais próxima (1) e segunda mais próxima (0.5)
      const score = new Float64Array(16);
      for (const p of pix) {
        let b1 = 1e18, c1 = 0, b2 = 1e18, c2 = 0;
        for (const c of enabled) {
          const d = D[p * 16 + c];
          if (d < b1) { b2 = b1; c2 = c1; b1 = d; c1 = c; } else if (d < b2) { b2 = d; c2 = c; }
        }
        score[c1] += 1; if (useMix) score[c2] += 0.5;
      }
      let cand = enabled.filter(c => c !== fixed && score[c] > 0).sort((a, b) => score[b] - score[a]);
      if (!cand.length) cand = enabled.filter(c => c !== fixed).slice(0, 1);
      cand = cand.slice(0, 7);
      const U = fixed >= 0 ? cand.concat([fixed]) : cand.slice();
      // entradas: cores puras + misturas
      const ent = []; // {mask, r,g,b, pen}
      for (const a of U) ent.push({ mask: 1 << a, c: pal[a], pen: 0 });
      if (useMix) for (let i = 0; i < U.length; i++) for (let j = i + 1; j < U.length; j++) {
        const a = U[i], b = U[j], pa = pal[a], pb = pal[b];
        for (const r of SEL_RATIOS) ent.push({ mask: (1 << a) | (1 << b),
          c: [pa[0] + (pb[0] - pa[0]) * r, pa[1] + (pb[1] - pa[1]) * r, pa[2] + (pb[2] - pa[2]) * r],
          pen: penK * PAIR[a * 16 + b] * r * (1 - r) });
      }
      const NE = ent.length, E = new Float32Array(pix.length * NE);
      pix.forEach((p, pi) => {
        const r = src[p * 4], g = src[p * 4 + 1], b = src[p * 4 + 2];
        for (let e = 0; e < NE; e++) { const q = ent[e].c; E[pi * NE + e] = dist2(r, g, b, q[0], q[1], q[2]) + ent[e].pen; }
      });
      const cs = combos(cand.length, Math.min(k, cand.length), cand);
      let bestErr = Infinity, bestSet = cs[0] || [];
      for (const set of cs) {
        let M = fixed >= 0 ? 1 << fixed : 0; for (const c of set) M |= 1 << c;
        const valid = []; for (let e = 0; e < NE; e++) if ((ent[e].mask & ~M) === 0) valid.push(e);
        let err = 0;
        for (let pi = 0; pi < pix.length; pi++) {
          let m = Infinity; const o = pi * NE;
          for (let v = 0; v < valid.length; v++) { const d = E[o + valid[v]]; if (d < m) m = d; }
          err += m; if (err >= bestErr) break;
        }
        if (err < bestErr) { bestErr = err; bestSet = set; }
      }
      return { set: bestSet, err: bestErr };
    }

    let bg = -1, cellSets;
    if (mode === 'mc') {
      let candidates;
      if (opts.bg >= 0) candidates = [opts.bg];
      else {
        const freq = new Array(16).fill(0);
        for (let i = 0; i < W * H; i++) {
          let best = 1e18, bc = 0;
          for (const c of enabled) { const d = D[i * 16 + c]; if (d < best) { best = d; bc = c; } }
          freq[bc]++;
        }
        candidates = [...enabled].sort((a, b) => freq[b] - freq[a]).slice(0, opts.fast ? 1 : 3);
      }
      let bestTotal = Infinity;
      for (const cbg of candidates) {
        let total = 0; const sets = [];
        for (const pix of cells) { const r = bestForCell(pix, cbg, 3); total += r.err; sets.push(r.set); if (total > bestTotal) break; }
        if (total < bestTotal) { bestTotal = total; bg = cbg; cellSets = sets; }
      }
    } else {
      cellSets = cells.map(pix => bestForCell(pix, -1, 2).set);
    }

    // Renderiza com pontilhamento restrito às cores de cada bloco
    const im = new C64Image(mode);
    im.bg = bg >= 0 ? bg : 0;
    const allowed = new Array(W * H);
    cells.forEach((pix, ci) => {
      const set = cellSets[ci].slice(); if (mode === 'mc') set.push(bg);
      if (!set.length) set.push(0);
      for (const p of pix) allowed[p] = set;
    });
    const nearest = (p, r, g, b) => {
      const set = allowed[p]; let best = Infinity, bc = set[0];
      for (const c of set) { const q = pal[c]; const d = dist2(r, g, b, q[0], q[1], q[2]); if (d < best) { best = d; bc = c; } }
      return bc;
    };
    if (dither === 'fs' || dither === 'atkinson') {
      const buf = new Float32Array(W * H * 3);
      for (let i = 0; i < W * H; i++) { buf[i * 3] = src[i * 4]; buf[i * 3 + 1] = src[i * 4 + 1]; buf[i * 3 + 2] = src[i * 4 + 2]; }
      const kernel = dither === 'fs'
        ? [[1, 0, 7 / 16], [-1, 1, 3 / 16], [0, 1, 5 / 16], [1, 1, 1 / 16]]
        : [[1, 0, 1 / 8], [2, 0, 1 / 8], [-1, 1, 1 / 8], [0, 1, 1 / 8], [1, 1, 1 / 8], [0, 2, 1 / 8]];
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x;
        const r = Math.max(0, Math.min(255, buf[i * 3])), g = Math.max(0, Math.min(255, buf[i * 3 + 1])), b = Math.max(0, Math.min(255, buf[i * 3 + 2]));
        const c = nearest(i, r, g, b); im.px[i] = c;
        const er = (r - pal[c][0]) * strength, eg = (g - pal[c][1]) * strength, eb = (b - pal[c][2]) * strength;
        for (const [dx, dy, w] of kernel) {
          const nx = x + dx, ny = y + dy; if (nx < 0 || nx >= W || ny >= H) continue;
          const j = (ny * W + nx) * 3; buf[j] += er * w; buf[j + 1] += eg * w; buf[j + 2] += eb * w;
        }
      }
    } else if ((dither === 'bayer4' || dither === 'bayer8') && useMix) {
      // Pontilhamento ordenado por pares (estilo Yliluoma): para cada pixel acha a
      // melhor mistura a/b com proporção r e escolhe a ou b pelo limiar Bayer.
      const M = dither === 'bayer4' ? BAYER4 : BAYER8, S = dither === 'bayer4' ? 4 : 8;
      const LEVELS = S * S;
      for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
        const i = y * W + x, set = allowed[i];
        const r0 = src[i * 4], g0 = src[i * 4 + 1], b0 = src[i * 4 + 2];
        let best = Infinity, ca = set[0], cb = set[0], ratio = 0;
        for (let u = 0; u < set.length; u++) for (let v = u; v < set.length; v++) {
          const a = set[u], b = set[v], pa = pal[a], pb = pal[b];
          if (a === b) {
            const d = dist2(r0, g0, b0, pa[0], pa[1], pa[2]);
            if (d < best) { best = d; ca = a; cb = a; ratio = 0; }
            continue;
          }
          const pen = penK * PAIR[a * 16 + b];
          for (let l = 1; l < LEVELS; l++) {
            const r = l / LEVELS;
            const d = dist2(r0, g0, b0, pa[0] + (pb[0] - pa[0]) * r, pa[1] + (pb[1] - pa[1]) * r, pa[2] + (pb[2] - pa[2]) * r) + pen * r * (1 - r);
            if (d < best) { best = d; ca = a; cb = b; ratio = r; }
          }
        }
        const t = M[(y % S) * S + (x % S)] + 0.5;
        im.px[i] = t < ratio ? cb : ca;
      }
    } else {
      for (let i = 0; i < W * H; i++) im.px[i] = nearest(i, src[i * 4], src[i * 4 + 1], src[i * 4 + 2]);
    }
    return im;
  }

  // Ajustes de imagem (brilho -100..100, contraste -100..100, saturação 0..200 %)
  function adjust(rgba, o) {
    const out = new Uint8ClampedArray(rgba.length);
    const br = (o.brightness || 0) * 2.55, ct = (o.contrast || 0);
    const f = (259 * (ct + 255)) / (255 * (259 - ct));
    const sat = (o.saturation == null ? 100 : o.saturation) / 100;
    const gamma = o.gamma || 1;
    for (let i = 0; i < rgba.length; i += 4) {
      let r = rgba[i], g = rgba[i + 1], b = rgba[i + 2];
      if (gamma !== 1) { r = 255 * Math.pow(r / 255, 1 / gamma); g = 255 * Math.pow(g / 255, 1 / gamma); b = 255 * Math.pow(b / 255, 1 / gamma); }
      r = f * (r - 128) + 128 + br; g = f * (g - 128) + 128 + br; b = f * (b - 128) + 128 + br;
      const l = 0.299 * r + 0.587 * g + 0.114 * b;
      out[i] = l + (r - l) * sat; out[i + 1] = l + (g - l) * sat; out[i + 2] = l + (b - l) * sat; out[i + 3] = 255;
    }
    return out;
  }

  // ----------------------------------------------------------- Geometria
  function linePoints(x0, y0, x1, y1, cb) {
    const dx = Math.abs(x1 - x0), dy = -Math.abs(y1 - y0), sx = x0 < x1 ? 1 : -1, sy = y0 < y1 ? 1 : -1;
    let err = dx + dy;
    for (;;) {
      cb(x0, y0);
      if (x0 === x1 && y0 === y1) break;
      const e2 = 2 * err;
      if (e2 >= dy) { err += dy; x0 += sx; }
      if (e2 <= dx) { err += dx; y0 += sy; }
    }
  }
  function ellipsePoints(x0, y0, x1, y1, filled, cb) {
    if (x0 > x1) [x0, x1] = [x1, x0];
    if (y0 > y1) [y0, y1] = [y1, y0];
    const cx = (x0 + x1 + 1) / 2, cy = (y0 + y1 + 1) / 2, rx = (x1 - x0 + 1) / 2, ry = (y1 - y0 + 1) / 2;
    const inside = (x, y) => {
      if (x < x0 || x > x1 || y < y0 || y > y1) return false;
      const a = (x + 0.5 - cx) / rx, b = (y + 0.5 - cy) / ry; return a * a + b * b <= 1.0001;
    };
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      if (!inside(x, y)) continue;
      if (filled || !inside(x - 1, y) || !inside(x + 1, y) || !inside(x, y - 1) || !inside(x, y + 1)) cb(x, y);
    }
  }
  function floodRegion(im, x, y) {
    const target = im.get(x, y), seen = new Uint8Array(im.w * im.h), out = [], stack = [y * im.w + x];
    seen[stack[0]] = 1;
    while (stack.length) {
      const i = stack.pop(); out.push(i);
      const px = i % im.w, py = (i / im.w) | 0;
      const nb = [];
      if (px > 0) nb.push(i - 1); if (px < im.w - 1) nb.push(i + 1);
      if (py > 0) nb.push(i - im.w); if (py < im.h - 1) nb.push(i + im.w);
      for (const n of nb) if (!seen[n] && im.px[n] === target) { seen[n] = 1; stack.push(n); }
    }
    return out;
  }

  const api = { PALETTES, PALETTE_NAMES, COLOR_NAMES, paletteRgb, hexToRgb, dist2, C64Image,
    toKoala, fromKoala, toArtStudio, fromArtStudio, fromC64File, tryExactImport, convert, adjust,
    linePoints, ellipsePoints, floodRegion };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else root.C64 = api;
})(typeof window !== 'undefined' ? window : globalThis);
