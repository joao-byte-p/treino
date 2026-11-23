// Corrigir registos e o temporizador em pausa. Correr: node tools/audit14.mjs
const g = new Map();
globalThis.localStorage = { getItem: k => g.get(k) ?? null, setItem: (k, v) => g.set(k, String(v)), removeItem: k => g.delete(k) };
globalThis.window = { matchMedia: () => ({ matches: false }) };
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

const problemas = [];
const falha = m => problemas.push(m);

// ── 1. o "00" pré-preenchido não se cola ao que ele escreve ────────────────
{
  const { ligarMmss, lerMmss } = await import('../js/ui/components.js');
  const campo = (seg, value) => {
    const ouvintes = {};
    return { value, matches: q => (q === '[data-c-seg]') === seg, select() {}, addEventListener: (t, f) => { ouvintes[t] = f; }, escrever(v) { this.value = v; ouvintes.input?.(); } };
  };
  const min = campo(false, '25'), seg = campo(true, '00');
  const root = { querySelectorAll: () => [min, seg], querySelector: q => (q === '[data-c-min]' ? min : seg) };
  ligarMmss(root);
  seg.escrever('0024');                       // o que o iPhone fazia: "00" + "24"
  if (seg.value !== '24') falha(`segundos "0024" deviam ficar "24", ficaram "${seg.value}"`);
  if (lerMmss(root) !== 25 * 60 + 24) falha(`25:24 deu ${lerMmss(root)} segundos`);
  min.escrever('3025');
  if (min.value !== '025') falha(`minutos com algarismos a mais deviam ficar com os últimos 3, ficaram "${min.value}"`);
}

// ── 2. corrigir um cardio já registado ─────────────────────────────────────
{
  const store = await import('../js/store.js');
  const base = store.defaultState(); base.onboarded = true;
  // o registo estragado: 25:2400 virou 65:00 e a semana contou 65 min
  base.logs = [
    { date: '2026-10-20', completed: true, minutes: 65, updatedAt: 1, results: {}, summary: '65:00 · 5 km', cardio: { ex: 'run-z2', seconds: 3900, minutes: 65, dist: 5, unit: 'km' } },
    // sessão guiada: a app mediu 38 min (aquecimento incluído), a corrida foi 24:10
    { date: '2026-10-21', completed: true, minutes: 38, updatedAt: 1, results: {}, summary: '24:10 · 5 km', cardio: { ex: 'run-z2', seconds: 1450, minutes: 1450 / 60, dist: 5, unit: 'km' } },
  ];
  store.importJSON(JSON.stringify(base));
  store.corrigirCardio('2026-10-20', { seconds: 25 * 60 + 24, dist: 5 });
  const l = store.findLog('2026-10-20');
  if (l.cardio.seconds !== 1524) falha(`tempo corrigido: ${l.cardio.seconds}`);
  if (l.minutes !== 25) falha(`a semana devia passar a contar 25 min, conta ${l.minutes}`);
  if (l.summary !== '25:24 · 5 km') falha(`resumo depois de corrigir: ${l.summary}`);
  if (!(l.updatedAt > 1)) falha('a correção não ficou mais recente, e a sincronização perdia-a');
  store.corrigirCardio('2026-10-21', { seconds: 1440, dist: 5.1 });
  const m = store.findLog('2026-10-21');
  if (m.minutes !== 38) falha(`corrigir a corrida não pode apagar o tempo que a app mediu: ${m.minutes}`);
  if (m.cardio.dist !== 5.1) falha('a distância corrigida não ficou');
  if (store.corrigirCardio('2026-10-20', { seconds: 0 })) falha('aceitou um tempo vazio');
}

// ── 3. somar tempo com o temporizador em pausa mostra-se logo ──────────────
{
  const { countdown } = await import('../js/timer.js');
  let mostrado = null, anel = null;
  const t = countdown(30, { onTick: s => { mostrado = s; }, onFrame: f => { anel = f; } });
  t.pause();
  t.add(10);
  if (mostrado !== 40) falha(`em pausa, +10s devia mostrar 40, mostra ${mostrado}`);
  if (anel !== 1) falha(`com mais tempo do que o inicial o anel devia estar cheio, está ${anel}`);
  t.add(-10); t.add(-10);
  if (mostrado !== 20) falha(`em pausa, −10s −10s devia mostrar 20, mostra ${mostrado}`);
  t.add(-100);
  if (mostrado !== 0) falha(`o tempo em pausa não pode ficar negativo: ${mostrado}`);
  t.stop();
}

// ── 4. dias de força: 40 minutos, e braços todas as semanas ────────────────
{
  const store = await import('../js/store.js');
  const { buildWeek } = await import('../js/engine/planner.js');
  const st = store.defaultState(); st.onboarded = true;
  const seg = store.mondayOf(new Date(2026, 9, 26));
  st.profile.cycleStart = store.iso(seg);
  for (let w = 0; w < 4; w++) {
    const d = new Date(seg); d.setDate(seg.getDate() + w * 7);
    const wk = buildWeek(st, d);
    for (const x of wk.sessions) {
      const ids = x.blocks.flatMap(b => b.items.map(i => i.ex.chain));
      if (x.type === 'forcaB' && !ids.includes('curl')) falha(`semana ${wk.week}: Força B sem curl`);
      if (x.type === 'forcaA' && !ids.includes('triceps')) falha(`semana ${wk.week}: Força A sem tríceps`);
      if (x.type.startsWith('forca') && x.estMinutes < 38) falha(`semana ${wk.week}: ${x.type} com ${x.estMinutes} min, devia ter ~40`);
      if (['cardio', 'hiit'].includes(x.type) && x.estMinutes > 33) falha(`semana ${wk.week}: ${x.type} passou a ${x.estMinutes} min, devia ficar nos 30`);
    }
  }
  // um extra de "parte de cima" com 30 min fica nos 30, não herda os 40 da força
  const { buildExtra } = await import('../js/engine/planner.js');
  const ex = buildExtra(st, store.iso(new Date(seg.getTime() + 5 * 864e5)), 'cima', 30);
  if (ex.estMinutes > 33) falha(`extra de 30 min saiu com ${ex.estMinutes}`);
}

// ── 5. barras desligadas: o remo com halteres continua a ganhar carga ──────
{
  const store = await import('../js/store.js');
  const { applyProgression } = await import('../js/engine/progression.js');
  const { chainLevels } = await import('../js/data/exercises.js');
  const st = store.defaultState();
  st.profile.equipment.bars = false;
  const niveis = chainLevels('row');
  const semBarras = niveis.filter(l => !l.equipment.includes('bars'));
  const topo = semBarras[semBarras.length - 1];
  st.chainLevels.row = topo.level;
  st.loads[topo.id] = 8;
  const sessao = n => ({ date: `2026-11-0${n}`, week: 1, blocks: [{ kind: 'strength', items: [{ ex: topo }] }] });
  let eventos = [];
  for (let n = 1; n <= 9 && !eventos.length; n++) eventos = applyProgression(st, sessao(n), { [topo.id]: { done: true, top: true, rpe: 8, kg: st.loads[topo.id] } });
  if (st.chainLevels.row !== topo.level) falha(`com as barras desligadas o remo subiu para o nível ${st.chainLevels.row}, que é de barras`);
  if (eventos[0]?.type !== 'load') falha(`no topo do que o equipamento permite devia subir a carga, deu: ${JSON.stringify(eventos[0])}`);
  // com as barras ligadas, sobe para o nível de barras como antes
  const st2 = store.defaultState();
  st2.chainLevels.row = topo.level;
  eventos = [];
  for (let n = 1; n <= 9 && !eventos.length; n++) eventos = applyProgression(st2, sessao(n), { [topo.id]: { done: true, top: true, rpe: 8, kg: 8 } });
  if (eventos[0]?.type !== 'level') falha('com barras ligadas o remo devia subir de nível');
}

// ── 6. o relógio espera só no primeiro exercício de cada bloco ─────────────
{
  const store = await import('../js/store.js');
  const { buildWeek } = await import('../js/engine/planner.js');
  const { buildSteps } = await import('../js/ui/session.js');
  const st = store.defaultState(); st.onboarded = true;
  const seg = store.mondayOf(new Date(2026, 9, 26)); st.profile.cycleStart = store.iso(seg);
  const hiit = buildWeek(st, seg).sessions.find(x => x.type === 'hiit');
  const passos = buildSteps(hiit);
  const trabalho = passos.filter(p => p.type === 'work');
  const blocos = hiit.blocks.filter(b => b.items.length).length;
  const aEspera = trabalho.filter(p => p.inicioBloco);
  if (aEspera.length !== blocos) falha(`${blocos} blocos e ${aEspera.length} exercícios à espera de começar`);
  if (!trabalho[0].inicioBloco) falha('o primeiro exercício da sessão devia esperar');
  const hiitPassos = trabalho.filter(p => hiit.blocks.find(b => b.kind === 'hiit')?.title === p.block);
  if (hiitPassos.filter(p => p.inicioBloco).length !== 1) falha('dentro do HIIT, só o primeiro exercício da primeira ronda devia esperar');
}

// ── 7. HIIT: entre rondas descansa-se o mesmo que entre exercícios ─────────
{
  const store = await import('../js/store.js');
  const { buildWeek } = await import('../js/engine/planner.js');
  const st = store.defaultState(); st.onboarded = true;
  const seg = store.mondayOf(new Date(2026, 9, 26)); st.profile.cycleStart = store.iso(seg);
  for (let w = 0; w < 4; w++) {
    const d = new Date(seg); d.setDate(seg.getDate() + w * 7);
    const wk = buildWeek(st, d);
    const h = wk.sessions.find(x => x.type === 'hiit');
    const b = h.blocks.find(x => x.kind === 'hiit');
    if (b.betweenRounds !== b.items[0].rest) falha(`semana ${wk.week}: ${b.betweenRounds}s entre rondas e ${b.items[0].rest}s entre exercícios`);
    if (wk.week !== 4 && b.items.length < 6) falha(`semana ${wk.week}: o tempo poupado devia dar 6 exercícios, deu ${b.items.length}`);
    if (h.estMinutes > 32) falha(`semana ${wk.week}: HIIT com ${h.estMinutes} min, passou dos 30`);
  }
}

// ── 8. deload mantém a carga; joelho a queixar-se trava as pernas ──────────
{
  const store = await import('../js/store.js');
  const { buildWeek } = await import('../js/engine/planner.js');
  const { applyProgression } = await import('../js/engine/progression.js');
  const { BY_ID } = await import('../js/data/exercises.js');
  const st = store.defaultState(); st.onboarded = true;
  const seg = store.mondayOf(new Date(2026, 9, 26)); st.profile.cycleStart = store.iso(seg);
  st.loads['goblet-squat'] = 10;
  const d4 = new Date(seg); d4.setDate(seg.getDate() + 21);
  const fA = buildWeek(st, d4).sessions.find(x => x.type === 'forcaA');
  const goblet = fA.blocks.flatMap(b => b.items).find(i => i.ex.id === 'goblet-squat');
  if (goblet?.load?.kg !== 10) falha(`no deload a carga devia manter-se nos 10 kg, ficou ${goblet?.load?.kg}`);
  const fA1 = buildWeek(st, seg).sessions.find(x => x.type === 'forcaA');
  const s1 = fA1.blocks.flatMap(b => b.items).find(i => i.ex.id === 'goblet-squat')?.sets;
  if (!(goblet.sets < s1)) falha(`no deload devia haver menos séries: ${goblet.sets} contra ${s1}`);

  const gob = BY_ID['goblet-squat'];
  const sess = n => ({ date: `2026-11-1${n}`, week: 1, blocks: [{ kind: 'strength', items: [{ ex: gob }] }] });
  const t = store.defaultState();
  applyProgression(t, sess(1), { 'goblet-squat': { done: true, top: true, rpe: 8, kg: 10 } });
  if (t.chainStreak.squat !== 1) falha('uma sessão boa devia contar 1');
  applyProgression(t, sess(2), { 'goblet-squat': { done: true, top: true, rpe: 8, kg: 10, joelho: true } });
  if (t.chainStreak.squat !== 0) falha('joelho a queixar-se devia recomeçar a sequência das pernas');
  if ((t.chainLevels.squat || 1) !== 1) falha('com o joelho a queixar-se não podia subir de nível');
}

// ── 9. material: só o que se leva, com os pesos, e nada num dia de corrida ─
{
  const store = await import('../js/store.js');
  const { buildWeek } = await import('../js/engine/planner.js');
  const { materialDaSessao } = await import('../js/engine/material.js');
  const st = store.defaultState(); st.onboarded = true;
  const seg = store.mondayOf(new Date(2026, 9, 26)); st.profile.cycleStart = store.iso(seg);
  st.loads['goblet-squat'] = 10; st.loads['db-press-seated'] = 8;
  const sem = buildWeek(st, seg).sessions;
  const fA = materialDaSessao(sem.find(x => x.type === 'forcaA'));
  const hal = fA.find(m => m.id === 'dumbbells');
  if (!hal) falha('Força A sem halteres na lista');
  else {
    if (!/8.*10 kg/.test(hal.detalhe)) falha(`pesos dos halteres: "${hal.detalhe}"`);
    if (!hal.montar) falha('falta o peso a montar primeiro');
  }
  if (!fA.some(m => m.id === 'board')) falha('Força A sem a push-up board');
  if (fA.some(m => ['body', 'wall', 'run', 'bars', 'pool', 'court'].includes(m.id))) falha('a lista inclui sítios ou o próprio corpo');
  const corrida = sem.find(x => x.type === 'cardio' && x.blocks.some(b => b.items?.some(i => i.ex?.chain === 'run')));
  if (corrida && materialDaSessao(corrida).length) falha(`dia de corrida com material: ${materialDaSessao(corrida).map(m => m.nome)}`);
  const hiit = materialDaSessao(sem.find(x => x.type === 'hiit'));
  if (!hiit.some(m => m.id === 'rope')) falha('HIIT com corda sem a corda na lista');
  const nomes = fA.map(m => m.id);
  if (new Set(nomes).size !== nomes.length) falha('material repetido na lista');
}

// ── 10. halteres de 10 kg: teto corrigido uma vez, cargas impossíveis baixam ─
{
  const store = await import('../js/store.js');
  const velho = store.defaultState();
  delete velho.profile.halteresRevistos; velho.profile.dumbbellMaxKg = 12; velho.loads = { 'db-rdl': 12, 'db-curl': 8 };
  store.importJSON(JSON.stringify(velho));
  let p = store.getState().profile;
  if (p.dumbbellMaxKg !== 10) falha(`o teto antigo de 12 kg devia passar a 10, ficou ${p.dumbbellMaxKg}`);
  if (store.getState().loads['db-rdl'] !== 10 || store.getState().loads['db-curl'] !== 8) falha(`cargas depois da correção: ${JSON.stringify(store.getState().loads)}`);
  // um teto escolhido por ele depois da correção não é mexido
  const escolhido = JSON.parse(JSON.stringify(store.getState())); escolhido.profile.dumbbellMaxKg = 12;
  store.importJSON(JSON.stringify(escolhido));
  if (store.getState().profile.dumbbellMaxKg !== 12) falha('a correção voltou a mexer num teto escolhido por ele');
}

// ── 11. banco: supino e remo apoiado alternam; o step-up fica na cadeira ───
{
  const store = await import('../js/store.js');
  const { buildWeek } = await import('../js/engine/planner.js');
  const { BY_ID } = await import('../js/data/exercises.js');
  const { materialDaSessao } = await import('../js/engine/material.js');
  const st = store.defaultState(); st.onboarded = true;
  const seg = store.mondayOf(new Date(2026, 10, 16)); st.profile.cycleStart = store.iso(seg);
  const ids = w => { const d = new Date(seg); d.setDate(seg.getDate() + w * 7); return buildWeek(st, d).sessions.flatMap(x => x.blocks.flatMap(b => b.items.map(i => i.ex.id))); };
  if (!ids(1).includes('db-bench-press')) falha('semana 2 sem supino');
  if (!ids(0).includes('pushup-board')) falha('semana 1 sem flexões na board');
  if (!ids(1).includes('chest-supported-row')) falha('semana 2 sem remo apoiado');
  for (const id of ['step-up', 'slow-step-down']) if (BY_ID[id].equipment.includes('bench')) falha(`${id} não pode ir para o banco: não se sobe para um banco dobrável`);
  for (const id of ['db-row-1arm', 'db-hip-thrust', 'db-press-seated']) if (!BY_ID[id].equipment.includes('bench')) falha(`${id} devia usar o banco`);
  const d2 = new Date(seg); d2.setDate(seg.getDate() + 7);
  const fA = buildWeek(st, d2).sessions.find(x => x.type === 'forcaA');
  if (!materialDaSessao(fA).some(m => m.id === 'bench')) falha('Força A com supino sem o banco na lista do material');
  // sem banco, o plano recua para o que há
  const sem = JSON.parse(JSON.stringify(st)); sem.profile.equipment.bench = false;
  const semIds = (() => { const d = new Date(seg); d.setDate(seg.getDate() + 7); return buildWeek(sem, d).sessions.flatMap(x => x.blocks.flatMap(b => b.items.map(i => i.ex.id))); })();
  if (semIds.some(id => BY_ID[id]?.equipment.includes('bench'))) falha('com o banco desligado ainda aparecem exercícios de banco');
}

// ── 12. discos: só recomenda com dois exercícios presos no teto ────────────
{
  const store = await import('../js/store.js');
  const { recomendacaoDiscos } = await import('../js/engine/discos.js');
  const { applyProgression } = await import('../js/engine/progression.js');
  const { BY_ID } = await import('../js/data/exercises.js');
  const st = store.defaultState();
  st.loads = { 'goblet-squat': 10, 'db-rdl': 10, 'db-curl': 6 };
  st.repBonus = { 'goblet-squat': 2 };
  if (recomendacaoDiscos(st).recomendar) falha('um só exercício preso já recomendou discos');
  st.repBonus['db-rdl'] = 4;
  const r = recomendacaoDiscos(st, new Date(2026, 10, 20));
  if (!r.recomendar || !r.mostrarNaHome) falha('dois exercícios presos no teto deviam recomendar discos');
  if (r.novoTeto !== 20) falha(`4 discos de 5 kg deviam levar a 20 kg por halter, deu ${r.novoTeto}`);
  st.profile.discosAdiadoAte = '2027-01-20';
  if (recomendacaoDiscos(st, new Date(2026, 10, 20)).mostrarNaHome) falha('"Mais tarde" não adiou o aviso na Home');
  // comprou e subiu o teto: a carga volta a subir e as repetições extra saem
  st.profile.dumbbellMaxKg = 20;
  // o push press é o topo da cadeia do press: aí a progressão faz-se por carga
  const pp = BY_ID['db-push-press'];
  st.loads['db-push-press'] = 10; st.repBonus['db-push-press'] = 2; st.chainLevels.press = pp.level;
  const sess = n => ({ date: `2026-12-0${n}`, week: 1, blocks: [{ kind: 'strength', items: [{ ex: pp }] }] });
  let ev = [];
  for (let n = 1; n <= 9 && !ev.some(e => e.type === 'load'); n++) ev = applyProgression(st, sess(n), { 'db-push-press': { done: true, top: true, rpe: 8, kg: st.loads['db-push-press'] } });
  if (st.loads['db-push-press'] !== 12) falha(`depois de subir o teto o push press devia ir a 12 kg, está em ${st.loads['db-push-press']}`);
  if (st.repBonus['db-push-press']) falha('com a carga a subir, as repetições extra deviam sair');
}

// ── 13. modo cuidado: tira tudo o que dobra o joelho com carga, step-down incluído ─
{
  const store = await import('../js/store.js');
  const { buildWeek } = await import('../js/engine/planner.js');
  const { BY_ID } = await import('../js/data/exercises.js');
  const st = store.defaultState(); st.onboarded = true; st.kneeFlag = true;
  const seg = store.mondayOf(new Date(2026, 10, 23));
  for (const w of [0, 1, 2, 3]) {
    st.profile.cycleStart = store.iso(new Date(seg.getTime() - w * 7 * 864e5));
    const sem = buildWeek(st, seg).sessions;
    const ids = sem.flatMap(x => x.blocks.flatMap(b => b.items.map(i => i.ex.id)));
    const maus = ids.filter(id => BY_ID[id].knee === 'care' || id === 'slow-step-down');
    if (maus.length) falha(`modo cuidado (semana ${w + 1}) ainda tem: ${[...new Set(maus)].join(', ')}`);
    if (ids.some(id => id.startsWith('run-'))) falha('modo cuidado com corrida');
    const comParede = sem.find(x => x.blocks.some(b => b.items.some(i => i.ex.pattern === 'knee')));
    if (comParede && !comParede.notes.some(n => /só até meio/.test(n))) falha('isometria de parede em modo cuidado sem a nota do ângulo');
  }
}

console.log('correções, temporizador, força, progressão, blocos, HIIT, joelho, material, halteres, banco, discos e modo cuidado: 13 cenários');
if (problemas.length) { console.log(`${problemas.length} problemas:\n  ` + problemas.join('\n  ')); process.exitCode = 1; }
else console.log('sem problemas');
