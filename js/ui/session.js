// Sessão guiada: transforma os blocos em passos e conduz com temporizador. No fim, registo simples.
import { getState, saveLog, update, findLog, marcarFigura, figuraMarcada } from '../store.js';
import { sessionFor, buildWeek } from '../engine/planner.js';
import { applyProgression, RPE } from '../engine/progression.js';
import { BY_ID } from '../data/exercises.js';
import { countdown, beep, unlockAudio, keepAwake, fmt, fmtLong } from '../timer.js';
import { timerRing, setRing } from './components.js';
import { esc, illustration, ytUrl, toast, prescription, ligarMmss, lerMmss, camposMmss, icone } from './components.js';
import { materialDaSessao, itensDoExercicio } from '../engine/material.js';
import { contasDaSemana, oQueFechou } from '../engine/fecho.js';
import { contasBebe, categoriaDe, ALVOS, resumoBebe, essenciaisFeitos } from '../engine/bebe.js';
import { montarFecho } from './fecho.js';
import { hasPose, mountFigure } from './figure.js';
import { applyAlt } from './views.js';

// ---- passos ----
export function buildSteps(session) {
  const steps = [];
  const push = s => steps.push(s);
  for (const b of session.blocks) {
    if (b.kind === 'hiit' || b.kind === 'circuit') {
      for (let r = 1; r <= b.rounds; r++) {
        b.items.forEach((it, i) => {
          push({ type: 'work', mode: 'time', ex: it.ex, seconds: it.work, label: `Ronda ${r}/${b.rounds}`, block: b.title, load: it.load, next: b.items[i + 1]?.ex || (r < b.rounds ? b.items[0].ex : null) });
          const isLast = i === b.items.length - 1;
          if (!isLast) push({ type: 'rest', seconds: it.rest, label: `Ronda ${r}/${b.rounds}`, next: b.items[i + 1].ex });
          else if (r < b.rounds) push({ type: 'rest', seconds: b.betweenRounds, label: `Fim da ronda ${r}`, next: b.items[0].ex, long: true });
        });
      }
    } else if (b.kind === 'cardio') {
      for (const it of b.items) push({ type: 'work', mode: 'cardio', ex: it.ex, seconds: it.time, label: b.title, note: it.note });
    } else if (b.superserie) {
      // Supersérie: uma série de cada exercício do par, com uma troca curta entre
      // eles, e a pausa a sério só depois do último. É a ordem que muda; o registo
      // e a progressão continuam por exercício.
      const voltas = Math.max(...b.items.map(i => i.sets || 1));
      const fila = [];
      for (let s = 1; s <= voltas; s++) b.items.forEach(it => { if (s <= (it.sets || 1)) fila.push({ it, s }); });
      fila.forEach(({ it, s }, k) => {
        const sides = it.perSide ? ['Lado esquerdo', 'Lado direito'] : [null];
        const label = (it.sets || 1) > 1 ? `Série ${s}/${it.sets}` : b.title;
        for (const side of sides) {
          if (it.time) push({ type: 'work', mode: 'time', ex: it.ex, seconds: it.time, label, side, block: b.title, load: it.load, item: it });
          else push({ type: 'work', mode: 'reps', ex: it.ex, reps: it.reps, label, side, block: b.title, load: it.load, item: it });
        }
        const seg = fila[k + 1];
        const parSeguinte = session.blocks[session.blocks.indexOf(b) + 1];
        if (seg && it.rest) push({ type: 'rest', seconds: it.rest, label: seg.s === s ? 'Troca' : `Pausa · volta ${s}/${voltas}`, next: seg.it.ex });
        else if (!seg && it.rest && parSeguinte?.superserie) push({ type: 'rest', seconds: it.rest, label: 'Próximo par', next: parSeguinte.items[0].ex });
      });
    } else {
      b.items.forEach((it, idx) => {
        const sides = it.perSide ? ['Lado esquerdo', 'Lado direito'] : [null];
        for (let s = 1; s <= (it.sets || 1); s++) {
          for (const side of sides) {
            const label = (it.sets || 1) > 1 ? `Série ${s}/${it.sets}` : b.title;
            if (it.time) push({ type: 'work', mode: 'time', ex: it.ex, seconds: it.time, label, side, block: b.title, load: it.load, item: it });
            else push({ type: 'work', mode: 'reps', ex: it.ex, reps: it.reps, label, side, block: b.title, load: it.load, item: it });
          }
          const lastSet = s === (it.sets || 1);
          const nextEx = lastSet ? b.items[idx + 1]?.ex : it.ex;
          if (it.rest && it.kind === 'strength' && !(lastSet && idx === b.items.length - 1)) push({ type: 'rest', seconds: it.rest, label: lastSet ? 'Próximo exercício' : `Pausa · série ${s}/${it.sets}`, next: nextEx });
        }
      });
    }
  }
  // Primeiro exercício de cada bloco (aquecimento, principal, HIIT, arrefecimento):
  // é aí que o tipo de trabalho muda e ele precisa de uns segundos para ler o que
  // vem. As pausas entre séries não contam como mudança.
  let blocoAnterior = null;
  for (const st of steps) {
    if (st.type !== 'work') continue;
    const bloco = st.block ?? st.label;
    if (bloco !== blocoAnterior) st.inicioBloco = true;
    blocoAnterior = bloco;
  }
  return steps;
}

// Cada evento de progressão dito por palavras. Os dois do teto explicam a saída,
// porque "mais carga" deixou de ser uma opção honesta acima dos halteres que ele tem.
function frase(e) {
  if (e.type === 'level') return `Subiste de nível: ${e.to}`;
  if (e.type === 'load') return `Mais carga: ${e.ex} a ${e.kg} kg`;
  if (e.type === 'reps') return e.teto ? `${e.ex} no teto dos ${e.teto} kg: passa a +${e.bonus} reps` : `${e.ex} no topo da cadeia: passa a +${e.bonus} reps`;
  if (e.type === 'tempo') return `${e.ex} no topo da cadeia: passa a +${e.bonus} segundos`;
  if (e.type === 'limite') return `${e.ex} é o fim desta cadeia. Não tenho nada mais difícil para te dar aqui.`;
  if (e.type === 'menos') return `Custou demasiado: ${e.ex} desce para ${e.kg} kg`;
  if (e.type === 'comprar') return `${e.ex} chegou ao fim do que ${e.teto} kg dão. É aqui que compensa comprar mais peso.`;
  return 'Progresso registado';
}

// `soRegistar`: o treino já foi feito sem o telemóvel (uma corrida, quase sempre)
// e só falta registá-lo. Vai direto ao ecrã de registo, sem passos guiados — e sem
// ficar marcado como interrompido, que era o que acontecia a quem saía a meio da
// sessão guiada só para chegar ao registo.
export function mountSession(root, nav, dateISO, altIndex, { soRegistar = false } = {}) {
  const state = getState();
  // sessionFor já aplica as trocas por versão em casa guardadas para o dia
  const session = applyAlt(sessionFor(state, new Date(dateISO)), altIndex);

  const steps = buildSteps(session);

  // ---- o que vem a seguir, e quando arrumar ----
  // Ele treina numa divisão à parte: ver o que falta serve para ir arrumando nos
  // descansos. O tipo de bloco decide o material (a cadeira dos alongamentos não conta).
  const kindDe = Object.fromEntries(session.blocks.map(b => [b.title, b.kind]));
  const blocoDe = st => st.block ?? st.label;
  const materialDe = st => (st?.type === 'work' ? itensDoExercicio(st.ex, kindDe[blocoDe(st)]) : []);
  const ultimoUso = new Map(); // material -> último passo de trabalho que o usa
  steps.forEach((st, k) => { for (const m of materialDe(st)) ultimoUso.set(m.id, { k, m }); });

  // material cujo último uso foi no exercício que acabou agora
  function paraArrumar(k) {
    let j = k - 1;
    while (j >= 0 && steps[j].type !== 'work') j--;
    return j < 0 ? [] : [...ultimoUso.values()].filter(u => u.k === j).map(u => u.m);
  }

  // os próximos dois exercícios diferentes, sem repetir o atual nem o da pausa
  function proximos(k) {
    const atual = steps[k];
    const fora = new Set([atual.ex?.id, atual.type === 'rest' ? atual.next?.id : null].filter(Boolean));
    const lista = [];
    for (let j = k + 1; j < steps.length && lista.length < 2; j++) {
      const st = steps[j];
      if (st.type !== 'work' || fora.has(st.ex.id) || lista.some(x => x.ex.id === st.ex.id)) continue;
      lista.push(st);
    }
    return lista;
  }

  function rodape(k) {
    const st = steps[k];
    const arrumar = paraArrumar(k);
    const lista = proximos(k);
    const temAgora = new Set(materialDe(st).map(m => m.id));
    const nome = p => {
      // ícone só quando esse exercício pede material que o atual não usa
      const novo = materialDe(p).filter(m => !temAgora.has(m.id));
      return `<span class="seg-ex">${novo.map(m => icone(m.icon)).join('')}${esc(p.ex.name)}</span>`;
    };
    return `${arrumar.length ? `<p class="srun-arrumar">${icone('check')}<span>Já podes arrumar: <strong>${esc(arrumar.map(m => m.nome.toLowerCase()).join(', '))}</strong></span></p>` : ''}
      <button type="button" class="srun-seguir" data-lista aria-label="Ver o treino todo">
        <span class="seg-k">${lista.length ? (st.type === 'rest' ? 'Depois' : 'A seguir') : 'Fim à vista'}</span>
        <span class="seg-l">${lista.length ? lista.map(nome).join('<i aria-hidden="true">·</i>') : 'Último exercício do treino'}</span>
        <span class="seg-go" aria-hidden="true">›</span>
      </button>`;
  }

  // O treino todo, por blocos. Abre por cima e para o relógio, como os detalhes.
  function showLista() {
    const jaParado = !!timer?.paused;
    timer?.pause();
    const grupos = [];
    steps.forEach((st, k) => {
      if (st.type !== 'work') return;
      const b = blocoDe(st);
      let g = grupos[grupos.length - 1];
      if (!g || g.bloco !== b) { g = { bloco: b, ent: [] }; grupos.push(g); }
      let e = g.ent.find(x => x.ex.id === st.ex.id);
      if (!e) { e = { st, ex: st.ex, first: k, last: k }; g.ent.push(e); }
      e.last = k;
    });
    // numa pausa, o "agora" é o exercício para onde a pausa leva
    let ref = i;
    while (ref < steps.length - 1 && steps[ref].type !== 'work') ref++;
    const estado = e => (e.last < ref ? 'feito' : e.first <= ref ? 'agora' : 'falta');
    const ultimosDe = e => [...ultimoUso.values()].filter(u => u.k >= e.first && u.k <= e.last).map(u => u.m.nome.toLowerCase());
    const dlg = document.createElement('div');
    dlg.className = 'sheet';
    dlg.innerHTML = `<div class="sheet-body lista-treino">
      <div class="sheet-handle"></div>
      <h3>${esc(session.title)}</h3>
      ${grupos.map(g => `<section><h4>${esc(g.bloco)}</h4><ol>${g.ent.map(e => {
        const ult = ultimosDe(e);
        return `<li class="lst-${estado(e)}">
          <span class="lst-nome">${esc(e.ex.name)}</span>
          <span class="lst-mat">${materialDe(e.st).map(m => icone(m.icon)).join('')}</span>
          ${ult.length && estado(e) !== 'feito' ? `<small>último uso: ${esc(ult.join(', '))}</small>` : ''}
        </li>`;
      }).join('')}</ol></section>`).join('')}
      <button class="btn btn-primary" data-close>Voltar ao treino</button>
    </div>`;
    root.appendChild(dlg);
    dlg.querySelector('.lst-agora')?.scrollIntoView({ block: 'center' });
    const close = () => { dlg.remove(); if (!jaParado) timer?.resume(); };
    dlg.querySelector('[data-close]').addEventListener('click', close);
    dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  }
  let i = 0;
  let timer = null;
  let figOff = null;
  const startedAt = Date.now();
  const results = {};
  let finished = false;

  if (!soRegistar) { unlockAudio(); keepAwake(true); }

  function stopTimer() { if (timer) { timer.stop(); timer = null; } }

  // Antes do primeiro exercício: o que levar para a divisão onde ele treina. Os
  // vistos são só para ele ir marcando enquanto junta as coisas; não bloqueiam nada.
  const material = materialDaSessao(session);
  function renderMaterial() {
    const halteres = material.find(m => m.montar);
    root.innerHTML = `
      <header class="srun-top">
        <button class="iconbtn" data-exit-material aria-label="Sair">✕</button>
        <span class="srun-count">Antes de começar</span>
      </header>
      <div class="srun mat">
        <div class="srun-kicker">${esc(session.title)} · ${session.estMinutes} min</div>
        <h2 class="srun-title">Leva contigo</h2>
        <p class="mat-sub">Junta tudo antes de ires, para não teres de voltar a meio.</p>
        <ul class="mat-l">${material.map(m => `<li><button type="button" class="mat-i" role="checkbox" aria-checked="false">
          <span class="mat-ic" aria-hidden="true">${icone(m.icon)}</span>
          <span class="mat-t"><strong>${esc(m.nome)}</strong>${m.detalhe ? `<small>${esc(m.detalhe)}</small>` : ''}</span>
          <span class="mat-ok" aria-hidden="true">${icone('check')}</span>
        </button></li>`).join('')}</ul>
        ${halteres ? `<p class="mat-nota">Monta já os halteres nos ${halteres.montar} kg: é o peso do primeiro exercício.</p>` : ''}
        <button class="btn btn-primary btn-big" data-mat-ok>Tenho tudo, começar</button>
      </div>`;
    root.querySelectorAll('.mat-i').forEach(b => b.addEventListener('click', () => {
      const on = b.getAttribute('aria-checked') !== 'true';
      b.setAttribute('aria-checked', String(on));
    }));
    root.querySelector('[data-mat-ok]').addEventListener('click', () => renderStep());
    root.querySelector('[data-exit-material]').addEventListener('click', () => { keepAwake(false); nav.go('home'); });
  }

  // o que este treino faz à semana: dá sentido a guardar
  function weekAfter() {
    const st = getState();
    // No modo recém-nascido não há dias previstos: o que se mostra é a linha da
    // lista semanal que este treino fecha.
    if (session.bebe) {
      const cat = categoriaDe(session.type);
      if (!cat) return '';
      const n = contasBebe(st, dateISO, dateISO)[cat] + 1;
      return `<div class="stat"><span class="stat-n">${n}<small>/${ALVOS[cat]}</small></span><span class="stat-l">${{ forca: 'força', cardio: 'cardio', mob: 'mobilidade' }[cat]} na semana</span></div>`;
    }
    const wk = buildWeek(st, new Date(dateISO));
    const previstos = wk.sessions.filter(x => x.type !== 'rest' && !x.extra).length;
    const feitos = wk.sessions.filter(x => !x.extra).filter(x => {
      const l = st.logs.find(y => y.date === x.date);
      return (l && l.completed) || x.date === dateISO;
    }).length;
    return `<div class="stat"><span class="stat-n">${feitos}<small>/${previstos}</small></span><span class="stat-l">na semana</span></div>`;
  }
  function stopFig() { if (figOff) { figOff(); figOff = null; } }
  function mountFigs() {
    stopFig();
    const host = root.querySelector('[data-fig]');
    if (host) figOff = mountFigure(host, host.dataset.fig, { size: 280, maxH: host.classList.contains('srun-illu-sm') ? 168 : 208, period: 3400, animate: getState().profile.animate !== false });
  }

  function renderStep() {
    stopTimer();
    aEspera = false;
    if (i >= steps.length) { finish(); return; }
    const st = steps[i];
    const pct = i / steps.length;
    const ex = st.ex || st.next;
    const header = `
      <header class="srun-top">
        <button class="iconbtn" data-exit aria-label="Sair">✕</button>
        <div class="srun-progress"><div style="width:${(pct * 100).toFixed(1)}%"></div></div>
        <span class="srun-count">${i + 1}/${steps.length}</span>
      </header>`;

    if (st.type === 'rest') {
      root.innerHTML = `${header}
        <div class="srun srun-rest">
          <div class="srun-kicker">${esc(st.label)}</div>
          <div class="srun-timer srun-timer-rest">
            ${timerRing('sky')}
            <div class="srun-timer-in">
              <div class="srun-big" data-clock>${fmt(st.seconds)}</div>
              <div class="srun-sub">pausa</div>
            </div>
          </div>
          ${st.next ? `<div class="srun-next"><span class="muted">A seguir</span><strong>${esc(st.next.name)}</strong><div class="srun-next-thumb">${illustration(st.next, 124)}</div></div>` : ''}
          <div class="srun-actions">
            <button class="btn btn-ghost" data-add="-10">−10s</button>
            <button class="btn btn-ghost" data-pause>Pausar</button>
            <button class="btn btn-ghost" data-add="10">+10s</button>
          </div>
          <button class="link srun-skip" data-next>Saltar pausa</button>
          ${rodape(i)}
        </div>`;
      timer = countdown(st.seconds, {
        tone: 'rest',
        onTick: s => { const c = root.querySelector('[data-clock]'); if (c) c.textContent = fmt(s); },
        onFrame: f => setRing(root, f),
        onDone: () => advance(),
      });
    } else if (st.mode === 'cardio') {
      const kicker = st.label && st.label.toLowerCase() !== st.ex.name.toLowerCase() ? st.label : 'Bloco principal';
      root.innerHTML = `${header}
        <div class="srun srun-cardio">
          <div class="srun-kicker">${esc(kicker)}</div>
          <h2 class="srun-title">${esc(st.ex.name)}</h2>
          <div class="srun-timer srun-timer-lg">
            ${timerRing('sky')}
            <div class="srun-timer-in"><div class="srun-big" data-clock>${fmtLong(st.seconds)}</div></div>
          </div>
          <p class="srun-note">${esc(st.note || '')}</p>
          <ul class="cues">${st.ex.cues.map(c => `<li>${esc(c)}</li>`).join('')}</ul>
          <div class="srun-actions">
            <button class="btn btn-ghost" data-pause>${st.inicioBloco ? 'Começar' : 'Pausar'}</button>
            <button class="btn btn-ghost" data-add="300">+5 min</button>
          </div>
          <button class="btn btn-primary btn-big" data-next>Terminei</button>
          ${rodape(i)}
        </div>`;
      timer = countdown(st.seconds, {
        tone: 'work',
        onTick: s => { const c = root.querySelector('[data-clock]'); if (c) c.textContent = fmtLong(s); },
        onFrame: f => setRing(root, f),
        onDone: () => { beep('done'); },
      });
      if (st.inicioBloco) esperarInicio();
    } else {
      const isTime = st.mode === 'time';
      const rx = isTime ? `${st.seconds}s` : (st.reps ? (st.reps[0] === st.reps[1] ? `${st.reps[0]} reps` : `${st.reps[0]}–${st.reps[1]} reps`) : '');
      const load = st.load?.kg ? `<span class="pill pill-load">${st.load.kg} kg</span>` : (st.load ? `<span class="pill">${esc(st.load.note)}</span>` : '');
      root.innerHTML = `${header}
        <div class="srun srun-work">
          <div class="srun-kicker">${esc(st.label)}${st.side ? ` · ${esc(st.side)}` : ''}</div>
          <h2 class="srun-title">${esc(st.ex.name)}</h2>
          <div class="srun-illu${isTime ? ' srun-illu-sm' : ''}" data-info role="button" tabindex="0" aria-label="Ver detalhes do exercício">
            ${hasPose(st.ex.id) ? `<div data-fig="${st.ex.id}" class="${isTime ? 'srun-illu-sm' : ''}"></div>` : illustration(st.ex, isTime ? 130 : 150)}
            <span class="srun-info">i</span>
          </div>
          ${isTime ? `
          <div class="srun-timer srun-timer-sm">
            ${timerRing('mint')}
            <div class="srun-timer-in"><div class="srun-big" data-clock>${relogio(st.seconds)}</div></div>
          </div>
          ` : `<div class="srun-big srun-reps">${esc(rx)}</div>`}
          <div class="srun-chips">${load}${st.ex.tempo ? `<span class="pill">${esc(st.ex.tempo)}</span>` : ''}</div>
          <ul class="cues">${st.ex.cues.slice(0, 3).map(c => `<li>${esc(c)}</li>`).join('')}</ul>
          ${isTime && st.inicioBloco ? `<p class="srun-novo">Novo bloco: o relógio espera por ti.</p>` : ''}
          ${isTime ? `<div class="srun-actions"><button class="btn ${st.inicioBloco ? 'btn-primary' : 'btn-ghost'}" data-pause>${st.inicioBloco ? 'Começar' : 'Pausar'}</button><button class="btn btn-ghost" data-add="10">+10s</button></div>` : ''}
          ${isTime
            ? `<button class="link srun-skip" data-next>Saltar exercício</button>`
            : `<button class="btn btn-primary btn-big" data-next>Feito</button>`}
          ${st.item?.homeAlt ? `<button class="btn btn-ghost" data-swap-now="${st.ex.id}" data-alt="${st.item.homeAlt.id}">Trocar por ${esc(st.item.homeAlt.name)}</button>` : ''}
          ${rodape(i)}
        </div>`;
      if (isTime) {
        if (!st.inicioBloco) beep('go');
        timer = countdown(st.seconds, {
          tone: 'work',
          onTick: s => { const c = root.querySelector('[data-clock]'); if (c) c.innerHTML = relogio(s); },
          onFrame: f => setRing(root, f),
          onDone: () => advance(),
        });
        if (st.inicioBloco) esperarInicio();
      }
      if (st.item?.kind === 'strength') results[st.ex.id] = results[st.ex.id] || { done: true, top: true, rpe: null, kg: st.load?.kg ?? null };
    }
    bind();
    mountFigs();
  }

  function bind() {
    root.querySelector('[data-exit]')?.addEventListener('click', () => {
      if (confirm('Sair da sessão? O que já fizeste pode ser registado no fim.')) { finish(true); }
    });
    root.querySelector('[data-next]')?.addEventListener('click', () => advance());
    root.querySelector('[data-lista]')?.addEventListener('click', () => showLista());
    root.querySelector('[data-pause]')?.addEventListener('click', e => {
      if (!timer) return;
      if (aEspera) {
        // o arranque de um bloco: o sinal de partida só soa quando ele carrega
        aEspera = false;
        beep('go');
        timer.resume();
        e.target.textContent = 'Pausar';
        e.target.classList.replace('btn-primary', 'btn-ghost');
        root.querySelector('.srun-novo')?.remove();
        return;
      }
      if (timer.paused) { timer.resume(); e.target.textContent = 'Pausar'; } else { timer.pause(); e.target.textContent = 'Continuar'; }
    });
    root.querySelectorAll('[data-add]').forEach(b => b.addEventListener('click', () => {
      timer?.add(Number(b.dataset.add));
      const st = steps[i]; const c = root.querySelector('[data-clock]');
      if (c && st) { /* o tick seguinte atualiza */ }
    }));
    root.querySelector('[data-swap-now]')?.addEventListener('click', e => {
      const from = e.currentTarget.dataset.swapNow, to = e.currentTarget.dataset.alt;
      update(s => { s.swaps[dateISO] = { ...(s.swaps[dateISO] || {}), [from]: to }; });
      for (const st of steps) { if (st.ex?.id === from) st.ex = BY_ID[to]; if (st.next?.id === from) st.next = BY_ID[to]; }
      toast('Trocado pela versão em casa');
      renderStep();
    });
    const info = root.querySelector('[data-info]');
    if (info) {
      const open = () => showInfo(steps[i].ex);
      info.addEventListener('click', open);
      info.addEventListener('keydown', e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); open(); } });
    }
  }

  // Relógio parado à espera de "Começar", no primeiro exercício de cada bloco.
  let aEspera = false;
  function esperarInicio() { aEspera = true; timer.pause(); }

  function showInfo(ex) {
    // se já estava parado (pausa dele ou à espera de começar), fechar não o arranca
    const jaParado = !!timer?.paused;
    timer?.pause();
    const dlg = document.createElement('div');
    dlg.className = 'sheet';
    dlg.innerHTML = `<div class="sheet-body">
      <div class="sheet-handle"></div>
      <h3>${esc(ex.name)}</h3>
      <p class="muted">${esc(ex.nameEn)} · ${esc(ex.muscles.join(' · '))}</p>
      <ol class="steps">${ex.cues.map(c => `<li>${esc(c)}</li>`).join('')}</ol>
      ${ex.mistakes.length ? `<h4>Erros comuns</h4><ul class="mistakes">${ex.mistakes.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
      <a class="btn btn-yt" href="${ytUrl(ex)}" target="_blank" rel="noopener">▶ Ver vídeo</a>
      <button class="btn btn-primary" data-close>Voltar à sessão</button>
      ${hasPose(ex.id) ? `<button class="link srun-flag" data-flag>${figuraMarcada(ex.id) ? 'Figura marcada como errada — desmarcar' : 'Esta figura está mal'}</button>` : ''}
    </div>`;
    root.appendChild(dlg);
    const close = () => { dlg.remove(); if (!jaParado) timer?.resume(); };
    dlg.querySelector('[data-close]').addEventListener('click', close);
    // Marcar no meio do treino tem de ser um toque e ficar ali: nada de escrever nem
    // de sair do exercício. A nota, se ele quiser, escreve-se depois no Perfil.
    dlg.querySelector('[data-flag]')?.addEventListener('click', e => {
      const on = marcarFigura(ex.id);
      e.target.textContent = on ? 'Figura marcada como errada — desmarcar' : 'Esta figura está mal';
      toast(on ? 'Figura marcada. Fica no Perfil.' : 'Marca removida');
    });
    dlg.addEventListener('click', e => { if (e.target === dlg) close(); });
  }

  function advance() { stopTimer(); i += 1; renderStep(); }

  // ---- registo ----
  function finish(early = false) {
    if (finished) return;
    finished = true;
    stopTimer();
    stopFig();
    keepAwake(false);
    if (!soRegistar) beep('done');
    // Tempo que a app viu passar. Numa corrida feita sem telemóvel é só o tempo de
    // registar — por isso, mais abaixo, ganha o tempo que ele escreve se for maior.
    const minutes = Math.max(1, Math.round((Date.now() - startedAt) / 60000));
    const strength = session.blocks.flatMap(b => b.kind === 'strength' ? b.items : []);
    const cardio = session.blocks.flatMap(b => b.kind === 'cardio' ? b.items : [])[0];
    const isInterval = session.blocks.some(b => b.kind === 'hiit' || b.kind === 'circuit');
    // Os exercícios de pernas que carregam o joelho. As cadeias deles sobem como as
    // outras; o que as trava é ele dizer que o joelho se queixou.
    const pernas = strength.filter(it => it.ex.knee === 'care');
    root.innerHTML = `
      <header class="srun-top"><span class="srun-count">Registo</span></header>
      <div class="srun srun-log">
        <div class="srun-kicker">${soRegistar ? 'Registar treino feito' : early ? 'Sessão interrompida' : 'Sessão terminada'}</div>
        <h2 class="srun-title">${esc(session.title)}</h2>
        <div class="stats">${cardio && soRegistar ? '' : `<div class="stat"><span class="stat-n">${minutes}</span><span class="stat-l">min</span></div>`}${weekAfter()}</div>
        ${strength.length ? `<ul class="loglist">${strength.map(it => {
          const r = results[it.ex.id] || { done: false, top: true, rpe: null, kg: it.load?.kg ?? null };
          return `<li class="logrow" data-log="${it.ex.id}">
            <div class="logrow-head">
              <label class="toggle"><input type="checkbox" data-done ${r.done ? 'checked' : ''}><span><strong>${esc(it.ex.name)}</strong><small>${esc(prescription(it))}</small></span></label>
            </div>
            <div class="logrow-body">
              ${it.reps ? `<label class="toggle small"><input type="checkbox" data-top ${r.top ? 'checked' : ''}><span>Atingi o topo das reps</span></label>` : ''}
              ${it.ex.load ? `<div class="kg"><button type="button" data-kg="-1">−</button><input type="number" inputmode="decimal" step="0.5" min="0" value="${r.kg ?? ''}" placeholder="kg" data-kg-input><button type="button" data-kg="1">+</button><span>kg</span></div>` : ''}
              <div class="rpe">${RPE.map(x => `<button type="button" class="${r.rpe === x.value ? 'on' : ''}" data-rpe="${x.value}" title="${esc(x.hint)}">${esc(x.label)}</button>`).join('')}</div>
            </div>
          </li>`;
        }).join('')}</ul>` : ''}
        ${isInterval ? `<div class="card"><h4>Como correu?</h4><div class="rpe" data-session-rpe>${RPE.map(x => `<button type="button" data-rpe="${x.value}">${esc(x.label)}</button>`).join('')}</div></div>` : ''}
        ${cardio ? `<div class="card cardio-log">
          <h4>${esc(cardio.ex.name)}</h4>
          <div class="grid2">
            <div class="field"><span>Tempo</span>
              ${camposMmss(cardio.time)}
            </div>
            <label class="field"><span>${cardio.ex.chain === 'swim' ? 'Metros' : 'Km'}</span><input type="number" inputmode="decimal" step="${cardio.ex.chain === 'swim' ? '50' : '0.1'}" placeholder="${cardio.ex.chain === 'swim' ? '800' : '5.0'}" data-c-dist></label>
          </div>
          <div class="rpe" data-cardio-rpe>${RPE.map(x => `<button type="button" data-rpe="${x.value}">${esc(x.label)}</button>`).join('')}</div>
          <label class="toggle small"><input type="checkbox" data-knee-pain><span>O joelho queixou-se</span></label>
        </div>` : ''}
        ${pernas.length ? `<label class="toggle small srun-joelho"><input type="checkbox" data-knee-strength><span>O joelho queixou-se num exercício de pernas</span></label>` : ''}
        <label class="field"><span>Nota (opcional)</span><input type="text" data-note placeholder="Como te sentiste"></label>
        <button class="btn btn-primary btn-big" data-save>Guardar treino</button>
        <button class="link srun-discard" data-discard>Sair sem guardar</button>
      </div>`;

    // bindings do registo
    ligarMmss(root);
    root.querySelectorAll('.logrow').forEach(row => {
      const id = row.dataset.log; const r = results[id] = results[id] || { done: false, top: true, rpe: null, kg: null };
      row.querySelector('[data-done]')?.addEventListener('change', e => { r.done = e.target.checked; row.classList.toggle('off', !r.done); });
      row.classList.toggle('off', !r.done);
      row.querySelector('[data-top]')?.addEventListener('change', e => { r.top = e.target.checked; });
      const kgInput = row.querySelector('[data-kg-input]');
      kgInput?.addEventListener('change', () => { r.kg = kgInput.value === '' ? null : Number(kgInput.value); });
      row.querySelectorAll('[data-kg]').forEach(b => b.addEventListener('click', () => {
        const v = (Number(kgInput.value) || 0) + Number(b.dataset.kg); kgInput.value = Math.max(0, v); r.kg = Math.max(0, v);
      }));
      row.querySelectorAll('[data-rpe]').forEach(b => b.addEventListener('click', () => {
        r.rpe = Number(b.dataset.rpe); row.querySelectorAll('[data-rpe]').forEach(x => x.classList.toggle('on', x === b));
      }));
    });
    let sessionRpe = null, cardioRpe = null;
    root.querySelectorAll('[data-session-rpe] [data-rpe]').forEach(b => b.addEventListener('click', () => { sessionRpe = Number(b.dataset.rpe); b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); }));
    root.querySelectorAll('[data-cardio-rpe] [data-rpe]').forEach(b => b.addEventListener('click', () => { cardioRpe = Number(b.dataset.rpe); b.parentElement.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); }));

    root.querySelector('[data-discard]').addEventListener('click', () => nav.go('home'));
    root.querySelector('[data-save]').addEventListener('click', () => {
      const antes = contasDaSemana(getState(), new Date(dateISO));
      const events = applyProgressionAndSave();
      const depois = contasDaSemana(getState(), new Date(dateISO));
      const fechou = oQueFechou(antes, depois);
      if (fechou.semana) { montarFecho(root, nav, new Date(dateISO), { antesFeitos: antes.feitos, events }); return; }
      nav.go('home');
      // O anel do tempo sozinho vale uma linha, não um ecrã: é o menos importante
      // dos três e fecha-se também com treinos mais longos, sem mérito de constância.
      const linhaTempo = fechou.tempo ? `Tempo da semana fechado: ${depois.minsDone} de ${depois.minsPlan} min` : null;
      const avisos = [...events.slice(0, 1), ...(linhaTempo ? [linhaTempo] : [])];
      if (session.bebe) {
        const c = contasBebe(getState(), dateISO);
        avisos.push(essenciaisFeitos(c) && !essenciaisFeitos(contasBebe(getState(), dateISO, dateISO)) ? 'O essencial da semana está feito: duas de força e duas de cardio.' : resumoBebe(c));
      }
      if (!avisos.length) toast('Sessão guardada');
      avisos.forEach((t, k) => setTimeout(() => toast(t), 300 + k * 3000));
    });

    function applyProgressionAndSave() {
      let events = [];
      const log = {
        date: session.date, type: session.type, title: session.title, completed: true, early, minutes,
        results: JSON.parse(JSON.stringify(results)), note: root.querySelector('[data-note]')?.value?.trim() || '',
        sessionRpe,
      };
      if (cardio) {
        const dist = Number(root.querySelector('[data-c-dist]')?.value) || null;
        const unit = cardio.ex.chain === 'swim' ? 'm' : 'km';
        // Minutos e segundos escritos à parte. "75 segundos" vira 1:15 em vez de dar
        // erro: o que ele quis dizer é óbvio e recusar só o obrigava a fazer a conta.
        const seconds = lerMmss(root) || cardio.time;
        log.cardio = { ex: cardio.ex.id, seconds, minutes: seconds / 60, dist, unit, rpe: cardioRpe, kneePain: !!root.querySelector('[data-knee-pain]')?.checked };
        // O tempo que conta na semana é o maior dos dois: o que a app viu e o que ele
        // escreveu. Sem telemóvel ganha o escrito; com a sessão guiada ligada do
        // princípio ao fim, ganha o da app, que inclui aquecimento e alongamentos.
        log.minutosApp = log.minutes;
        log.minutes = Math.max(log.minutes, Math.round(seconds / 60));
        if (log.cardio.kneePain) { update(s => { s.kneeFlag = true; }); events.push('Joelho a queixar-se: a próxima corrida passa a piscina'); }
      }
      // Joelho a queixar-se num treino de força: os exercícios de pernas desse dia não
      // contam para subir (a sequência recomeça) e a semana passa a modo cuidado.
      // É isto que deixa ir esticando as pernas: sobe-se enquanto o joelho deixar.
      if (root.querySelector('[data-knee-strength]')?.checked) {
        log.kneePain = true;
        for (const it of pernas) if (results[it.ex.id]) results[it.ex.id].joelho = true;
        update(s => { s.kneeFlag = true; });
        events.push('Joelho a queixar-se: as pernas não sobem de nível e a semana passa a modo cuidado');
      }
      update(s => {
        const ev = applyProgression(s, session, results);
        events = events.concat(ev.map(frase));
      });
      const doneN = strength.filter(it => results[it.ex.id]?.done).length;
      log.summary = strength.length ? `${doneN} de ${strength.length} exercícios · ${log.minutes} min`
        : log.cardio ? `${mmss(log.cardio.seconds)}${log.cardio.dist ? ` · ${log.cardio.dist} ${log.cardio.unit}` : ''}`
        : `${log.minutes} min`;
      log.events = events;
      saveLog(log);
      return events;
    }
  }

  if (soRegistar) finish(false);
  else if (material.length) renderMaterial();
  else renderStep();
  return () => { stopTimer(); stopFig(); keepAwake(false); };
}

const mmss = sec => `${Math.floor(sec / 60)}:${String(Math.round(sec % 60)).padStart(2, '0')}`;

// "45s" abaixo do minuto; acima, "1:10" já diz a unidade e o "s" ficava a mais
const relogio = sec => (Math.round(sec) >= 60 ? fmt(sec) : `${fmt(sec)}<small>s</small>`);
