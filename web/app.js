/* C64 Paint — interface do editor */
(function () {
  'use strict';
  const C = window.C64;
  const $ = s => document.querySelector(s);
  const $$ = s => [...document.querySelectorAll(s)];

  // ------------------------------------------------------------- Estado
  const view = $('#view'), vctx = view.getContext('2d');
  const base = document.createElement('canvas'); base.width = 320; base.height = 200;
  const bctx = base.getContext('2d');
  const baseData = bctx.createImageData(320, 200);

  const S = {
    tool: 'pencil', primary: 1, secondary: 6, zoom: 3, grid: false, cellGrid: true, highlight: false,
    palette: 'colodore', size: 1, clash: 'least', transparent: true, dirty: false, name: 'sem_titulo',
  };
  try { Object.assign(S, JSON.parse(localStorage.getItem('c64paint.prefs') || '{}')); } catch (e) {}
  S.dirty = false; S.name = 'sem_titulo'; if (S.tool === 'stamp') S.tool = 'pencil';
  function savePrefs() {
    try { localStorage.setItem('c64paint.prefs', JSON.stringify({ zoom: S.zoom, grid: S.grid, cellGrid: S.cellGrid, highlight: S.highlight, palette: S.palette, clash: S.clash, transparent: S.transparent, size: S.size, tool: S.tool })); } catch (e) {}
  }

  let img = new C.C64Image('mc', 6); img.bg = 6; img.border = 14; img.clashMode = S.clash;
  let pal = C.paletteRgb(S.palette);
  let undoStack = [], redoStack = [];
  let selection = null, clipboard = null, stamp = null, hover = null, drag = null;

  const native = !!(window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.saveFile);
  const hex = c => '#' + pal[c].map(v => v.toString(16).padStart(2, '0')).join('');
  const eraseColor = () => img.mode === 'mc' ? img.bg : S.secondary;
  const pxScale = () => img.mode === 'mc' ? 2 : 1;

  // -------------------------------------------------------- Desfazer
  const snapshot = () => ({ mode: img.mode, px: img.px.slice(), bg: img.bg, border: img.border, name: S.name });
  function pushUndo() { undoStack.push(snapshot()); if (undoStack.length > 150) undoStack.shift(); redoStack = []; markDirty(); }
  function restore(s) {
    img = new C.C64Image(s.mode); img.px.set(s.px); img.bg = s.bg; img.border = s.border; img.clashMode = S.clash;
    S.name = s.name; selection = null; refreshAll();
  }
  function undo() { if (!undoStack.length) return notify('Nada para desfazer'); redoStack.push(snapshot()); restore(undoStack.pop()); markDirty(); }
  function redo() { if (!redoStack.length) return notify('Nada para refazer'); undoStack.push(snapshot()); restore(redoStack.pop()); markDirty(); }
  function markDirty() { S.dirty = true; updateTitle(); }
  function updateTitle() { document.title = S.name + (S.dirty ? ' •' : '') + ' — C64 Paint'; }

  // ------------------------------------------------------------ Render
  let pending = false;
  function requestRender() { if (!pending) { pending = true; requestAnimationFrame(() => { pending = false; render(); }); } }
  function render() {
    img.toRGBA(pal, baseData.data); bctx.putImageData(baseData, 0, 0);
    const z = S.zoom, dpr = window.devicePixelRatio || 1, W = 320 * z, H = 200 * z;
    if (view.width !== Math.round(W * dpr) || view.height !== Math.round(H * dpr)) {
      view.width = Math.round(W * dpr); view.height = Math.round(H * dpr);
      view.style.width = W + 'px'; view.style.height = H + 'px';
    }
    vctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    vctx.imageSmoothingEnabled = false;
    vctx.drawImage(base, 0, 0, W, H);
    const sx = pxScale(), pw = z * sx, line = 1 / dpr;

    if (S.highlight) {
      vctx.fillStyle = 'rgba(255,40,90,.30)';
      for (const ci of img.fullCells()) vctx.fillRect((ci % 40) * 8 * z, ((ci / 40) | 0) * 8 * z, 8 * z, 8 * z);
    }
    if (S.grid && pw >= 4) {
      vctx.fillStyle = 'rgba(0,0,0,.28)';
      for (let x = 1; x < img.w; x++) vctx.fillRect(x * pw, 0, line, H);
      for (let y = 1; y < 200; y++) vctx.fillRect(0, y * z, W, line);
    }
    if (S.cellGrid && z >= 2) {
      vctx.fillStyle = 'rgba(255,255,255,.22)';
      for (let x = 1; x < 40; x++) vctx.fillRect(x * 8 * z, 0, line, H);
      for (let y = 1; y < 25; y++) vctx.fillRect(0, y * 8 * z, W, line);
    }
    if (selection) {
      vctx.save(); vctx.lineWidth = 1; vctx.setLineDash([4, 3]);
      const r = [selection.x * pw + .5, selection.y * z + .5, selection.w * pw - 1, selection.h * z - 1];
      vctx.strokeStyle = '#000'; vctx.strokeRect(...r);
      vctx.lineDashOffset = 3.5; vctx.strokeStyle = '#fff'; vctx.strokeRect(...r);
      vctx.restore();
    }
    if (hover && S.tool === 'stamp' && stamp) {
      const ox = hover.x - (stamp.w >> 1), oy = hover.y - (stamp.h >> 1);
      vctx.globalAlpha = .85;
      for (let j = 0; j < stamp.h; j++) for (let i = 0; i < stamp.w; i++) {
        const c = stamp.data[j * stamp.w + i];
        if (S.transparent && c === S.secondary) continue;
        vctx.fillStyle = hex(c); vctx.fillRect((ox + i) * pw, (oy + j) * z, pw, z);
      }
      vctx.globalAlpha = 1;
      vctx.strokeStyle = 'rgba(255,255,255,.7)'; vctx.lineWidth = 1;
      vctx.strokeRect(ox * pw + .5, oy * z + .5, stamp.w * pw - 1, stamp.h * z - 1);
    } else if (hover && !drag && ['pencil', 'eraser'].includes(S.tool)) {
      const o = (S.size - 1) >> 1;
      vctx.strokeStyle = 'rgba(255,255,255,.75)'; vctx.lineWidth = 1;
      vctx.strokeRect((hover.x - o) * pw + .5, (hover.y - o) * z + .5, S.size * pw - 1, S.size * z - 1);
    }
    $('#border').style.background = hex(img.border);
  }

  // ------------------------------------------------------------ Desenho
  function plot(x, y, c) {
    const s = S.size, o = (s - 1) >> 1;
    if (s === 1) return img.set(x, y, c);
    for (let j = 0; j < s; j++) for (let i = 0; i < s; i++) img.set(x - o + i, y - o + j, c);
  }
  function constrain(x0, y0, x1, y1, tool) {
    const dx = x1 - x0, dy = y1 - y0, sx = pxScale();
    if (tool === 'line') {
      const adx = Math.abs(dx) * sx, ady = Math.abs(dy);
      if (adx > 2 * ady) return [x1, y0];
      if (ady > 2 * adx) return [x0, y1];
      const d = Math.max(adx, ady);
      return [x0 + Math.sign(dx) * Math.round(d / sx), y0 + Math.sign(dy) * d];
    }
    const d = Math.max(Math.abs(dx) * sx, Math.abs(dy));
    return [x0 + (Math.sign(dx) || 1) * Math.round(d / sx), y0 + (Math.sign(dy) || 1) * d];
  }
  function drawShape(p, shift) {
    const { x0, y0, color: c, tool } = drag;
    let [x1, y1] = shift ? constrain(x0, y0, p.x, p.y, tool) : [p.x, p.y];
    img.px.set(drag.snap);
    if (tool === 'line') C.linePoints(x0, y0, x1, y1, (x, y) => plot(x, y, c));
    else if (tool === 'rect') {
      C.linePoints(x0, y0, x1, y0, (x, y) => plot(x, y, c)); C.linePoints(x1, y0, x1, y1, (x, y) => plot(x, y, c));
      C.linePoints(x1, y1, x0, y1, (x, y) => plot(x, y, c)); C.linePoints(x0, y1, x0, y0, (x, y) => plot(x, y, c));
    } else if (tool === 'frect') {
      for (let y = Math.min(y0, y1); y <= Math.max(y0, y1); y++)
        for (let x = Math.min(x0, x1); x <= Math.max(x0, x1); x++) img.set(x, y, c);
    } else if (tool === 'ellipse') C.ellipsePoints(x0, y0, x1, y1, false, (x, y) => plot(x, y, c));
    else if (tool === 'fellipse') C.ellipsePoints(x0, y0, x1, y1, true, (x, y) => img.set(x, y, c));
    setPos(`${Math.abs(x1 - x0) + 1} × ${Math.abs(y1 - y0) + 1}`);
  }
  const inBounds = p => p.x >= 0 && p.y >= 0 && p.x < img.w && p.y < img.h;

  function evtPos(e) {
    const r = view.getBoundingClientRect();
    return { x: Math.floor((e.clientX - r.left) / S.zoom / pxScale()), y: Math.floor((e.clientY - r.top) / S.zoom) };
  }

  view.addEventListener('contextmenu', e => e.preventDefault());
  view.addEventListener('pointerdown', e => {
    if (e.button !== 0 && e.button !== 2) return;
    view.setPointerCapture(e.pointerId);
    const p = evtPos(e), btn = e.button;
    let color = btn === 2 ? S.secondary : S.primary;
    let tool = e.altKey ? 'picker' : S.tool;
    switch (tool) {
      case 'picker':
        if (!inBounds(p)) return;
        if (btn === 2) S.secondary = img.get(p.x, p.y); else S.primary = img.get(p.x, p.y);
        updatePalette(); return;
      case 'eraser': color = eraseColor(); // fallthrough
      case 'pencil':
        pushUndo(); drag = { tool, color, lastX: p.x, lastY: p.y }; plot(p.x, p.y, color); break;
      case 'line': case 'rect': case 'frect': case 'ellipse': case 'fellipse':
        pushUndo(); drag = { tool, color, x0: p.x, y0: p.y, snap: img.px.slice() }; drawShape(p, e.shiftKey); break;
      case 'fill': {
        if (!inBounds(p) || img.get(p.x, p.y) === color) return;
        pushUndo();
        for (const i of C.floodRegion(img, p.x, p.y)) img.set(i % img.w, (i / img.w) | 0, color);
        break;
      }
      case 'cellswap': {
        if (!inBounds(p)) return;
        const under = img.get(p.x, p.y);
        if (under === color) return;
        if (img.mode === 'mc' && under === img.bg) { notify('O fundo é global ($D021) — troque-o na seção “Fundo”.'); return; }
        pushUndo(); img.replaceInCell(p.x, p.y, under, color); break;
      }
      case 'select':
        drag = { tool, x0: p.x, y0: p.y }; setSelection(p.x, p.y, p.x, p.y); break;
      case 'stamp':
        if (!stamp) return; pushUndo(); stampAt(p); drag = { tool, lastX: p.x, lastY: p.y }; break;
    }
    requestRender(); updateCellInfo(p);
  });
  view.addEventListener('pointermove', e => {
    const p = evtPos(e); hover = p;
    if (drag) {
      if (drag.tool === 'pencil' || drag.tool === 'eraser') {
        C.linePoints(drag.lastX, drag.lastY, p.x, p.y, (x, y) => plot(x, y, drag.color));
        drag.lastX = p.x; drag.lastY = p.y;
      } else if (drag.tool === 'select') setSelection(drag.x0, drag.y0, p.x, p.y);
      else if (drag.tool === 'stamp') {
        // arrastar carimba em intervalos do tamanho do pincel
        if (Math.abs(p.x - drag.lastX) >= stamp.w || Math.abs(p.y - drag.lastY) >= stamp.h) { stampAt(p); drag.lastX = p.x; drag.lastY = p.y; }
      } else drawShape(p, e.shiftKey);
    }
    if (!drag || drag.tool !== 'select' && !drag.snap) setPos(inBounds(p) ? `x ${p.x}  y ${p.y}  ·  bloco ${(p.x / img.cw) | 0},${(p.y / 8) | 0}` : '—');
    updateCellInfo(p);
    requestRender();
  });
  const endDrag = () => { if (drag) { drag = null; updateCellInfo(hover); requestRender(); } };
  view.addEventListener('pointerup', endDrag);
  view.addEventListener('pointercancel', endDrag);
  view.addEventListener('pointerleave', () => { if (!drag) { hover = null; requestRender(); } });

  // ------------------------------------------------- Seleção / pincel
  function setSelection(x0, y0, x1, y1) {
    const xa = Math.max(0, Math.min(x0, x1)), xb = Math.min(img.w - 1, Math.max(x0, x1));
    const ya = Math.max(0, Math.min(y0, y1)), yb = Math.min(img.h - 1, Math.max(y0, y1));
    selection = xb >= xa && yb >= ya ? { x: xa, y: ya, w: xb - xa + 1, h: yb - ya + 1 } : null;
    if (selection) setPos(`seleção ${selection.w} × ${selection.h}`);
  }
  function copySel(cut) {
    if (!selection) return notify('Nada selecionado (ferramenta Seleção, S).');
    const { x, y, w, h } = selection, data = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) data[j * w + i] = img.get(x + i, y + j);
    clipboard = { w, h, data, mode: img.mode };
    if (cut) { pushUndo(); clearSel(true); }
    notify(cut ? 'Recortado' : 'Copiado' + ` (${w}×${h})`);
  }
  function clearSel(noUndo) {
    if (!selection) return;
    if (!noUndo) pushUndo();
    const { x, y, w, h } = selection, c = eraseColor();
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) img.set(x + i, y + j, c);
    requestRender();
  }
  function paste() {
    if (!clipboard) return notify('Área de transferência vazia');
    let { w, h, data, mode } = clipboard;
    if (mode !== img.mode) { // adapta largura entre modos
      const nw = mode === 'mc' ? w * 2 : Math.max(1, w >> 1), nd = new Uint8Array(nw * h);
      for (let j = 0; j < h; j++) for (let i = 0; i < nw; i++) nd[j * nw + i] = data[j * w + (mode === 'mc' ? i >> 1 : i * 2)];
      w = nw; data = nd;
    }
    stamp = { w, h, data: data.slice() };
    setTool('stamp'); notify('Clique para carimbar · X/Y espelham · Esc cancela');
  }
  function stampAt(p) {
    const ox = p.x - (stamp.w >> 1), oy = p.y - (stamp.h >> 1);
    for (let j = 0; j < stamp.h; j++) for (let i = 0; i < stamp.w; i++) {
      const c = stamp.data[j * stamp.w + i];
      if (S.transparent && c === S.secondary) continue;
      img.set(ox + i, oy + j, c);
    }
  }
  function flipStamp(horizontal) {
    const { w, h, data } = stamp, nd = new Uint8Array(w * h);
    for (let j = 0; j < h; j++) for (let i = 0; i < w; i++)
      nd[j * w + i] = horizontal ? data[j * w + (w - 1 - i)] : data[(h - 1 - j) * w + i];
    stamp.data = nd; requestRender();
  }

  // ------------------------------------------------------------ Paleta UI
  function buildRow(el, onPick, onRight) {
    el.innerHTML = '';
    const sws = [];
    for (let c = 0; c < 16; c++) {
      const d = document.createElement('div'); d.className = 'sw'; d.dataset.c = c;
      d.addEventListener('click', () => onPick(c));
      d.addEventListener('contextmenu', ev => { ev.preventDefault(); (onRight || onPick)(c); });
      d.addEventListener('mouseenter', () => { $('#colorName').textContent = `${c} — ${C.COLOR_NAMES[c]}  ${hex(c)}`; });
      el.appendChild(d); sws.push(d);
    }
    return sws;
  }
  const palSw = buildRow($('#palette'), c => { S.primary = c; updatePalette(); }, c => { S.secondary = c; updatePalette(); });
  const bgSw = buildRow($('#bgRow'), c => {
    if (img.mode !== 'mc' || c === img.bg) return;
    pushUndo(); const old = img.bg; img.setBackground(c);
    if (S.secondary === old) S.secondary = c;
    updatePalette(); requestRender(); notify(`Fundo: ${C.COLOR_NAMES[c]}`);
  });
  const borderSw = buildRow($('#borderRow'), c => { if (c === img.border) return; pushUndo(); img.border = c; updatePalette(); requestRender(); });

  function paintRow(sws, fn) { sws.forEach((d, c) => { d.style.background = hex(c); fn && fn(d, c); }); }
  function updatePalette() {
    paintRow(palSw, (d, c) => {
      d.classList.toggle('sel', c === S.primary); d.classList.toggle('sel2', c === S.secondary && c !== S.primary);
      d.innerHTML = c === S.primary ? '<span class="tag">P</span>' : c === S.secondary ? '<span class="tag">S</span>' : '';
    });
    paintRow(bgSw, (d, c) => d.classList.toggle('sel', c === img.bg));
    paintRow(borderSw, (d, c) => d.classList.toggle('sel', c === img.border));
    $('#swPrimary').style.background = hex(S.primary);
    $('#swSecondary').style.background = hex(S.secondary);
  }
  function updateCellInfo(p) {
    const el = $('#cellInfo'), sw = $('#cellSwatches');
    if (!p || !inBounds(p)) { el.textContent = '—'; sw.innerHTML = ''; return; }
    const cx = (p.x / img.cw) | 0, cy = (p.y / 8) | 0;
    const counts = [...img.cellCounts(p.x, p.y).entries()].sort((a, b) => b[1] - a[1]);
    el.textContent = `Bloco ${cx},${cy} (#${cy * 40 + cx}) — ${counts.length}/${img.limit} cores locais` + (img.mode === 'mc' ? ' + fundo' : '');
    let html = '';
    if (img.mode === 'mc') html += `<div class="sw" style="background:${hex(img.bg)}" title="Fundo">fundo</div>`;
    for (const [c, n] of counts) html += `<div class="sw" style="background:${hex(c)}" title="${C.COLOR_NAMES[c]}">${n}px</div>`;
    sw.innerHTML = html;
  }

  // ------------------------------------------------------------ Ferramentas
  function setTool(t) {
    if (t !== 'stamp') stamp = null;
    if (t !== 'select' && t !== 'stamp') selection = null;
    S.tool = t;
    $$('#tools [data-tool]').forEach(b => b.classList.toggle('active', b.dataset.tool === t || (t === 'stamp' && b.dataset.tool === 'select')));
    $('#stampSection').hidden = t !== 'stamp';
    savePrefs(); requestRender();
  }
  function setSize(n) { S.size = n; $$('#tools [data-size]').forEach(b => b.classList.toggle('active', +b.dataset.size === n)); savePrefs(); requestRender(); }
  function setZoom(z) { S.zoom = Math.max(1, Math.min(8, z)); $('#zoomLabel').textContent = S.zoom + '×'; savePrefs(); requestRender(); }
  $$('#tools [data-tool]').forEach(b => b.addEventListener('click', () => setTool(b.dataset.tool)));
  $$('#tools [data-size]').forEach(b => b.addEventListener('click', () => setSize(+b.dataset.size)));
  $('#swapColors').addEventListener('click', swapColors);
  function swapColors() { [S.primary, S.secondary] = [S.secondary, S.primary]; updatePalette(); requestRender(); }

  const bindChk = (id, key) => { const el = $(id); el.checked = S[key]; el.addEventListener('change', () => { S[key] = el.checked; el.blur(); savePrefs(); requestRender(); }); };
  bindChk('#optGrid', 'grid'); bindChk('#optCellGrid', 'cellGrid'); bindChk('#optHighlight', 'highlight'); bindChk('#optTransparent', 'transparent');
  $$('input[name=clash]').forEach(r => { r.checked = r.value === S.clash; r.addEventListener('change', () => { S.clash = r.value; img.clashMode = S.clash; r.blur(); savePrefs(); }); });

  const palSel = $('#paletteSel'), cvPal = $('#cvPalette');
  for (const [k, n] of Object.entries(C.PALETTE_NAMES)) { palSel.add(new Option('Paleta: ' + n, k)); cvPal.add(new Option(n, k)); }
  palSel.value = S.palette;
  palSel.addEventListener('change', () => { setPalette(palSel.value); palSel.blur(); });
  function setPalette(name) { S.palette = name; pal = C.paletteRgb(name); palSel.value = name; savePrefs(); updatePalette(); requestRender(); }

  function refreshAll() {
    const b = $('#modeBadge');
    b.textContent = img.mode === 'mc' ? 'MULTICOLOR 160×200' : 'HI-RES 320×200';
    b.classList.toggle('hires', img.mode === 'hires');
    $('#bgSection').style.display = img.mode === 'mc' ? '' : 'none';
    img.clashMode = S.clash;
    updatePalette(); updateTitle(); requestRender();
  }

  // ------------------------------------------------------------ Mensagens
  let msgTimer;
  function notify(t) { const el = $('#stMsg'); el.textContent = t; el.style.opacity = 1; clearTimeout(msgTimer); msgTimer = setTimeout(() => el.style.opacity = 0, 4000); }
  function setPos(t) { $('#stPos').textContent = t; }

  // ------------------------------------------------------------ Diálogos
  function ask(dlg) {
    dlg.returnValue = ''; dlg.showModal();
    return new Promise(r => dlg.addEventListener('close', () => r(dlg.returnValue), { once: true }));
  }
  let newColor = 6;
  const newSw = buildRow($('#newColorRow'), c => { newColor = c; paintRow(newSw, (d, k) => d.classList.toggle('sel', k === newColor)); });
  async function newImage() {
    paintRow(newSw, (d, k) => d.classList.toggle('sel', k === newColor));
    if (await ask($('#dlgNew')) !== 'ok') return;
    const mode = $('input[name=newMode]:checked').value;
    pushUndo();
    const ni = new C.C64Image(mode, newColor); ni.bg = newColor; ni.border = img.border;
    img = ni; S.name = 'sem_titulo'; selection = null; stamp = null; if (S.tool === 'stamp') setTool('pencil');
    if (mode === 'mc') S.secondary = newColor;
    refreshAll(); notify('Nova tela ' + (mode === 'mc' ? 'multicolor' : 'hi-res'));
  }

  // ------------------------------------------------------------ Arquivos
  function toB64(bytes) {
    let s = ''; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }
  function fromB64(b64) { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out; }
  function saveBytes(name, bytes) {
    if (native) { window.webkit.messageHandlers.saveFile.postMessage({ name, data: toB64(bytes) }); return; }
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([bytes], { type: 'application/octet-stream' }));
    a.download = name; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000); saved(name);
  }
  function saved(name) { S.dirty = false; if (/\.(koa|art)$/i.test(name)) S.name = name; updateTitle(); notify('Salvo: ' + name); }
  const baseName = () => S.name.replace(/\.[^.]+$/, '') || 'sem_titulo';

  function save() {
    try {
      if (img.mode === 'mc') saveBytes(baseName() + '.koa', C.toKoala(img));
      else saveBytes(baseName() + '.art', C.toArtStudio(img));
    } catch (e) { alert(e.message); }
  }
  async function exportPNG() {
    if (await ask($('#dlgExport')) !== 'ok') return;
    const s = +$('#expScale').value, withBorder = $('#expBorder').checked;
    const c = document.createElement('canvas');
    c.width = (withBorder ? 384 : 320) * s; c.height = (withBorder ? 272 : 200) * s;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    img.toRGBA(pal, baseData.data); bctx.putImageData(baseData, 0, 0);
    if (withBorder) { x.fillStyle = hex(img.border); x.fillRect(0, 0, c.width, c.height); }
    x.drawImage(base, withBorder ? 32 * s : 0, withBorder ? 35 * s : 0, 320 * s, 200 * s);
    c.toBlob(async b => saveBytes(baseName() + '.png', new Uint8Array(await b.arrayBuffer())), 'image/png');
  }

  function openDialog() {
    if (native && window.webkit.messageHandlers.openFile) window.webkit.messageHandlers.openFile.postMessage(1);
    else $('#fileInput').click();
  }
  $('#fileInput').addEventListener('change', async ev => {
    const f = ev.target.files[0]; ev.target.value = '';
    if (f) openFile(f.name, new Uint8Array(await f.arrayBuffer()));
  });
  const IMG_TYPES = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
  function decodeImage(bytes, type) {
    return new Promise((res, rej) => {
      const url = URL.createObjectURL(new Blob([bytes], { type })), im = new Image();
      im.onload = () => {
        const c = document.createElement('canvas'); c.width = im.naturalWidth; c.height = im.naturalHeight;
        c.getContext('2d', { willReadFrequently: true }).drawImage(im, 0, 0); URL.revokeObjectURL(url); res(c);
      };
      im.onerror = () => { URL.revokeObjectURL(url); rej(new Error('Não foi possível ler a imagem.')); };
      im.src = url;
    });
  }
  function loadImage(ni, name) {
    pushUndo(); img = ni; img.clashMode = S.clash; S.name = name; selection = null; stamp = null;
    if (S.tool === 'stamp') setTool('pencil');
    if (img.mode === 'mc') S.secondary = img.bg;
    S.dirty = false; refreshAll();
  }
  async function openFile(name, bytes) {
    const ext = (name.split('.').pop() || '').toLowerCase();
    try {
      if (IMG_TYPES[ext]) {
        const cv = await decodeImage(bytes, IMG_TYPES[ext]);
        if (ext !== 'jpg' && ext !== 'jpeg') {
          const d = cv.getContext('2d').getImageData(0, 0, cv.width, cv.height);
          const ex = C.tryExactImport(d.data, cv.width, cv.height);
          if (ex && ex.image) {
            loadImage(ex.image, name); setPalette(ex.palette);
            notify(`PNG importado sem perdas — ${ex.image.mode === 'mc' ? 'multicolor' : 'hi-res'}, paleta ${C.PALETTE_NAMES[ex.palette]}`);
            return;
          }
        }
        openConvert(cv, name);
        return;
      }
      loadImage(C.fromC64File(name, bytes), name);
      notify(`Aberto: ${name} (${img.mode === 'mc' ? 'Koala multicolor' : 'Art Studio hi-res'})`);
    } catch (e) { alert(e.message); }
  }

  // ------------------------------------------------------------ Conversor
  const CV = { src: null, name: '', enabled: new Set([...Array(16).keys()]), bg: 6, fitted: null, fitKey: '', result: null, timer: 0, seq: 0 };
  const cvBgSw = buildRow($('#cvBgRow'), c => { CV.bg = c; $('#cvBgAuto').checked = false; cvPaint(); scheduleConvert(); });
  const cvEnSw = buildRow($('#cvEnabled'), c => {
    if (CV.enabled.has(c)) { if (CV.enabled.size > 2) CV.enabled.delete(c); } else CV.enabled.add(c);
    cvPaint(); scheduleConvert();
  });
  function cvPaint() {
    const p = C.paletteRgb($('#cvPalette').value), hx = c => 'rgb(' + p[c].join(',') + ')';
    cvBgSw.forEach((d, c) => { d.style.background = hx(c); d.classList.toggle('sel', !$('#cvBgAuto').checked && c === CV.bg); });
    cvEnSw.forEach((d, c) => { d.style.background = hx(c); d.classList.toggle('off', !CV.enabled.has(c)); });
    $('#cvBgWrap').style.display = $('#cvMode').value === 'mc' ? '' : 'none';
  }
  function downscaleTo(src, w, h) {
    let cur = src;
    while (cur.width / 2 >= w && cur.height / 2 >= h) {
      const c = document.createElement('canvas'); c.width = Math.round(cur.width / 2); c.height = Math.round(cur.height / 2);
      const x = c.getContext('2d'); x.imageSmoothingQuality = 'high'; x.drawImage(cur, 0, 0, c.width, c.height); cur = c;
    }
    return cur;
  }
  function fitted() {
    const fit = $('#cvFit').value;
    if (CV.fitted && CV.fitKey === fit) return CV.fitted;
    const c = document.createElement('canvas'); c.width = 320; c.height = 200;
    const x = c.getContext('2d', { willReadFrequently: true }); x.fillStyle = '#000'; x.fillRect(0, 0, 320, 200);
    x.imageSmoothingEnabled = true; x.imageSmoothingQuality = 'high';
    const sw = CV.src.width, sh = CV.src.height;
    if (fit === 'stretch') x.drawImage(downscaleTo(CV.src, 320, 200), 0, 0, 320, 200);
    else {
      const s = fit === 'fit' ? Math.min(320 / sw, 200 / sh) : Math.max(320 / sw, 200 / sh);
      const dw = sw * s, dh = sh * s;
      x.drawImage(downscaleTo(CV.src, dw, dh), (320 - dw) / 2, (200 - dh) / 2, dw, dh);
    }
    CV.fitted = c; CV.fitKey = fit; return c;
  }
  function scheduleConvert(delay = 160) {
    clearTimeout(CV.timer); $('#cvBusy').textContent = 'Convertendo…';
    CV.timer = setTimeout(runConvert, delay);
  }
  function runConvert() {
    const t0 = performance.now(), seq = ++CV.seq;
    const f = fitted();
    $('#cvOrig').getContext('2d').drawImage(f, 0, 0);
    const mode = $('#cvMode').value;
    let data = C.adjust(f.getContext('2d').getImageData(0, 0, 320, 200).data, {
      brightness: +$('#cvBright').value, contrast: +$('#cvContrast').value, saturation: +$('#cvSat').value });
    if (mode === 'mc') { // média dos pares horizontais → 160×200
      const d2 = new Uint8ClampedArray(160 * 200 * 4);
      for (let i = 0; i < 160 * 200; i++) for (let k = 0; k < 4; k++) d2[i * 4 + k] = (data[i * 8 + k] + data[i * 8 + 4 + k]) / 2;
      data = d2;
    }
    const opts = {
      mode, palette: $('#cvPalette').value, dither: $('#cvDither').value, strength: +$('#cvStrength').value / 100,
      bg: $('#cvBgAuto').checked ? -1 : CV.bg, enabled: [...CV.enabled].sort((a, b) => a - b),
    };
    if (opts.bg >= 0 && !CV.enabled.has(opts.bg)) opts.enabled.push(opts.bg);
    const res = C.convert(data, opts);
    if (seq !== CV.seq) return;
    res.border = img.border; CV.result = res;
    if (mode === 'mc' && $('#cvBgAuto').checked) { CV.bg = res.bg; }
    const rc = $('#cvResult').getContext('2d'), id = rc.createImageData(320, 200);
    res.toRGBA(opts.palette, id.data); rc.putImageData(id, 0, 0);
    $('#cvInfo').textContent = `Resultado — ${mode === 'mc' ? 'multicolor, fundo ' + C.COLOR_NAMES[res.bg] : 'hi-res'}`;
    $('#cvBusy').textContent = `${Math.round(performance.now() - t0)} ms`;
    cvPaint();
  }
  ['#cvMode', '#cvFit', '#cvDither', '#cvPalette', '#cvBgAuto'].forEach(id => $(id).addEventListener('change', () => { cvPaint(); scheduleConvert(); }));
  [['#cvStrength', '#oStrength'], ['#cvBright', '#oBright'], ['#cvContrast', '#oContrast'], ['#cvSat', '#oSat']].forEach(([i, o]) =>
    $(i).addEventListener('input', () => { $(o).textContent = $(i).value; scheduleConvert(); }));

  async function openConvert(canvas, name, preset) {
    CV.src = canvas; CV.name = name; CV.fitted = null; CV.result = null;
    $('#cvMode').value = preset && preset.mode || img.mode;
    $('#cvPalette').value = S.palette;
    if (preset && preset.fit) $('#cvFit').value = preset.fit;
    if (preset && preset.dither) $('#cvDither').value = preset.dither;
    cvPaint(); scheduleConvert(30);
    if (await ask($('#dlgConvert')) !== 'ok') return;
    clearTimeout(CV.timer);
    if (!CV.result || CV.timer && $('#cvBusy').textContent === 'Convertendo…') runConvert();
    const ext = CV.result.mode === 'mc' ? '.koa' : '.art';
    loadImage(CV.result, name.replace(/\.[^.]+$/, '') + ext);
    S.dirty = true; updateTitle();
    if ($('#cvPalette').value !== S.palette) setPalette($('#cvPalette').value);
    notify('Imagem convertida — edite à vontade e salve com ⌘S');
  }
  function convertMode() {
    img.toRGBA(pal, baseData.data); bctx.putImageData(baseData, 0, 0);
    const c = document.createElement('canvas'); c.width = 320; c.height = 200; c.getContext('2d').drawImage(base, 0, 0);
    openConvert(c, S.name, { mode: img.mode === 'mc' ? 'hires' : 'mc', fit: 'stretch', dither: 'none' });
  }

  // ------------------------------------------------------------ Comandos
  const commands = {
    new: newImage, open: openDialog, save, export: exportPNG, undo, redo,
    copy: () => copySel(false), cut: () => copySel(true), paste,
    selectall: () => { setTool('select'); setSelection(0, 0, img.w - 1, img.h - 1); requestRender(); },
    zoomin: () => setZoom(S.zoom + 1), zoomout: () => setZoom(S.zoom - 1),
    grid: () => { S.grid = !S.grid; $('#optGrid').checked = S.grid; savePrefs(); requestRender(); },
    cellgrid: () => { S.cellGrid = !S.cellGrid; $('#optCellGrid').checked = S.cellGrid; savePrefs(); requestRender(); },
    convertmode: convertMode,
  };
  function cmd(name) {
    if (document.querySelector('dialog[open]')) return;
    const a = document.activeElement;
    if (a && a.tagName === 'INPUT' && /text|number/.test(a.type) && ['copy', 'cut', 'paste', 'selectall', 'undo', 'redo'].includes(name)) {
      document.execCommand({ selectall: 'selectAll' }[name] || name); return;
    }
    const f = commands[name]; if (f) { f(); requestRender(); }
  }
  $$('[data-cmd]').forEach(b => b.addEventListener('click', () => { b.blur(); cmd(b.dataset.cmd); }));

  document.addEventListener('keydown', e => {
    if (document.querySelector('dialog[open]')) return;
    if (e.target.tagName === 'SELECT') return;
    const k = e.key.toLowerCase();
    if (e.metaKey || e.ctrlKey) {
      const map = { z: e.shiftKey ? 'redo' : 'undo', y: 'redo', c: 'copy', x: 'cut', v: 'paste', a: 'selectall', s: 'save', o: 'open', n: 'new', e: 'export', '=': 'zoomin', '+': 'zoomin', '-': 'zoomout' };
      if (map[k]) { e.preventDefault(); cmd(map[k]); }
      return;
    }
    if (e.altKey) return;
    const tools = { b: 'pencil', d: 'pencil', e: 'eraser', l: 'line', f: 'fill', k: 'picker', w: 'cellswap', s: 'select' };
    if (tools[k]) setTool(tools[k]);
    else if (k === 'r') setTool(e.shiftKey ? 'frect' : 'rect');
    else if (k === 'c') setTool(e.shiftKey ? 'fellipse' : 'ellipse');
    else if (k === 'g') commands[e.shiftKey ? 'cellgrid' : 'grid']();
    else if (k === 'x') { if (S.tool === 'stamp' && stamp) flipStamp(true); else swapColors(); }
    else if (k === 'y') { if (S.tool === 'stamp' && stamp) flipStamp(false); }
    else if (['1', '2', '3', '4'].includes(k)) setSize(+k);
    else if (k === '+' || k === '=') setZoom(S.zoom + 1);
    else if (k === '-') setZoom(S.zoom - 1);
    else if (k === 'escape') { if (S.tool === 'stamp') setTool('select'); selection = null; requestRender(); }
    else if (k === 'delete' || k === 'backspace') { if (selection) { clearSel(); e.preventDefault(); } }
    else return;
    e.preventDefault();
  });

  // Zoom com ⌘/ctrl + rolagem ou pinça
  $('#stage').addEventListener('wheel', e => { if (e.ctrlKey || e.metaKey) { e.preventDefault(); setZoom(S.zoom + (e.deltaY < 0 ? 1 : -1)); } }, { passive: false });

  // Arrastar e soltar
  let dragDepth = 0;
  document.addEventListener('dragenter', e => { e.preventDefault(); dragDepth++; document.body.classList.add('dragging'); });
  document.addEventListener('dragleave', () => { if (--dragDepth <= 0) { dragDepth = 0; document.body.classList.remove('dragging'); } });
  document.addEventListener('dragover', e => e.preventDefault());
  document.addEventListener('drop', async e => {
    e.preventDefault(); dragDepth = 0; document.body.classList.remove('dragging');
    const f = e.dataTransfer.files[0]; if (f) openFile(f.name, new Uint8Array(await f.arrayBuffer()));
  });

  // API para a casca nativa (menus do macOS, "Abrir com…")
  window.App = {
    cmd, notify, saved,
    isDirty: () => S.dirty,
    openBytes: (name, b64) => openFile(name, fromB64(b64)),
  };

  setTool(S.tool); setSize(S.size); setZoom(S.zoom); setPalette(S.palette); refreshAll();
  setPos('Pronto'); S.dirty = false; updateTitle();
  if (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.ready) window.webkit.messageHandlers.ready.postMessage(1);
})();
