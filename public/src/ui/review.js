// Post-game review screen ("Repaso"): summary, graded move list, move detail with two ghosts,
// step-through of the chain, "Jugar desde acá". Analysis runs in the AI worker with progress.

import { Renderer } from './renderer.js';
import { placementCells, samePlacement } from '../ai/util.js';
import { chainPreview } from '../ai/preview.js';
import { summarize, potentialText } from '../coach/review.js';
import { GRADE_LABEL, GRADE_ORDER, plural } from '../coach/text.js';
import { saveGameRecord } from './games.js';
import { tlog } from '../telemetry/log.js';

const $ = (sel) => document.querySelector(sel);

export class Review {
  constructor(app) {
    this.app = app;
    this.rd = new Renderer($('#rv-board'), $('#rv-pairs'));
    this.record = null;
    this.results = null;
    this.summary = null;
    this.filter = 'all';
    this.current = 0;
    this.returnTo = 'menu';
    this.pending = null;
    this.playTimer = null;
    this.frame = null;
    this.bind();
  }

  bind() {
    $('#rv-back').addEventListener('click', () => this.close());
    $('#rv-prev').addEventListener('click', () => this.go(this.current - 1));
    $('#rv-next').addEventListener('click', () => this.go(this.current + 1));
    $('#rv-tolist').addEventListener('click', () => this.setView('list'));
    $('#rv-chain').addEventListener('click', () => this.playChain());
    $('#rv-play').addEventListener('click', () => this.app.startFromPosition(this.record, this.current));
    for (const b of document.querySelectorAll('#rv-filter button')) {
      b.addEventListener('click', () => { this.filter = b.dataset.filter; this.renderList(); });
    }
    $('#rv-list').addEventListener('click', (e) => {
      const li = e.target.closest('[data-i]');
      if (li) this.go(Number(li.dataset.i), true);
    });
    const d = $('#rv-detail');
    let sx = 0;
    let sy = 0;
    d.addEventListener('touchstart', (e) => { sx = e.touches[0].clientX; sy = e.touches[0].clientY; }, { passive: true });
    d.addEventListener('touchend', (e) => {
      const t = e.changedTouches[0];
      const dx = t.clientX - sx;
      if (Math.abs(dx) > 60 && Math.abs(t.clientY - sy) < 50) this.go(this.current + (dx < 0 ? 1 : -1));
    }, { passive: true });
    window.addEventListener('keydown', (e) => {
      if (this.app.screen !== 'review') return;
      if (e.key === 'ArrowLeft') this.go(this.current - 1);
      else if (e.key === 'ArrowRight') this.go(this.current + 1);
      else if (e.key === 'Escape') this.close();
    });
    window.addEventListener('resize', () => { if (this.app.screen === 'review') this.drawDetail(); });
  }

  // ---------- lifecycle ----------
  async open(record, returnTo, onAnalyzed) {
    tlog('review_open', { gid: record.id, returnTo, moves: record.moves.length });
    this.stopPlay();
    this.record = record;
    this.returnTo = returnTo;
    this.results = null;
    this.summary = null;
    this.current = 0;
    this.filter = 'all';
    $('#rv-summary').hidden = true;
    $('#rv-filter').hidden = true;
    $('#rv-list').innerHTML = '';
    $('#rv-detail').hidden = true;
    this.setView('list');
    this.app.show('review');
    if (record.moves.length === 0) {
      $('#rv-progress').hidden = false;
      $('#rv-progress-text').textContent = 'Todavía no hay jugadas para revisar.';
      $('#rv-bar').hidden = true;
      return;
    }
    if (record.analysis && record.analysis.length === record.moves.length) {
      this.results = record.analysis;
      this.finish();
      return;
    }
    const token = Symbol('review');
    this.pending = token;
    $('#rv-progress').hidden = false;
    $('#rv-bar').hidden = false;
    $('#rv-bar').value = 0;
    $('#rv-progress-text').textContent = `Analizando jugada 1 de ${record.moves.length}`;
    const payload = { moves: record.moves.map((m) => ({ board: m.board, pairs: m.pairs, col: m.col, rot: m.rot })) };
    const promise = this.app.ai.analyzeGame(payload, (done, total) => {
      if (this.pending !== token) return;
      $('#rv-bar').value = done / total;
      $('#rv-progress-text').textContent = `Analizando jugada ${Math.min(done + 1, total)} de ${total}`;
    });
    this.promise = promise;
    let out;
    try {
      out = await promise;
    } catch {
      if (this.pending === token) $('#rv-progress-text').textContent = 'No se pudo analizar la partida.';
      return;
    }
    if (this.pending !== token || out.cancelled) return;
    this.results = out.results.map((r) => { const { top, ms, ...rest } = r; return rest; });
    record.analysis = this.results;
    if (onAnalyzed) onAnalyzed(this.results);
    if (record.saved) saveGameRecord(record);
    this.finish();
  }

  finish() {
    this.pending = null;
    $('#rv-progress').hidden = true;
    const s = summarize(this.record.moves, this.results);
    this.summary = s;
    $('#rv-pieces').textContent = s.pieces;
    $('#rv-maxchain').textContent = s.maxChain ? `x${s.maxChain}` : '-';
    $('#rv-potchain').textContent = s.bestPotential.chain >= 2 ? `x${s.bestPotential.chain}` : '-';
    $('#rv-potential').textContent = potentialText(s);
    $('#rv-counts').innerHTML = GRADE_ORDER
      .map((g) => `<li><span class="dot g-${g}" aria-hidden="true"></span>${GRADE_LABEL[g]} <strong>${s.counts[g]}</strong></li>`)
      .join('');
    $('#rv-tip').textContent = s.tip;
    $('#rv-summary').hidden = false;
    $('#rv-filter').hidden = false;
    this.renderList();
    this.go(s.worst.length ? s.worst[0] : 0, false);
  }

  close() {
    this.stopPlay();
    this.pending = null;
    if (this.promise) this.app.ai.cancel(this.promise);
    this.app.leaveReview(this.returnTo);
  }

  // ---------- list ----------
  order() {
    const n = this.results.length;
    if (this.filter === 'worst' && this.summary.worst.length) return this.summary.worst;
    return Array.from({ length: n }, (_, i) => i);
  }

  renderList() {
    for (const b of document.querySelectorAll('#rv-filter button')) b.setAttribute('aria-pressed', String(b.dataset.filter === this.filter));
    const li = this.order().map((i) => {
      const r = this.results[i];
      return `<li><button type="button" class="rv-item" data-i="${i}" ${i === this.current ? 'aria-current="true"' : ''}>`
        + `<span class="dot g-${r.grade}" aria-hidden="true"></span>`
        + `<span class="rv-n">${i + 1}</span><span class="rv-h">${r.summary || r.headline}</span></button></li>`;
    });
    $('#rv-list').innerHTML = li.join('');
  }

  setView(v) {
    $('#rv').dataset.view = v;
  }

  // ---------- detail ----------
  go(i, openView = true) {
    if (!this.results) return;
    const n = this.results.length;
    if (i < 0 || i >= n) return;
    this.stopPlay();
    this.current = i;
    $('#rv-detail').hidden = false;
    if (openView) this.setView('detail');
    for (const b of document.querySelectorAll('.rv-item')) b.toggleAttribute('aria-current', Number(b.dataset.i) === i);
    const m = this.record.moves[i];
    const r = this.results[i];
    $('#rv-title').textContent = `Jugada ${i + 1} de ${n}`;
    $('#rv-prev').disabled = i === 0;
    $('#rv-next').disabled = i === n - 1;
    $('#rv-grade').innerHTML = `<span class="dot g-${r.grade}" aria-hidden="true"></span><strong>${r.headline}</strong>`;
    $('#rv-reasons').innerHTML = r.reasons.filter((x) => !r.headline.includes(x.text)).map((x) => `<li class="${x.kind}">${x.text}</li>`).join('');
    $('#rv-caption').textContent = '';
    const same = samePlacement(m.pairs[0], { col: m.col, rot: m.rot }, r.best);
    $('#rv-legend').innerHTML = same
      ? '<li class="lg-best">Tu jugada fue la mejor</li>'
      : '<li class="lg-user">Tu jugada</li><li class="lg-best">La mejor</li>';
    $('#rv-chain').disabled = false;
    this.frame = null;
    requestAnimationFrame(() => this.drawDetail());
  }

  marks() {
    const m = this.record.moves[this.current];
    const r = this.results[this.current];
    const pair = m.pairs[0];
    const best = placementCells(m.board, pair, r.best.col, r.best.rot);
    if (samePlacement(pair, { col: m.col, rot: m.rot }, r.best)) return [{ cells: best, style: 'hint' }];
    return [{ cells: placementCells(m.board, pair, m.col, m.rot), style: 'user' }, { cells: best, style: 'hint' }];
  }

  drawDetail() {
    if (!this.record || !this.results || $('#rv-detail').hidden) return;
    const col = $('.rv-boardcol');
    const availW = col.clientWidth || 200;
    const availH = Math.min(window.innerHeight * 0.55, 520);
    this.rd.resize(availW, availH);
    const m = this.record.moves[this.current];
    this.rd.render(this.frame
      ? { board: this.frame.board, annotations: this.frame.annotations }
      : { board: m.board, marks: this.marks() });
    this.rd.renderNext(m.pairs.slice(1));
  }

  // ---------- chain walk-through ----------
  playChain() {
    this.stopPlay();
    const m = this.record.moves[this.current];
    const r = this.results[this.current];
    const frames = chainPreview({ board: m.board, pair: m.pairs[0], col: r.best.col, rot: r.best.rot });
    let k = 0;
    const show = () => {
      this.frame = frames[k];
      $('#rv-caption').textContent = frames[k].caption;
      this.drawDetail();
      k++;
      if (k < frames.length) this.playTimer = setTimeout(show, this.app.motion < 1 ? 1500 : 1100);
      else this.playTimer = setTimeout(() => { this.frame = null; this.drawDetail(); }, 2200);
    };
    show();
  }

  stopPlay() {
    if (this.playTimer) clearTimeout(this.playTimer);
    this.playTimer = null;
    this.frame = null;
  }
}

export { plural };
