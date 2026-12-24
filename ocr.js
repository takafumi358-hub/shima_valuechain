/* ============================================================
   日次売上進捗ダッシュボード  画像PDF・画像の読み取り（追加ファイル）
   index.html の </body> の直前に次の1行を入れて使う
     <script src="ocr.js"></script>
   - 文字入りのPDFは今までどおり読み取り、画像のページだけ文字認識する
   - 無料。帳票の画像は外部に送らず、ブラウザの中だけで処理する
     （初回だけ、文字認識の部品をダウンロードする）
   ============================================================ */
(function(){
'use strict';
/* ============================================================
   画像のPDF・画像ファイルの読み取り（tesseract.js・無料・ブラウザ内で完結）
   罫線を消して文字のかたまりを切り出し、1つずつ文字認識して、
   文字入りPDFと同じ {s, x, x2, y, h} の形にそろえる
   ============================================================ */
const OCR_JS = 'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/tesseract.min.js';
const OCR_WIDTH = 3400, OCR_MAX_PAGES = 5;
let ocrWorkers = null;
function loadScript(src){ return new Promise((ok, ng) => { const s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = () => { s.remove(); ng(new Error('文字認識ライブラリを読み込めませんでした（ネット接続を確認）')); }; document.head.appendChild(s); }); }
function getOcrWorkers(){
  if (!ocrWorkers) ocrWorkers = (async () => {
    if (!window.Tesseract) await loadScript(OCR_JS);
    const opt = {workerPath:'https://cdn.jsdelivr.net/npm/tesseract.js@5.1.1/dist/worker.min.js', corePath:'https://cdn.jsdelivr.net/npm/tesseract.js-core@5.1.1'};
    const [en, ja] = await Promise.all([Tesseract.createWorker('eng', 1, opt), Tesseract.createWorker('jpn', 1, opt)]);
    await en.setParameters({tessedit_pageseg_mode:'7', tessedit_char_whitelist:'0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ,.-%()'});
    await ja.setParameters({tessedit_pageseg_mode:'7', preserve_interword_spaces:'0'});
    return {en, ja};
  })().catch(e => { ocrWorkers = null; throw e instanceof Error ? e : new Error('文字認識の準備に失敗しました：' + e); });
  return ocrWorkers;
}
const newCanvas = (w, h) => { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); const g = c.getContext('2d', {willReadFrequently:true}); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; return c; };
function toGray(cv){
  const w = cv.width, h = cv.height, d = cv.getContext('2d').getImageData(0, 0, w, h).data, g = new Uint8Array(w * h);
  for (let i = 0, j = 0; i < g.length; i++, j += 4) g[i] = (d[j] * 77 + d[j+1] * 150 + d[j+2] * 29) >> 8;
  return g;
}
/* 傾きの推定：横方向の濃さの偏りが一番はっきりする角度を選ぶ（±4度） */
function skewAngle(cv){
  const s = Math.min(1, 1100 / cv.width), c = newCanvas(cv.width * s, cv.height * s);
  c.getContext('2d').drawImage(cv, 0, 0, c.width, c.height);
  const w = c.width, h = c.height, g = toGray(c), px = [];
  for (let y = 1; y < h; y++) for (let x = 0; x < w; x += 1) if (g[(y-1)*w+x] - g[y*w+x] > 30) px.push(x, y);
  const score = deg => { const t = Math.tan(deg * Math.PI / 180), b = new Float64Array(h + w); let v = 0;
    for (let i = 0; i < px.length; i += 2) b[Math.round(px[i+1] - px[i] * t + w / 2)]++;
    for (let i = 0; i < b.length; i++) v += b[i] * b[i]; return v; };
  let best = 0, bs = score(0) * 1.02;
  for (let a = -4; a <= 4; a += 0.2){ const v = score(a); if (v > bs){ bs = v; best = a; } }
  if (best) for (let a = best - 0.2, m = best; a <= m + 0.2; a += 0.05){ const v = score(a); if (v > bs){ bs = v; best = a; } }
  return best;
}
/* 罫線を消し、文字のかたまり（語）の位置を求める */
function segmentPage(cv){
  const w = cv.width, h = cv.height, n = w * h, g = toGray(cv), R = 30;
  const integ = new Float64Array((w + 1) * (h + 1));
  for (let y = 0; y < h; y++){ let r = 0; for (let x = 0; x < w; x++){ r += g[y*w+x]; integ[(y+1)*(w+1)+x+1] = integ[y*(w+1)+x+1] + r; } }
  const ink = new Uint8Array(n), inv = new Uint8Array(n);
  for (let y = 0; y < h; y++){ const y0 = Math.max(0, y - R), y1 = Math.min(h, y + R + 1);
    for (let x = 0; x < w; x++){ const x0 = Math.max(0, x - R), x1 = Math.min(w, x + R + 1), i = y*w+x;
      const m = (integ[y1*(w+1)+x1] - integ[y0*(w+1)+x1] - integ[y1*(w+1)+x0] + integ[y0*(w+1)+x0]) / ((x1 - x0) * (y1 - y0));
      if (m < 115){ inv[i] = 1; if (g[i] > m + 45) ink[i] = 1; } else if (g[i] < m - Math.max(22, m * 0.13)) ink[i] = 1; } }
  // 罫線：文字の画より長く続く線
  const L = 75, line = new Uint8Array(n), vline = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0, s = -1; x <= w; x++){ const on = x < w && ink[y*w+x]; if (on){ if (s < 0) s = x; } else if (s >= 0){ if (x - s >= L) line.fill(1, y*w+s, y*w+x); s = -1; } }
  for (let x = 0; x < w; x++) for (let y = 0, s = -1; y <= h; y++){ const on = y < h && ink[y*w+x]; if (on){ if (s < 0) s = y; } else if (s >= 0){ if (y - s >= 60) for (let k = s; k < y; k++) vline[k*w+x] = 1; s = -1; } }
  const wipe = new Uint8Array(n);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++){ const i = y*w+x;
    if (line[i]) for (let d = -2; d <= 2; d++) if (y + d >= 0 && y + d < h) wipe[i+d*w] = 1;
    if (vline[i]) for (let d = -2; d <= 2; d++) if (x + d >= 0 && x + d < w) wipe[i+d] = 1; }
  for (let i = 0; i < n; i++) if (wipe[i]) ink[i] = 0;
  // つながった画素を部品にまとめる
  const lab = new Int32Array(n), comps = [], st = new Int32Array(n);
  for (let i0 = 0; i0 < n; i0++){ if (!ink[i0] || lab[i0]) continue;
    let sp = 0, x0 = w, x1 = 0, y0 = h, y1 = 0, a = 0; st[sp++] = i0; lab[i0] = 1;
    while (sp){ const i = st[--sp], x = i % w, y = (i - x) / w; a++; if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++){ const X = x + dx, Y = y + dy; if (X < 0 || Y < 0 || X >= w || Y >= h) continue; const j = Y*w+X; if (ink[j] && !lab[j]){ lab[j] = 1; st[sp++] = j; } } }
    if (a >= 8 && x1 - x0 < w * 0.3 && y1 - y0 < 200) comps.push({x0, x1:x1+1, y0, y1:y1+1, a}); }
  if (!comps.length) return {words:[], g, w, h};
  const H = median(comps.filter(c => c.y1 - c.y0 >= 12 && c.y1 - c.y0 <= 70).map(c => c.y1 - c.y0)) || 24;
  comps.sort((a, b) => a.x0 - b.x0);
  const par = comps.map((_, i) => i), find = i => { while (par[i] !== i) i = par[i] = par[par[i]]; return i; };
  const barrier = (a, b) => { const y = Math.round((Math.max(a.y0, b.y0) + Math.min(a.y1, b.y1)) / 2); for (let x = Math.min(a.x1, b.x1) - 1; x <= Math.max(a.x0, b.x0); x++) if (vline[y*w+x]) return true; return false; };
  comps.forEach((a, i) => { for (let j = i + 1; j < comps.length; j++){ const b = comps[j], big = Math.max(H, Math.min(70, Math.max(a.y1 - a.y0, b.y1 - b.y0)));
    if (b.x0 - a.x1 > 80) { if (b.x0 - a.x0 > w * 0.3) break; continue; }
    if (b.x0 - a.x1 > big * 0.5) continue;
    const ov = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0), mn = Math.min(a.y1 - a.y0, b.y1 - b.y0);
    const stacked = ov <= 0 && Math.max(a.y1, b.y1) - Math.min(a.y0, b.y0) < H * 1.25 && Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 0; // 「二」「％」のように上下に分かれた字
    if ((ov > mn * 0.3 || stacked) && !barrier(a, b)) par[find(i)] = find(j); } });
  const gr = {}; comps.forEach((c, i) => (gr[find(i)] = gr[find(i)] || []).push(c));
  const words = Object.values(gr).map(cs => {
    const x0 = Math.min(...cs.map(c => c.x0)), x1 = Math.max(...cs.map(c => c.x1)), y0 = Math.min(...cs.map(c => c.y0)), y1 = Math.max(...cs.map(c => c.y1));
    const tall = cs.filter(c => c.y1 - c.y0 > (y1 - y0) * 0.6), t = tall.length ? tall : cs;
    return {x0, x1, y0, y1, base:median(t.map(c => c.y1)), th:median(t.map(c => c.y1 - c.y0)), cs,
      narrow:cs.every(c => c.x1 - c.x0 < (y1 - y0) * 1.05) && median(t.map(c => c.x1 - c.x0)) < (y1 - y0) * 0.88, a:cs.reduce((s, c) => s + c.a, 0)};
  }).filter(b => (b.y1 - b.y0 >= H * 0.45 && b.a > H) );
  // 認識用の画像：罫線を消し、濃い地に白い字は反転する
  for (let i = 0; i < n; i++) if (inv[i]) g[i] = 255 - g[i];
  return {words, g, w, h, wipe, H};
}
/* 「45.4%」の％は数字に化けやすいので、形（小数点があり、末尾の字だけ幅が広い）で見分けて切り離す */
function splitPercent(b){
  const cs = b.cs.slice().sort((p, q) => p.x0 - q.x0), hh = b.y1 - b.y0;
  if (!b.narrow || !cs.some(c => c.y1 - c.y0 < hh * 0.35 && c.x1 - c.x0 < hh * 0.35 && c.y0 > b.y0 + hh * 0.5)) return null;
  // ％の左上の小さな丸を探す（数字はどれも行の高さいっぱいの字なので見分けられる）
  const ring = cs.find(c => { const ch = c.y1 - c.y0; return ch > hh * 0.3 && ch < hh * 0.72 && c.y0 < b.y0 + hh * 0.2 && c.x0 > (b.x0 + b.x1) / 2; });
  if (ring){ const left = cs.filter(c => c.x1 <= ring.x0 + 2); if (left.length) return Object.assign({}, b, {x1:Math.max(...left.map(c => c.x1))}); }
  const cl = []; cs.forEach(c => { const p = cl[cl.length - 1]; if (p && c.x0 < p.x1) { p.x1 = Math.max(p.x1, c.x1); p.n++; p.h = Math.max(p.h, c.y1 - c.y0); } else cl.push({x0:c.x0, x1:c.x1, n:1, h:c.y1 - c.y0}); });
  const last = cl[cl.length - 1], rest = cl.slice(0, -1).filter(c => c.h > hh * 0.6); if (!rest.length) return null;
  if (last.x1 - last.x0 < Math.max(...rest.map(c => c.x1 - c.x0)) * 1.25) return null;
  return Object.assign({}, b, {x1:cl[cl.length - 2].x1});
}
function cropWord(sg, b, targetH){
  const {g, w, h, wipe} = sg, p = 4, X0 = Math.max(0, b.x0 - p), X1 = Math.min(w, b.x1 + p), Y0 = Math.max(0, b.y0 - p), Y1 = Math.min(h, b.y1 + p), cw = X1 - X0, ch = Y1 - Y0;
  const hist = new Uint32Array(256); for (let y = Y0; y < Y1; y++) for (let x = X0; x < X1; x++) if (!wipe[y*w+x]) hist[g[y*w+x]]++;
  let bg = 255, m = 0; for (let v = 100; v < 256; v++) if (hist[v] > m){ m = hist[v]; bg = v; }
  let lo = 0, acc = 0; for (; lo < 255; lo++){ acc += hist[lo]; if (acc > cw * ch * 0.02) break; }
  const im = new ImageData(cw, ch), k = 255 / Math.max(30, bg - 6 - lo);
  for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++){ const i = (y+Y0)*w+x+X0, v = wipe[i] ? 255 : Math.max(0, Math.min(255, (g[i] - lo) * k)), j = (y*cw+x)*4; im.data[j] = im.data[j+1] = im.data[j+2] = v; im.data[j+3] = 255; }
  const t = newCanvas(cw, ch); t.getContext('2d').putImageData(im, 0, 0);
  const s = targetH / (b.y1 - b.y0), c = newCanvas(cw * s + 24, ch * s + 24); c.getContext('2d').drawImage(t, 12, 12, cw * s, ch * s); return c;
}
/* 認識した文字の整形 */
function fixOcrToken(s, narrow){
  s = normText(s).replace(/[|｜_]/g, '').replace(/組利/g, '粗利').replace(/【/g, '(').trim();
  if (narrow) s = s.replace(/\s/g, '');
  if (/^\(?A[AM]\)?$/.test(s)) return '(AA)';
  if (/^[OQDUoロ0]$/.test(s)) return '0';                                   // 1文字だけの丸い字は 0
  const c = s.replace(/\s/g, '');
  if (/^\d{1,3}\.\d{4}$/.test(c)) return c.slice(0, -2) + '%';                    // 12.91% が 12.9196 に化けたもの
  if (/^\d+[.,]\d+[%％]\d$/.test(c)) return c.slice(0, -1).replace(',', '.');
  if (/^[-−]?\d{1,3}([.,]\d{3})+$/.test(c)) return c.replace(/\./g, ',');      // 桁区切りのカンマが点に化けたもの
  if (/^[-−]?[\d.,]+[%％]?$/.test(c)) return c.replace(/^[.,]+|[.,]+$/g, '');
  return s;
}
async function ocrPage(canvas, onProgress){
  const wk = await getOcrWorkers();
  const s = OCR_WIDTH / canvas.width; let cv = canvas;
  const ang = skewAngle(canvas);
  if (Math.abs(s - 1) > 0.02 || ang){ cv = newCanvas(canvas.width * s, canvas.height * s); const c = cv.getContext('2d'); c.translate(cv.width / 2, cv.height / 2); c.rotate(-ang * Math.PI / 180); c.drawImage(canvas, -cv.width / 2, -cv.height / 2, cv.width, cv.height); }
  const sg = segmentPage(cv), items = []; let done = 0;
  const read = async (w, b, hh) => { const {data} = await w.recognize(cropWord(sg, b, hh)); return {t:data.text.trim(), c:data.confidence}; };
  const add = (b, r, narrow) => { const str = fixOcrToken(r.t, narrow); if (!str) return; const hgt = Math.max(b.th / (narrow ? 0.75 : 0.9), sg.H);
    items.push({s:str, x:b.x0, x2:b.x1, y:b.base, h:hgt, conf:r.c}); };
  const tick = () => onProgress && onProgress(++done / sg.words.length);
  const jaQ = [], enQ = []; sg.words.forEach(b => (b.narrow ? enQ : jaQ).push(b));
  let enDone = false, wake = null;
  await Promise.all([
    (async () => { for (const b of enQ){ const pc = splitPercent(b); let r = await read(wk.en, pc || b, 42);
        if (r.c < 93){ const r2 = await read(wk.en, pc || b, 30); if (r2.t && r2.c > r.c) r = r2; }   // 自信がない字は大きさを変えて読み直す
        if (pc && r.t) r.t = r.t.replace(/%$/, '') + '%';
        if (r.c >= 70 && r.t) { add(b, r, true); tick(); } else { b.en = r; jaQ.push(b); if (wake) wake(); } }
      enDone = true; if (wake) wake(); })(),
    (async () => { for (;;){ const b = jaQ.shift();
        if (!b){ if (enDone) break; await new Promise(r => { wake = r; }); wake = null; continue; }
        const r = await read(wk.ja, b, 46); if (b.en && b.en.t && b.en.c >= r.c) add(b, b.en, true); else { r.t = r.t.replace(/\s+/g, ''); add(b, r, false); } tick(); } })(),
  ]);
  const pg = buildLines(items); pg.lines.forEach(l => l.items.forEach(i => { i.y = l.y; }));
  pg.ocr = true; return pg;
}
async function readImageFile(file, onStatus){
  const bmp = await createImageBitmap(file).catch(() => { throw new Error('この画像は開けませんでした（PNG・JPEGを使ってください）'); });
  const cv = newCanvas(bmp.width, bmp.height); cv.getContext('2d').drawImage(bmp, 0, 0);
  if (onStatus) onStatus('文字認識の準備中…');
  return [await ocrPage(cv, r => onStatus && onStatus(`文字認識中… ${Math.round(r * 100)}%`))];
}
/* 担当者名の1文字違いを、わかっている社員名に合わせる */
function snapName(s, names){
  const k = t => String(t).replace(/\s/g, ''), a = k(s); if (!a) return s;
  if (names.some(n => k(n) === a)) return names.find(n => k(n) === a);
  const c = names.filter(n => { const b = k(n); return b.length === a.length && a.length >= 3 && [...b].filter((ch, i) => ch !== a[i]).length === 1; });
  return c.length === 1 ? c[0] : s;
}
/* 文字認識の結果の検算。合わない箇所を文章で返す */
function checkOcr(x, pages){
  const w = [], h = x.header || {}, f = n => n == null ? '（空欄）' : Number(n).toLocaleString();
  if (h.store && stores().length && !stores().includes(h.store)) w.push(`店舗名「${h.store}」は過去の日報にない名前です。読み違いでないか確認してください`);
  if (!h.report_date) w.push('報告日が読めていません');
  const rows = x.sales_rows || [];
  rows.forEach(r => { const id = `販売明細 ${r.no}行目（在庫番号 ${r.stock_no || '不明'}）`;
    if ([r.cost, r.price, r.gross_profit].some(v => v == null)){ w.push(id + '：仕入価格・販売価格・粗利のどれかが読めていません'); return; }
    const b = r.price - r.cost - (r.expenses || 0) - (r.added_value || 0), v = Math.abs(r.valuation_loss || 0);
    if (![b - v, b + v].some(z => Math.abs(z - r.gross_profit) <= 1)) w.push(`${id}：販売価格−仕入価格−経費などが粗利 ${f(r.gross_profit)} と合いません`); });
  if (rows.length){
    const tl = pages.filter(p => /仕入/.test(p.text)).flatMap(p => p.lines).find(l => /合計/.test(l.items.map(i => i.s).join('')) && l.items.filter(i => isNumTok(i.s)).length >= 4);
    if (tl){ const nums = tl.items.filter(i => isNumTok(i.s)).map(i => toNum(i.s));
      [['cost','仕入価格'],['price','販売価格'],['gross_profit','粗利']].forEach(([k, l]) => { const s = rows.reduce((a, r) => a + (r[k] || 0), 0); if (!nums.some(n => Math.abs(n - s) <= 1)) w.push(`販売明細：${l}の合計 ${f(s)} が、表の合計行と合いません（行の抜けか読み違い）`); }); }
    else w.push('販売明細：合計行が読めず、検算できていません');
  }
  if (x.staff){
    const ML = {units:'台数', sales:'売上', gp:'粗利'}, KL = {target:'目標', actual:'実績', lease:'リース分', collect_wait:'回収待ち', prospect:'見込み', forecast:'見通し'};
    x.staff.forEach(s => Object.keys(ML).forEach(m => PG_KEYS.forEach(k => { if (s[m][k] == null) w.push(`社員別進捗 ${s.name}：${ML[m]}の${KL[k]}が読めていません`); })));
    if (x.total) Object.keys(ML).forEach(m => PG_KEYS.forEach(k => { const s = x.staff.reduce((a, r) => a + (r[m][k] || 0), 0), t = x.total[m][k];
      if (t == null || Math.abs(s - t) > (m === 'units' ? 0 : x.staff.length)) w.push(`社員別進捗：${ML[m]}の${KL[k]}は社員の合計 ${f(s)}、TOTAL行 ${f(t)} で合いません`); }));
    else w.push('社員別進捗：TOTAL行が読めず、検算できていません');
  }
  return w;
}
const isImage = f => /^image\/(png|jpe?g|webp)$/.test(f.type);
function ocrNoteHtml(warns){
  const lead = '<b>画像から文字認識で読み取りました。</b>在庫番号・型式・車台番号・人名は検算できないので、保存前に元の帳票と見比べてください。';
  return warns.length
    ? `<div class="ocr-note bad">${lead}<div style="margin-top:6px"><b>確認が必要な箇所（${warns.length}件）</b></div><ul>${warns.slice(0, 15).map(w => `<li>${esc(w)}</li>`).join('')}</ul>${warns.length > 15 ? `ほか${warns.length - 15}件` : ''}</div>`
    : `<div class="ocr-note">${lead}<br>金額と台数の検算は合っています。</div>`;
}

/* ---------- index.html の読み取り処理を、画像に対応したものに差し替える ---------- */
addFiles = function(files){
  [...files].filter(f => isPdf(f) || isImage(f)).forEach(f => {
    if (f.size > 20 * 1024 * 1024){ toast(f.name + ' は20MBを超えるため読み取れません'); return; }
    queue.push({file:f, pdf:isPdf(f), url:isPdf(f) ? '' : URL.createObjectURL(f), st:'待機中', cls:''});
  });
  renderQueue();
};
readPdfPages = async function(file, onStatus){
  if (!window.pdfjsLib) throw new Error('PDF読み取りライブラリを読み込めませんでした（ネット接続を確認）');
  const pdf = await pdfjsLib.getDocument({data: await file.arrayBuffer()}).promise;
  const pages = [];
  for (let p = 1; p <= pdf.numPages; p++){
    const page = await pdf.getPage(p); const vp = page.getViewport({scale:1});
    const tc = await page.getTextContent();
    // 1つの文字片に複数セルの値が入っていることがあるため、空白で分割して位置を按分する
    const raw = tc.items.filter(it => it.str && it.str.trim()).flatMap(it => {
      const h = Math.hypot(it.transform[2], it.transform[3]) || it.height || 8;
      const str = normText(it.str), x0 = it.transform[4], y = vp.height - it.transform[5];
      const cw = it.width / Math.max(1, str.length);
      const out = []; const re = /\S+/g; let m;
      while ((m = re.exec(str))) out.push({s:m[0], x:x0 + m.index * cw, x2:x0 + (m.index + m[0].length) * cw, y, h});
      return out;
    });
    // 文字がほとんど入っていないページは画像とみなし、文字認識で読む
    if (raw.reduce((n, i) => n + i.s.length, 0) < 30){
      if (pages.filter(x => x.ocr).length >= OCR_MAX_PAGES){ pages.skipped = (pages.skipped || 0) + 1; continue; }
      const v1 = page.getViewport({scale:OCR_WIDTH / vp.width}), cv = newCanvas(v1.width, v1.height);
      await page.render({canvasContext:cv.getContext('2d'), viewport:v1}).promise;
      const pre = pdf.numPages > 1 ? `${p}/${pdf.numPages}ページ ` : '';
      if (onStatus) onStatus(pre + '文字認識の準備中…');
      pages.push(await ocrPage(cv, r => onStatus && onStatus(`${pre}文字認識中… ${Math.round(r * 100)}%`)));
    } else pages.push(buildLines(raw));
  }
  return pages;
};
parseSales = function(pg){
  const hCands = pg.items.filter(i => /販売車|仕入者|仕入価格|販売価格|在庫番/.test(i.s)).sort((a, b) => a.y - b.y);
  if (!hCands.length) return null;
  const hItem = hCands[0], hh = hItem.h;
  // 見出し帯：見出しの語だけでできた行を上下に連続して集める（折り返した見出しにも対応）
  const isHeaderLine = l => { const t = l.items.map(i => i.s.replace(/[()（）]/g, '')); const k = t.filter(w => HEADER_WORDS.has(w)).length; return k >= 1 && k / t.length >= 0.5; };
  let top = pg.lines.indexOf(hItem.line), bot = top;
  while (top > 0 && isHeaderLine(pg.lines[top - 1])) top--;
  while (bot < pg.lines.length - 1 && isHeaderLine(pg.lines[bot + 1])) bot++;
  const band = pg.lines.slice(top, bot + 1).flatMap(l => l.items);
  const hy = pg.lines[bot].y;
  const clusters = [];
  band.slice().sort((a, b) => a.y - b.y).forEach(i => {
    const cx = (i.x + i.x2) / 2;
    const c = clusters.find(c => cx > c.x - hh * 0.6 && cx < c.x2 + hh * 0.6 && !(i.y - c.y < hh * 0.3));
    if (c){ c.t += i.s; c.x = Math.min(c.x, i.x); c.x2 = Math.max(c.x2, i.x2); c.y = i.y; } else clusters.push({t:i.s, x:i.x, x2:i.x2, y:i.y});
  });
  const cols = [];
  clusters.forEach(c => { const t = c.t.replace(/[（(]税抜[)）]/g, '').replace(/\s/g, '');
    const def = SALES_COLS.find(([k, f]) => f(t) && !cols.some(x => x.k === k)); if (def) cols.push({k:def[0], cx:(c.x + c.x2) / 2}); });
  // 文字認識で見出しが1つ化けたときは、前後の見出しから何の列かを決める
  if (pg.ocr){
    const ORDER = ['model','stock_no','stock_store','rank','stock_months','buyer','cost','valuation_loss','added_value','expenses','price','gross_profit','sales_rep','destination','campaign_pt'];
    const all = clusters.map(c => ({cx:(c.x + c.x2) / 2, w:c.x2 - c.x})).filter(c => c.w > hh * 1.2 && !cols.some(k => k.cx === c.cx));
    const pos = cols.slice().sort((a, b) => a.cx - b.cx);
    for (let i = 0; i + 1 < pos.length; i++){ const p = ORDER.indexOf(pos[i].k), q = ORDER.indexOf(pos[i+1].k);
      const mid = all.filter(c => c.cx > pos[i].cx && c.cx < pos[i+1].cx);
      if (q - p === 2 && mid.length === 1) cols.push({k:ORDER[p+1], cx:mid[0].cx}); }
  }
  if (cols.length < 6) return null;
  cols.sort((a, b) => a.cx - b.cx);
  // 数値は右寄せ・中央寄せのどちらでも「右端より左にある見出しのうち一番右」の列、文字は見出しの中心に一番近い列
  const colOf = it => {
    const cx = (it.x + it.x2) / 2;
    const nearest = () => cols.reduce((b, k) => Math.abs(k.cx - cx) < Math.abs(b.cx - cx) ? k : b);
    if (isNumTok(it.s)){ let c = null; cols.forEach(k => { if (k.cx < it.x2 + 0.5) c = k; });
      if (c) return c; return /^\d{1,2}$/.test(it.s) ? null : nearest(); } // 左端の1〜2桁は行番号なので捨てる
    return nearest();
  };
  const totalItem = pg.items.find(i => i.y > hy && /^(合計|合\s*計)$/.test(i.s));
  const bottom = totalItem ? totalItem.y - totalItem.h * 0.6 : Infinity;
  const body = pg.items.filter(i => i.y > hy + hh * 0.5 && i.y < bottom && !band.includes(i));
  const stockCol = cols.find(c => c.k === 'stock_no');
  const anchors = body.filter(i => colOf(i) === stockCol && /^[0-9A-Za-z]{3,7}$/.test(i.s)).sort((a, b) => a.y - b.y);
  if (!anchors.length) return {rows:[]};
  const gap = anchors.length > 1 ? median(anchors.slice(1).map((a, i) => a.y - anchors[i].y)) : hh * 3;
  const rows = anchors.map(a => ({y:a.y, cells:{}}));
  body.forEach(it => {
    let best = null, bd = Infinity; rows.forEach(r => { const d = Math.abs(r.y - it.y); if (d < bd){ bd = d; best = r; } });
    if (!best || bd > gap * 0.6) return;
    const c = colOf(it); if (!c) return;
    (best.cells[c.k] = best.cells[c.k] || []).push(it);
  });
  const out = rows.map((r, idx) => {
    const o = {no: idx + 1};
    cols.forEach(c => { const its = (r.cells[c.k] || []).sort((a, b) => a.y - b.y || a.x - b.x);
      // 同じ行の片は空白でつなぎ、折り返しで次の行に回った片はそのままつなぐ
      let t = its.map((i, j) => (j && Math.abs(i.y - its[j-1].y) < i.h * 0.5 ? ' ' : '') + i.s).join('').trim();
      if (c.k === 'model'){ t = t.replace(/^\d{1,2}\s+/, ''); const m = t.match(/^(.*?)-\s*([0-9A-Za-z]+)$/) || t.match(/^(.*)-\s*([0-9A-Za-z]+)$/);
        if (m){ o.model = m[1].trim(); o.chassis_no = m[2]; } else o.model = t; return; }
      if (SALES_NUM.includes(c.k)) o[c.k] = t ? toNum(t.split(' ').pop()) : null;
      else o[c.k] = normName(t.replace(/\s*[（(]\s*AA\s*[)）]/i, '(AA)'));
    });
    return o;
  });
  return {rows:out};
};
valueBelow = function(pg, lab){ if (!lab) return null;
  const c = pg.items.filter(i => isNumTok(i.s) && (/率/.test(lab.s) || !/[%％]$/.test(i.s)) && i.y > lab.y + lab.h * 0.4 && i.y < lab.y + lab.h * 4 && i.x2 > lab.x - lab.h && i.x < lab.x2 + lab.h * 6)
    .sort((a, b) => (a.y - b.y) || Math.abs(a.x - lab.x) - Math.abs(b.x - lab.x));
  return c.length ? toNum(c[0].s) : null; };
parseProgress = function(pg){
  const staff = []; let total = null;
  const numsOf = l => l.items.filter(i => isNumTok(i.s));
  // 文字認識では数字が1つ抜けることがあるので、24個そろった行の位置を基準に列を割り当てる
  const full = pg.ocr ? pg.lines.map(numsOf).filter(a => a.length === 24) : [];
  const colX = full.length ? full[0].map((_, i) => median(full.map(a => a[i].x2))) : null;
  if (pg.ocr && !colX) throw new Error('進捗表の列がそろって読めませんでした');
  pg.lines.forEach(l => {
    let nums = numsOf(l);
    if (nums.length < (colX ? 14 : 24)) return;
    if (colX && nums.length !== 24){ const a = colX.map(() => null);
      nums.forEach(i => { let b = 0; colX.forEach((x, j) => { if (Math.abs(x - i.x2) < Math.abs(colX[b] - i.x2)) b = j; }); a[b] = i; });
      const x1 = Math.min(...nums.map(i => i.x)); nums = a; nums[0] = nums[0] || {s:'', x:x1}; }
    const firstX = nums[0].x;
    const nameItems = pg.items.filter(i => !isNumTok(i.s) && i.x2 <= firstX + 1 && Math.abs(i.y - l.y) < l.h * 0.8);
    if (pg.ocr) nameItems.sort((a, b) => a.x - b.x);
    const name = normName(nameItems.map(i => i.s).join(' '));
    if (!name || /修正目標/.test(name)) return;
    const v = nums.slice(0, 24).map(i => i && i.s ? toNum(i.s) : null);
    const m = off => { const o = {}; PG_KEYS.forEach((k, j) => o[k] = v[off + j]); return o; };
    const rec = {name, units:m(0), sales:m(8), gp:m(16)};
    if (/^TOTAL$/i.test(name.replace(/\s/g, '')) || /合計/.test(name)) total = rec; else staff.push(rec);
  });
  if (!staff.length && !total) return null;
  const summary = {
    units: valueBelow(pg, findLabel(pg, /^販売台数$/)), sales_k: valueBelow(pg, findLabel(pg, /^売上$/)), gp_k: valueBelow(pg, findLabel(pg, /^粗利$/)),
    gp_rate: valueBelow(pg, findLabel(pg, /^粗利率$/)), per_unit_sales_k: valueBelow(pg, findLabel(pg, /^台当たり売上$/)), per_unit_gp_k: valueBelow(pg, findLabel(pg, /^台当たり粗利$/)),
  };
  // 上部サマリーが表の見出しと同じ行に誤って当たった場合は無効にする
  Object.keys(summary).forEach(k => { if (summary[k] != null && summary[k] < 0) summary[k] = null; });
  if (pg.ocr && total) [['units','units'],['sales_k','sales'],['gp_k','gp']].forEach(([k, m]) => { if (summary[k] == null) summary[k] = total[m].actual; });
  const workdays = {
    month_days: valueRight(pg, findLabel(pg, /^当月稼働日$/)), remaining_days: valueRight(pg, findLabel(pg, /^残り稼働日$/)),
    elapsed_days: valueRight(pg, findLabel(pg, /^稼働日$/)), planned_gp_k: valueRight(pg, findLabel(pg, /^予定粗利$/)),
    daily_gp_target_k: valueRight(pg, findLabel(pg, /^1日あたりの粗利目標$/)),
  };
  return {staff, total, summary, workdays};
};
extractPdfLocal = async function(file, onStatus){
  const pages = await (isPdf(file) ? readPdfPages : readImageFile)(file, onStatus);
  const allText = pages.map(p => p.text).join('\n');
  lastPdfDump = pages.map((p, i) => `--- ${i + 1}ページ ---\n${p.text}`).join('\n');
  if (!allText.replace(/\s/g, '')) throw new Error('文字を読み取れませんでした。画像がぼやけていないか確認してください');
  const x = {kinds:[], header:parseHeaderInfo(allText)};
  const missed = [];
  pages.forEach((pg, pi) => {
    const before = x.kinds.length;
    if (/仕入/.test(pg.text) && /販売価格|販売車/.test(pg.text) && !x.kinds.includes('sales_detail')){
      const s = parseSales(pg); if (s && s.rows.length){ x.kinds.push('sales_detail'); x.sales_rows = s.rows; }
    }
    if ((/進捗率/.test(pg.text) || (pg.ocr && ['社員名','目標','実績','見込','見通','残り','TOTAL'].filter(w => pg.text.includes(w)).length >= 3)) && !x.kinds.includes('staff_progress')){
      const p = parsePdfProgressSafe(pg); if (p){ x.kinds.push('staff_progress'); Object.assign(x, p); }
    }
    if (pg.ocr && x.kinds.length === before) missed.push(pi + 1);
  });
  if (x.kinds.length && pages.some(p => p.ocr)){
    x.ocr = true;
    if (x.header.store) x.header.store = snapName(x.header.store.replace(/店舗弄$/, '店舗型'), stores());
    const known = (x.staff || []).map(s => s.name).concat(reports.flatMap(r => (r.staff || []).map(s => s.name)));
    (x.sales_rows || []).forEach(r => { r.sales_rep = snapName(r.sales_rep || '', known); r.buyer = snapName((r.buyer || '').replace(/\(AA\)$/, ''), known) + (/\(AA\)$/.test(r.buyer || '') ? '(AA)' : ''); });
    x.warnings = missed.map(n => `${n}ページ目からは表を読み取れませんでした`).concat(checkOcr(x, pages));
    // 検算に落ちる行が半分以上なら読み取り失敗とみなし、フォームには入れない
    const ng = x.warnings.filter(t => /^販売明細 \d+行目/.test(t)).length;
    if (x.sales_rows && ng * 2 >= x.sales_rows.length){
      delete x.sales_rows; x.kinds = x.kinds.filter(k => k !== 'sales_detail');
      x.warnings = x.warnings.filter(t => !/^販売明細/.test(t)); x.warnings.unshift('販売明細は画像が粗く正しく読めなかったため、反映していません');
    }
    if (pages.skipped) x.warnings.push(`画像のページは1ファイル${OCR_MAX_PAGES}ページまでです。残り${pages.skipped}ページは読んでいません`);
  }
  if (!x.kinds.length) throw new Error(pages.some(p => p.ocr) ? '画像から表を読み取れませんでした。画像が粗いか、ぼやけている可能性があります。拡大して撮り直すか、ExcelからPDF保存したものを使ってください' : '販売明細・社員別進捗の表が見つかりませんでした（「解析テキスト」を確認してください）');
  return x;
};
runExtract = async function(){
  const btn = $('#btnExtract'); btn.disabled = true; const done = [], warns = [], other = []; let ocr = false;
  $('#ocrNote').innerHTML = '';
  for (const q of queue){
    if (q.cls === 'ok') continue;
    q.st = '読み取り中…'; q.cls = ''; renderQueue(); btn.disabled = true;
    try {
      const x = await extractPdfLocal(q.file, t => { q.st = t; renderQueue(); btn.disabled = true; });
      // 店舗が固定の人が、別の店舗の帳票を入れたときに知らせる
      const mine = draft.store, hs = (x.header || {}).store;
      if (typeof canAdmin === 'function' && !canAdmin() && mine && hs && hs !== mine) other.push(`帳票の店舗「${hs}」が、日報の店舗「${mine}」と違います。別の店舗の帳票でないか確認してください`);
      const m = mergeExtraction(x); const ok = kindsOf(x).length > 0;
      q.st = ok ? '反映：' + m : '帳票を判別できませんでした'; q.cls = ok ? 'ok' : 'err'; if (ok) done.push(m);
      if (x.ocr){ ocr = true; warns.push(...x.warnings); }
    } catch(e){ q.st = 'エラー：' + e.message; q.cls = 'err'; }
    renderQueue();
  }
  $('#btnDump').style.display = lastPdfDump ? '' : 'none';
  if (ocr) $('#ocrNote').innerHTML = ocrNoteHtml(other.concat(warns));
  else if (other.length) $('#ocrNote').innerHTML = `<div class="ocr-note bad">${other.map(esc).join('<br>')}</div>`;
  if (done.length){ setDirty(true); renderForm(); toast(done.join('／') + ' を反映しました。内容を確認して保存してください', 4500); }
};
/* ---------- 画面 ---------- */
const st = document.createElement('style'); st.textContent = '.ocr-note{margin-top:10px;padding:10px 12px;border-radius:8px;background:#eef6ee;border:1px solid #b7d7b9;color:#1b1b1b;font-size:13px;line-height:1.6}.ocr-note.bad{background:#fff4e5;border-color:#f0b860}.ocr-note ul{margin:4px 0 0;padding-left:1.4em}'; document.head.appendChild(st);
const note = document.createElement('div'); note.id = 'ocrNote'; $('#queue').after(note);
$('#fileIn').accept = 'application/pdf,.pdf,image/png,image/jpeg,image/webp';
const hint = $('#drop .muted'); if (hint) hint.textContent = 'ExcelからPDF保存したものが一番正確です。スキャンや画像のPDF、PNG・JPEGの画像も文字認識で読み取れます';
$('#btnExtract').onclick = () => runExtract();
$('#btnClearQueue').addEventListener('click', () => { note.innerHTML = ''; });
document.addEventListener('paste', e => { if (!document.querySelector('#tab-input.on')) return; const fs = [...(e.clipboardData || {}).files || []].filter(isImage); if (fs.length){ e.preventDefault(); addFiles(fs); toast('画像を追加しました'); } });
})();
