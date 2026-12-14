// Modo recém-nascido: fases, lista semanal, proposta do dia, sessões curtas,
// superséries e progressão congelada. Correr: node tools/audit15.mjs
const g = new Map();
globalThis.localStorage = { getItem: k => g.get(k) ?? null, setItem: (k, v) => g.set(k, String(v)), removeItem: k => g.delete(k) };
globalThis.window = { matchMedia: () => ({ matches: false }) };
globalThis.requestAnimationFrame = () => 0;
globalThis.cancelAnimationFrame = () => {};

// relógio que se pode acertar: o motor pergunta "que dia é hoje" em vários sítios
const DataReal = Date;
let AGORA = new DataReal(2027, 0, 13, 9, 0, 0).getTime(); // quarta, 13 de janeiro de 2027
class DataFalsa extends DataReal {
  constructor(...a) { super(...(a.length ? a : [AGORA])); }
  static now() { return AGORA; }
}
globalThis.Date = DataFalsa;
const acertar = s => { const [y, m, d] = s.split('-').map(Number); AGORA = new DataReal(y, m - 1, d, 9, 0, 0).getTime(); };

const { defaultState, iso } = await import('../js/store.js');
const B = await import('../js/engine/bebe.js');
const P = await import('../js/engine/planner.js');
const F = await import('../js/engine/fecho.js');
const { applyProgression } = await import('../js/engine/progression.js');
const { buildSteps } = await import('../js/ui/session.js');

const problemas = [];
const falha = m => problemas.push(m);
let verificacoes = 0;
const certo = (cond, msg) => { verificacoes++; if (!cond) falha(msg); };
const dia = s => { const [y, m, d] = s.split('-').map(Number); return new DataReal(y, m - 1, d); };
const novo = () => { const s = defaultState(); s.onboarded = true; s.profile.cycleStart = '2026-12-07'; return s; };
const registo = (date, type, extra = {}) => ({ date, type, title: type, completed: true, minutes: 15, results: {}, ...extra });

// ── 1. fases: ligar, desligar, engano, saída marcada ───────────────────────
{
  const s = novo();
  acertar('2027-01-13');
  B.ligarBebe(s);
  certo(B.faseBebe(s, '2027-01-13') && !B.faseBebe(s, '2027-01-12'), 'ligar hoje devia valer de hoje em diante, e não ontem');
  B.desligarBebe(s);
  certo(s.fasesBebe.length === 0, 'ligar e desligar no mesmo dia sem treino devia não deixar rasto');

  // experimentar: ligar num dia em que já treinou pelo plano normal, responder às
  // perguntas no dia seguinte e desligar sem guardar nenhum treino do modo
  s.logs.push(registo('2027-01-13', 'forcaA'));
  B.ligarBebe(s);
  acertar('2027-01-14');
  B.responderBebe(s, '2027-01-14', 15, 'bem');
  const cicloAntes = JSON.stringify(P.cycleInfo(s.profile, new DataFalsa(), s));
  B.desligarBebe(s);
  certo(s.fasesBebe.length === 0 && !s.bebe['2027-01-14'], 'experimentar o modo sem guardar um treino dele devia não deixar rasto');
  certo(JSON.stringify(P.cycleInfo(s.profile, new DataFalsa(), s)) === cicloAntes && !P.buildWeek(s, new DataFalsa()).bebe, 'depois de experimentar, a semana e o ciclo deviam estar como antes');
  s.logs.length = 0;

  acertar('2027-01-13');
  B.ligarBebe(s);
  acertar('2027-01-21'); // quinta da semana seguinte
  const f = B.desligarBebe(s);
  certo(f?.ate === '2027-01-25', `desligar a uma quinta devia marcar a saída para segunda 25, marcou ${f?.ate}`);
  certo(!!B.faseBebe(s, '2027-01-24') && !B.faseBebe(s, '2027-01-25'), 'o modo devia durar até domingo e acabar na segunda');
  B.ligarBebe(s);
  certo(s.fasesBebe.length === 1 && s.fasesBebe[0].ate === null, 'voltar a ligar com a saída marcada devia cancelar a saída, sem criar outra fase');

  acertar('2027-01-25'); // segunda, sem treino hoje
  s.logs.push(registo('2027-01-20', 'bebeForca'));
  certo(B.desligarBebe(s)?.ate === '2027-01-25', 'desligar a uma segunda sem treino devia valer já nesse dia');
}

// ── 2. semana no modo: sem faltas, sem planeados, sequência intacta ────────
{
  const s = novo();
  // quatro semanas completas do plano normal antes do bebé (7 dez a 3 jan)
  for (let w = 0; w < 4; w++) {
    acertar(B.soma('2026-12-07', w * 7));
    for (const x of P.buildWeek(s, new DataFalsa()).sessions) if (x.type !== 'rest') s.logs.push(registo(x.date, x.type, { minutes: 30 }));
  }
  acertar('2027-01-04');
  const antes = F.semanasCompletas(s, new DataFalsa()).melhor;
  B.ligarBebe(s);
  acertar('2027-02-17');
  s.logs.push(registo('2027-02-15', 'bebeForca'));
  const wk = P.buildWeek(s, new DataFalsa());
  certo(wk.soBebe && wk.sessions.every(x => x.bebe), 'semana toda no modo devia vir marcada como tal');
  certo(wk.sessions.filter(x => !s.logs.some(l => l.date === x.date)).every(x => x.type === 'rest'), 'dia sem treino no modo devia ser do tipo descanso, para nunca virar falta');
  const c = F.contasDaSemana(s, new DataFalsa());
  certo(c.planeados === 0 && c.minsDone === 15, `semana no modo: planeados ${c.planeados} (devia 0), minutos ${c.minsDone} (devia 15)`);
  const seq = F.semanasCompletas(s, new DataFalsa());
  certo(seq.atual === antes && seq.melhor === antes && antes === 4, `seis semanas no modo não deviam quebrar a sequência: antes ${antes}, agora ${seq.atual}/${seq.melhor}`);

  // sair: semana 1 na segunda da saída, e o ciclo continua a contar
  B.desligarBebe(s); // quarta 17 fev → segunda 22
  acertar('2027-02-22');
  const ci = P.cycleInfo(s.profile, new DataFalsa(), s);
  certo(ci.week === 1 && ci.cycle === 2, `ao sair devia recomeçar na semana 1 do ciclo 2, deu semana ${ci.week} do ciclo ${ci.cycle}`);
  const depois = P.buildWeek(s, new DataFalsa());
  certo(!depois.bebe && depois.sessions.filter(x => x.type !== 'rest').length === 5, 'depois de sair, a semana devia voltar a ter os cinco dias marcados');
  acertar('2027-03-15');
  certo(P.cycleInfo(s.profile, new DataFalsa(), s).week === 4, 'três semanas depois de sair devia ser a semana 4');
}

// ── 3. todas as sessões: cabem no tempo, têm conteúdo, respeitam as regras ──
{
  for (const tipo of Object.keys(B.TIPOS_BEBE)) for (const minutos of B.MINUTOS_BEBE) for (const [sono] of B.SONOS)
    for (const joelho of [false, true]) for (const variante of ['A', 'B']) for (const intenso of [false, true]) {
      if (tipo !== 'bebeForca' && variante === 'B') continue;
      if (tipo === 'bebeHiit' && !intenso) continue;
      if (intenso && (sono === 'mal' || (tipo !== 'bebeHiit' && tipo !== 'bebeCorrida'))) continue;
      const s = novo(); s.kneeFlag = joelho;
      s.loads = { 'goblet-squat': 10, 'db-rdl': 10 };
      const quem = `${tipo} ${minutos} min, sono ${sono}${joelho ? ', joelho' : ''}${tipo === 'bebeForca' ? `, ${variante}` : ''}${intenso ? ', intenso' : ''}`;
      let x;
      try { x = P.buildSessaoBebe(s, '2027-01-13', { tipo, minutos, sono, intenso, variante }); } catch (e) { falha(`${quem}: rebentou (${e.message})`); continue; }
      certo(x.blocks.length > 0 && x.blocks.every(b => b.items.length > 0), `${quem}: sessão sem conteúdo`);
      certo(x.estMinutes <= minutos + 1, `${quem}: pede ${x.estMinutes} min a quem tem ${minutos}`);
      certo(x.estMinutes >= Math.floor(minutos * 0.6), `${quem}: só enche ${x.estMinutes} de ${minutos} min`);
      certo(x.bebe === true && x.type === tipo, `${quem}: sessão sem a marca do modo`);
      const ids = x.blocks.flatMap(b => b.items.map(i => i.ex.id));
      if (joelho) certo(x.blocks.every(b => b.items.every(i => i.ex.knee !== 'care' && i.ex.knee !== 'avoid')), `${quem}: exercício que carrega o joelho em modo cuidado (${ids.join(', ')})`);
      if (tipo === 'bebeForca') {
        const pares = x.blocks.filter(b => b.superserie);
        certo(pares.length >= 2, `${quem}: menos de dois pares (${pares.length})`);
        certo(new Set(ids).size === ids.length, `${quem}: exercício repetido (${ids.join(', ')})`);
        certo(pares.every(b => b.items.every(i => i.sets === b.items[0].sets)), `${quem}: séries diferentes dentro de um par`);
        if (minutos === 10) certo(!x.blocks.some(b => b.kind === 'warmup'), `${quem}: aquecimento à parte em 10 minutos`);
      }
      if (tipo === 'bebeCorrida' && !intenso) certo(ids.every(id => id !== 'run-tempo'), `${quem}: ritmo forte sem ser dia de intenso`);
      // a sessão guiada tem de conseguir conduzi-la, e os passos têm de somar o mesmo tempo
      let passos;
      try { passos = buildSteps(x); } catch (e) { falha(`${quem}: a sessão guiada rebentou (${e.message})`); continue; }
      certo(passos.length > 0 && passos.every(p => p.type === 'rest' ? p.seconds > 0 : !!p.ex), `${quem}: passo vazio na sessão guiada`);
      for (const b of x.blocks.filter(bb => bb.superserie)) {
        const ordem = passos.filter(p => p.type === 'work' && p.block === b.title && p.side !== 'Lado direito').map(p => p.ex.id);
        const [a, c] = b.items.map(i => i.ex.id);
        const esperado = Array.from({ length: b.items[0].sets }, () => [a, c]).flat();
        certo(JSON.stringify(ordem) === JSON.stringify(esperado), `${quem}: ${b.title} não alterna os dois exercícios (${ordem.join(' → ')})`);
        const trocas = passos.filter(p => p.type === 'rest' && p.label === 'Troca' && p.next?.id === c).length;
        certo(trocas === b.items[0].sets, `${quem}: ${b.title} devia ter ${b.items[0].sets} trocas curtas, tem ${trocas}`);
      }
    }
}

// ── 4. a proposta, dia a dia, durante doze semanas ─────────────────────────
{
  let seed = 7;
  const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  for (const perfil of ['todos os dias', 'dia sim dia não', 'ao acaso', 'sempre 10 min', 'noites sempre más', 'joelho']) {
    const s = novo();
    if (perfil === 'joelho') s.kneeFlag = true;
    acertar('2027-01-04');
    B.ligarBebe(s);
    for (let d = 0; d < 84; d++) {
      const hoje = B.soma('2027-01-04', d);
      acertar(hoje);
      const treina = perfil === 'dia sim dia não' ? d % 2 === 0 : perfil === 'ao acaso' ? rnd() < 0.55 : true;
      if (!treina) continue;
      const minutos = perfil === 'sempre 10 min' ? 10 : B.MINUTOS_BEBE[Math.floor(rnd() * 4)];
      const sono = perfil === 'noites sempre más' ? 'mal' : B.SONOS[Math.floor(rnd() * 3)][0];
      const antes = B.contasBebe(s, hoje, hoje);
      const e = B.responderBebe(s, hoje, minutos, sono);
      const x = P.sessionFor(s, new DataFalsa());
      certo(x.type === e.tipo && !x.livre, `${perfil}, ${hoje}: respondeu e o dia não ficou com o treino (${x.type})`);
      const ontem = s.logs.find(l => l.date === B.soma(hoje, -1));
      const ontemIntenso = ontem && (ontem.type === 'bebeHiit' || (ontem.type === 'bebeCorrida' && s.bebe[ontem.date]?.intenso));
      if (e.intenso) {
        certo(sono !== 'mal', `${perfil}, ${hoje}: treino intenso depois de uma noite má`);
        certo(!ontemIntenso, `${perfil}, ${hoje}: dois dias intensos seguidos`);
        certo(antes.intensos < B.MAX_INTENSOS, `${perfil}, ${hoje}: mais de ${B.MAX_INTENSOS} intensos na semana`);
      }
      if (e.tipo === 'bebeHiit') certo(e.intenso, `${perfil}, ${hoje}: HIIT que não conta como intenso`);
      if (minutos === 10) certo(e.tipo === 'bebeForca' || e.tipo === 'bebeMob', `${perfil}, ${hoje}: 10 minutos deram ${e.tipo}`);
      if (s.kneeFlag) certo(x.blocks.every(b => b.items.every(i => i.ex.knee !== 'care')), `${perfil}, ${hoje}: joelho em modo cuidado com ${x.title}`);
      // enquanto faltar força ou cardio, não propõe o que já está cumprido
      if (minutos > 10) {
        const cat = B.categoriaDe(e.tipo);
        const falta = k => antes[k] < B.ALVOS[k];
        if (falta('forca') || falta('cardio')) certo(cat !== 'mob' && falta(cat), `${perfil}, ${hoje}: propôs ${cat} com o essencial por fazer (${B.resumoBebe(antes)})`);
      }
      s.logs.push(registo(hoje, e.tipo, { minutes: minutos }));
      // guardar não muda o treino do dia
      certo(P.sessionFor(s, new DataFalsa()).type === e.tipo, `${perfil}, ${hoje}: depois de guardar, o dia passou a mostrar outro treino`);
      // domingo: quem treinou pelo menos quatro vezes com mais de 10 min fechou o essencial
      if (dia(hoje).getDay() === 0) {
        const c = B.contasBebe(s, hoje);
        const grandes = s.logs.filter(l => l.date >= B.semanaBebe(hoje).de && l.date <= hoje && l.minutes > 10).length;
        if (grandes >= 5) certo(B.essenciaisFeitos(c), `${perfil}, semana de ${B.semanaBebe(hoje).de}: ${grandes} treinos e o essencial ficou por fazer (${B.resumoBebe(c)})`);
        if (perfil === 'todos os dias') certo(c.forca >= 2 && c.cardio >= 2 && c.mob >= 1, `todos os dias, semana de ${B.semanaBebe(hoje).de}: ${B.resumoBebe(c)}`);
      }
    }
    // força A e B alternam
    const forcas = s.logs.filter(l => l.type === 'bebeForca').map(l => s.bebe[l.date]?.variante).filter(Boolean);
    certo(forcas.every((v, k) => k === 0 || v !== forcas[k - 1]), `${perfil}: força A e B não alternaram (${forcas.slice(0, 12).join('')})`);
  }
}

// ── 5. a escolha de um dia que passou sem treino deixa de valer ────────────
{
  const s = novo();
  acertar('2027-01-11'); B.ligarBebe(s);
  acertar('2027-01-12'); B.responderBebe(s, '2027-01-12', 20, 'bem');
  certo(!P.sessionFor(s, new DataFalsa()).livre, 'no próprio dia a resposta devia montar o treino');
  acertar('2027-01-13');
  certo(P.buildWeek(s, new DataFalsa()).sessions[1].livre === true, 'ontem respondeu e não treinou: devia voltar a dia livre');
  // responder hoje para registar o treino de ontem vale
  B.responderBebe(s, '2027-01-12', 20, 'bem');
  certo(!P.buildWeek(s, new DataFalsa()).sessions[1].livre, 'responder hoje sobre ontem devia deixar registar o treino de ontem');
  // trocar o tipo: o HIIT só entra quando o intenso é permitido
  B.responderBebe(s, '2027-01-13', 20, 'mal');
  certo(!B.opcoesBebe(s, '2027-01-13', 'mal').tipos.includes('bebeHiit') && !B.definirTipoBebe(s, '2027-01-13', 'bebeHiit'), 'noite má não devia deixar trocar para HIIT');
  B.responderBebe(s, '2027-01-13', 20, 'bem');
  certo(B.definirTipoBebe(s, '2027-01-13', 'bebeHiit') && s.bebe['2027-01-13'].intenso, 'noite boa devia deixar trocar para HIIT');
}

// ── 6. progressão congelada: mantém, e só desce a pedido ───────────────────
{
  const s = novo();
  s.chainLevels = { squat: 2 }; s.chainStreak = { squat: 5 };
  const pedido = { tipo: 'bebeForca', minutos: 20, sono: 'bem', variante: 'A' };
  const qual = P.buildSessaoBebe(s, '2027-01-13', pedido).blocks.flatMap(b => b.items).find(i => i.ex.chain === 'squat');
  if (qual) s.loads[qual.ex.id] = 10;
  const x = P.buildSessaoBebe(s, '2027-01-13', pedido);
  const itens = x.blocks.flatMap(b => b.kind === 'strength' ? b.items : []);
  const agach = itens.find(i => i.ex.chain === 'squat');
  certo(!!agach?.ex.load, 'a força A devia ter um agachamento com carga para este teste');
  const tudoBem = Object.fromEntries(itens.map(i => [i.ex.id, { done: true, top: true, rpe: 6, kg: i.load?.kg ?? null }]));
  const niveis = JSON.stringify(s.chainLevels), seqs = JSON.stringify(s.chainStreak);
  for (let k = 0; k < 6; k++) applyProgression(s, { ...x, date: B.soma('2027-01-13', k * 3) }, tudoBem);
  certo(JSON.stringify(s.chainLevels) === niveis && JSON.stringify(s.chainStreak) === seqs, 'seis treinos fáceis no modo não deviam mexer em níveis nem em sequências');
  certo(s.loads[agach.ex.id] === (agach.load?.kg ?? s.loads[agach.ex.id]), 'seis treinos fáceis no modo não deviam subir a carga');
  const kg = s.loads[agach.ex.id];
  const duro = { ...tudoBem, [agach.ex.id]: { done: true, top: false, rpe: 10, kg } };
  const ev1 = applyProgression(s, x, duro);
  certo(s.loads[agach.ex.id] === kg - 2 && ev1.some(e => e.type === 'menos'), `esforço máximo devia descer 2 kg (de ${kg} para ${s.loads[agach.ex.id]})`);
  applyProgression(s, x, duro);
  certo(s.loads[agach.ex.id] === kg - 2, 'guardar o mesmo treino outra vez não devia descer a carga de novo');
  const saltou = { ...tudoBem, [agach.ex.id]: { done: false, top: true, rpe: null, kg } };
  applyProgression(s, { ...x, date: '2027-01-20' }, saltou);
  certo(s.loads[agach.ex.id] === kg, 'saltar um exercício (o bebé acordou) não é sinal para descer a carga');
}

// ── 7. semana em que liga o modo a meio: o que já fez conta ────────────────
{
  const s = novo();
  s.logs.push(registo('2027-01-11', 'forcaA', { minutes: 40 }), registo('2027-01-12', 'cardio', { minutes: 30 }));
  acertar('2027-01-13'); B.ligarBebe(s);
  const c = B.contasBebe(s, '2027-01-13');
  certo(c.forca === 1 && c.cardio === 1, `a força e a corrida do início da semana deviam contar para a lista (${B.resumoBebe(c)})`);
  const wk = P.buildWeek(s, new DataFalsa());
  certo(wk.bebe && !wk.soBebe && F.contasDaSemana(s, new DataFalsa()).planeados === 0, 'semana mista: devia contar como semana do modo, sem planeados');
  B.addPasseio(s, '2027-01-13', 30); B.addPasseio(s, '2027-01-13', 15);
  certo(B.contasBebe(s, '2027-01-13').passeios === 45, 'dois passeios no mesmo dia deviam somar');
}

console.log(`modo recém-nascido: ${verificacoes} verificações`);
if (problemas.length) {
  const unicos = [...new Set(problemas)];
  console.log(`${problemas.length} problemas (${unicos.length} diferentes):\n  ` + unicos.slice(0, 40).join('\n  '));
  process.exitCode = 1;
} else console.log('sem problemas');
