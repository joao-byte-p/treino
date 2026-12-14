// Motor de regras: transforma perfil + estado em plano semanal e sessões de 30 minutos.
import { EXERCISES, BY_ID, chainLevels } from '../data/exercises.js';
import { iso, mondayOf } from '../store.js';
import { faseBebe, escolhaBebe } from './bebe.js';

export const WEEKDAYS = ['Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado', 'Domingo'];
export const WEEKDAYS_SHORT = ['Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb', 'Dom'];

// Semana do ciclo (1-4) e número do ciclo, a partir da data de início.
// Pausas (férias, doença, viagem). Guardadas no estado como intervalos inclusivos.
export function emPausa(state, dateISO) {
  return (state?.pausas || []).find(p => dateISO >= p.de && dateISO <= p.ate) || null;
}

// Semanas de ciclo consumidas por pausas antes desta segunda-feira. O ciclo não pode
// andar enquanto ele está fora: senão volta de férias na semana de deload sem ter
// treinado as três anteriores, e com a semana toda marcada como falhada.
// `desde`: só contam os dias de pausa a partir daí (o recomeço depois de uma fase
// do modo recém-nascido não herda as pausas de antes).
function semanasPausadas(state, monday, desde = null) {
  let dias = 0;
  for (const p of state?.pausas || []) {
    let [a, b] = [new Date(p.de), new Date(p.ate)];
    if (Number.isNaN(+a) || Number.isNaN(+b)) continue;
    if (desde && a < desde) a = desde;
    const fim = new Date(Math.min(b, monday - 1)); // só conta o que já passou
    if (fim < a) continue;
    dias += Math.floor((fim - a) / 864e5) + 1;
  }
  return Math.floor(dias / 7);
}

const dataLocal = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };

// Cada fase do modo recém-nascido já terminada reinicia a contagem: o plano normal
// volta na semana 1 (Adaptação) da segunda em que a fase acabou, e não na semana em
// que tinha ficado meses antes. O número do ciclo continua de onde ia.
export function cycleInfo(profile, date = new Date(), state = null) {
  let start = mondayOf(new Date(profile.cycleStart));
  const monday = mondayOf(date);
  let ciclosAntes = 0;
  let recomeco = false;
  for (const f of state?.fasesBebe || []) {
    if (!f.ate) continue;
    const fim = mondayOf(dataLocal(f.ate));
    if (fim > monday || fim <= start) continue;
    const ate = mondayOf(dataLocal(f.de));
    const antes = Math.max(0, Math.round((ate - start) / (7 * 86400000)) - semanasPausadas(state, ate, recomeco ? start : null));
    ciclosAntes += Math.ceil(antes / 4); // um ciclo começado e deixado a meio também conta
    start = fim;
    recomeco = true;
  }
  const brutas = Math.max(0, Math.round((monday - start) / (7 * 86400000)));
  const weeks = Math.max(0, brutas - (state ? semanasPausadas(state, monday, recomeco ? start : null) : 0));
  return { week: (weeks % 4) + 1, cycle: ciclosAntes + Math.floor(weeks / 4) + 1, weeksSinceStart: weeks, monday };
}

// Reinício marcado e ainda por começar: o início do ciclo está numa segunda que
// ainda não chegou. Até lá a semana conta como 1 (ver o Math.max em cycleInfo),
// e na segunda seguinte volta a ser 1 — uma semana 1 repetida.
export function reinicioPendente(profile, date = new Date()) {
  return profile.cycleStart > iso(mondayOf(date)) ? profile.cycleStart : null;
}

// Para onde volta o início do ciclo quando ele cancela um reinício. Se a app
// guardou o início anterior, é esse. Se não (reinícios feitos antes de guardar),
// escolhe o início que mantém o que ele vê agora — esta semana como semana 1 — e
// conta os ciclos desde o primeiro treino, para o número do ciclo não voltar a 1.
export function inicioAoCancelar(state, date = new Date()) {
  const p = state.profile;
  if (p.cycleStartAnterior && p.cycleStartAnterior <= iso(mondayOf(date))) return p.cycleStartAnterior;
  const seg = mondayOf(date);
  const primeiro = (state.logs || []).filter(l => l.completed).map(l => l.date).sort()[0];
  if (primeiro) {
    const [y, m, d] = primeiro.split('-').map(Number);
    const ciclos = Math.floor(Math.round((seg - mondayOf(new Date(y, m - 1, d))) / 864e5) / 28);
    const c = new Date(seg); c.setDate(seg.getDate() - ciclos * 28);
    const candidato = iso(c);
    // com pausas pelo meio as contas mudam: só serve se esta semana continuar a ser a 1
    if (cycleInfo({ ...p, cycleStart: candidato }, date, state).week === 1) return candidato;
  }
  return iso(seg);
}

export const WEEK_FOCUS = {
  1: { label: 'Adaptação', desc: 'Consolidar técnica. Reps na base do intervalo, carga confortável.' },
  2: { label: 'Volume', desc: 'Mesma carga, reps a meio do intervalo. Uma corrida tempo.' },
  3: { label: 'Intensidade', desc: 'Reps no topo do intervalo, mais uma série nos principais. Semana mais dura.' },
  4: { label: 'Deload', desc: 'Menos 40% de volume, a mesma carga. O cansaço sai, a força fica. Bom dia para a piscina.' },
};

// Modelos semanais por objetivo. Cada entrada é um tipo de dia; 'rest' preenche o que sobra.
const TEMPLATES = {
  saude: {
    5: ['forcaA', 'cardio', 'forcaB', 'cardio', 'hiit', 'rest', 'rest'],
    6: ['forcaA', 'cardio', 'forcaB', 'cardio', 'hiit', 'mobilidade', 'rest'],
    7: ['forcaA', 'cardio', 'forcaB', 'cardio', 'hiit', 'mobilidade', 'ativo'],
  },
  musculo: {
    5: ['push', 'pull', 'pernas', 'cardio', 'full', 'rest', 'rest'],
    6: ['push', 'pull', 'pernas', 'cardio', 'full', 'cardio', 'rest'],
    7: ['push', 'pull', 'pernas', 'cardio', 'full', 'cardio', 'mobilidade'],
  },
  gordura: {
    5: ['circuitoA', 'cardio', 'circuitoB', 'cardio', 'hiit', 'rest', 'rest'],
    6: ['circuitoA', 'cardio', 'circuitoB', 'cardio', 'hiit', 'forcaA', 'rest'],
    7: ['circuitoA', 'cardio', 'circuitoB', 'cardio', 'hiit', 'forcaA', 'ativo'],
  },
};

export const DAY_META = {
  forcaA: { title: 'Força A', sub: 'Empurrar · Pernas · Glúteos', tone: 'strength', icon: 'A' },
  forcaB: { title: 'Força B', sub: 'Puxar · Anca · Joelho', tone: 'strength', icon: 'B' },
  push: { title: 'Push', sub: 'Peito · Ombros · Tríceps', tone: 'strength', icon: 'P' },
  pull: { title: 'Pull', sub: 'Costas · Bíceps', tone: 'strength', icon: 'L' },
  pernas: { title: 'Pernas', sub: 'Quadríceps · Glúteos · Isquios', tone: 'strength', icon: 'Q' },
  full: { title: 'Corpo inteiro', sub: 'Compostos pesados', tone: 'strength', icon: 'F' },
  circuitoA: { title: 'Circuito A', sub: 'Densidade · Corpo inteiro', tone: 'circuit', icon: 'C' },
  circuitoB: { title: 'Circuito B', sub: 'Densidade · Corpo inteiro', tone: 'circuit', icon: 'C' },
  hiit: { title: 'HIIT', sub: 'Intervalos sem impacto', tone: 'hiit', icon: 'H' },
  cardio: { title: 'Corrida', sub: 'Zona 2', tone: 'cardio', icon: 'R' },
  mobilidade: { title: 'Mobilidade + Core', sub: 'Lento e intencional', tone: 'mobility', icon: 'M' },
  core: { title: 'Core', sub: 'Anti-extensão · Anti-rotação', tone: 'mobility', icon: 'K' },
  ativo: { title: 'Ativo leve', sub: 'Caminhada · Basket · Piscina', tone: 'mobility', icon: '~' },
  rest: { title: 'Descanso', sub: 'Sono, água, caminhar', tone: 'rest', icon: '·' },
  // modo recém-nascido: sessões montadas no dia, de 10 a 30 minutos
  bebeForca: { title: 'Força curta', sub: 'Corpo inteiro · superséries', tone: 'strength', icon: 'F' },
  bebeCorrida: { title: 'Corrida curta', sub: 'Piso regular', tone: 'cardio', icon: 'R' },
  bebeHiit: { title: 'HIIT curto', sub: 'Intervalos sem impacto', tone: 'hiit', icon: 'H' },
  bebeMob: { title: 'Mobilidade', sub: 'Lento e intencional', tone: 'mobility', icon: 'M' },
};

// ---------- utilitários de seleção ----------
const SAI_EM_MODO_CUIDADO = new Set(['slow-step-down']);

export function allowed(ex, profile, kneeFlag) {
  const eq = profile.equipment || {};
  if (!ex.equipment.every(e => eq[e] !== false)) return false;
  if (profile.kneeSensitive && ex.knee === 'avoid') return false;
  // Modo cuidado (joelho a queixar-se esta semana): sai tudo o que carrega o joelho
  // dobrado — agachamentos, afundos, corrida, saltos, mas também os alongamentos de
  // flexão profunda e o step-down, que é o gesto de descer um degrau. A dor que
  // costuma aparecer é justamente a descer escadas.
  if (kneeFlag && (ex.knee === 'care' || SAI_EM_MODO_CUIDADO.has(ex.id))) return false;
  return true;
}

// Exercício da cadeia ao nível atual, com recuo para o nível permitido mais alto.
export function pickFromChain(chain, state) {
  const levels = chainLevels(chain);
  if (!levels.length) return null;
  const target = Math.min(state.chainLevels[chain] || 1, levels.length);
  for (let l = target; l >= 1; l--) {
    const ex = levels.find(e => e.level === l);
    if (ex && allowed(ex, state.profile, state.kneeFlag)) return ex;
  }
  return null;
}

function pickId(id, state) {
  const ex = BY_ID[id];
  return ex && allowed(ex, state.profile, state.kneeFlag) ? ex : null;
}

function setsForWeek(week, base = 3) {
  return { 1: base, 2: base, 3: base + 1, 4: Math.max(2, base - 1) }[week];
}

function repsForWeek(ex, week, bonus = 0) {
  if (!ex.reps) return null;
  const [lo, hi] = [ex.reps[0] + bonus, ex.reps[1] + bonus];
  const mid = Math.round((lo + hi) / 2);
  return { 1: [lo, mid], 2: [mid, hi], 3: [hi, hi], 4: [lo, lo] }[week];
}

function timeForWeek(ex, week, bonus = 0) {
  if (!ex.time) return null;
  const t = ex.time + bonus;
  return Math.round({ 1: t, 2: t * 1.15, 3: t * 1.3, 4: t * 0.7 }[week] / 5) * 5;
}

function loadHint(ex, state, week) {
  if (!ex.load) return null;
  const last = state.loads[ex.id];
  if (!last) return { kg: null, note: 'Escolhe um peso que permita o topo das reps com boa forma' };
  // Deload: corta-se o volume (menos séries) e mantém-se a carga. É o que os estudos
  // de redução de treino mostram que preserva a força (Bosquet et al. 2007); baixar
  // também o peso tirava ao deload a parte que mantém o que ele ganhou.
  if (week === 4) return { kg: last, note: 'Semana leve: o mesmo peso, menos séries' };
  const teto = state.profile?.dumbbellMaxKg || 10;
  if (last >= teto) return { kg: last, teto: true, note: `No teto dos teus halteres: sobem as reps, não o peso` };
  return { kg: last, note: 'Último peso usado' };
}

function strengthItem(ex, state, week, baseSets) {
  const sets = setsForWeek(week, baseSets ?? ex.sets ?? 3);
  const bonus = (state.repBonus || {})[ex.id] || 0;
  const bonusT = (state.timeBonus || {})[ex.id] || 0;
  return {
    kind: 'strength', ex, sets, repBonus: bonus, timeBonus: bonusT,
    reps: repsForWeek(ex, week, bonus), time: timeForWeek(ex, week, bonusT),
    rest: week === 4 ? Math.round(ex.rest * 0.8) : ex.rest,
    load: loadHint(ex, state, week),
    perSide: !!ex.perSide,
    homeAlt: ex.homeAlt ? BY_ID[ex.homeAlt] : null,
  };
}

function estimateStrengthSeconds(item) {
  const work = item.time ? item.time * (item.perSide ? 2 : 1) : (item.reps ? item.reps[1] * 3.2 * (item.perSide ? 2 : 1) : 40);
  return item.sets * (work + item.rest);
}

// Segundos de um bloco já montado (usado para orçamentar o que resta).
export function blockSeconds(b) {
  if (!b) return 0;
  if (b.kind === 'hiit' || b.kind === 'circuit') {
    return b.rounds * b.items.reduce((a, i) => a + i.work + i.rest, 0) + (b.rounds - 1) * b.betweenRounds;
  }
  if (b.kind === 'cardio') return b.items.reduce((a, i) => a + i.time, 0);
  return b.items.reduce((a, i) => a + (i.kind === 'strength'
    ? estimateStrengthSeconds(i)
    : ((i.time || (i.reps ? i.reps[1] * 3 : 30)) * (i.perSide ? 2 : 1) + 10) * (i.sets || 1)), 0);
}

// Semana de deload treina menos: encurta o orçamento em vez de só cortar séries.
// O João quer sessões pensadas para 30 minutos, nunca abaixo disso.
export const MIN_MINUTOS = 30;

function budgetFor(profile, week, usedSec) {
  // O deload corta o TRABALHO, não o tempo: menos uma série, reps no fundo do
  // intervalo e pausas mais curtas já estão noutros sítios. O tempo que
  // sobra volta em mobilidade, mais abaixo — uma semana leve não é uma semana curta.
  const total = Math.max(MIN_MINUTOS, profile.minutes || 30) * 60 * (week === 4 ? 0.72 : 1);
  return Math.max(5 * 60, total - usedSec);
}

// Mobilidade de reserva para encher o que faltar aos 30 minutos, sobretudo na semana
// de deload. Ordem pensada para o que ele precisa: anca, tornozelo e coluna torácica.
const ENCHER = ['worlds-greatest', 'ninety-ninety', 'thoracic-rotation', 'ankle-mobility', 'deep-squat-hold', 'hamstring-stretch', 'figure-four', 'cat-cow', 'hip-flexor-stretch', 'downdog-cobra', 'diaphragm-breathing', 'hip-circles', 'arm-circles', 'march-in-place', 'bw-squat-warm', 'towel-pull-apart'];

// Estica o arrefecimento até a sessão chegar ao mínimo. Nunca corta nada: só
// acrescenta mobilidade, que é sempre seguro e nunca estraga um deload.
function encherAteMinimo(s, state) {
  if (s.type === 'rest') return;
  const alvo = Math.max(MIN_MINUTOS, state.profile.minutes || 30) * 60;
  const cool = s.blocks.find(b => b.kind === 'cooldown') || s.blocks.filter(b => b.kind === 'mobility').pop();
  if (!cool) return;
  const jaLa = new Set(s.blocks.flatMap(b => b.items.map(i => i.ex.id)));
  // 1.ª passagem: exercícios novos, que é sempre melhor do que repetir.
  for (const id of ENCHER) {
    if (estimateMinutes(s) * 60 >= alvo) return;
    if (jaLa.has(id)) continue;
    const ex = pickId(id, state);
    if (!ex) continue;
    cool.items.push({ kind: 'mobility', ex, sets: 1, reps: ex.reps || null, time: ex.time || null, rest: 0, perSide: !!ex.perSide });
    jaLa.add(id);
  }
  // 2.ª passagem (dias de mobilidade, onde o poço já foi todo usado): segunda série
  // do que lá está, do primeiro para o último, sem passar de duas.
  for (let volta = 0; volta < 2; volta++) {
    for (const it of cool.items) {
      if (estimateMinutes(s) * 60 >= alvo) return;
      if ((it.sets || 1) < 2) it.sets = 2;
    }
    if (!cool.items.some(it => (it.sets || 1) < 2)) break;
  }
}

// Corta séries a partir do fim até caber no tempo disponível.
function fitToBudget(items, budgetSec) {
  let total = items.reduce((s, i) => s + estimateStrengthSeconds(i), 0);
  let idx = items.length - 1;
  let guard = 40;
  while (total > budgetSec && guard-- > 0) {
    const it = items[idx];
    if (it.sets > 2) { it.sets -= 1; total = items.reduce((s, i) => s + estimateStrengthSeconds(i), 0); }
    idx = idx - 1 < 0 ? items.length - 1 : idx - 1;
    if (items.every(i => i.sets <= 2)) break;
  }
  return items;
}

// ---------- blocos ----------
function warmupBlock(ids, state) {
  const items = ids.map(id => pickId(id, state)).filter(Boolean).map(ex => ({
    kind: 'warmup', ex, sets: 1, reps: ex.reps || null, time: ex.time || null, rest: 0, perSide: !!ex.perSide,
  }));
  return { kind: 'warmup', title: 'Aquecimento', items };
}

function cooldownBlock(ids, state) {
  const items = ids.map(id => pickId(id, state)).filter(Boolean).map(ex => ({
    kind: 'mobility', ex, sets: 1, reps: ex.reps || null, time: ex.time || null, rest: 0, perSide: !!ex.perSide,
  }));
  return { kind: 'cooldown', title: 'Arrefecimento', items };
}

// Monta um bloco de força que ENCHE o tempo disponível: junta exercícios da lista
// por ordem de prioridade enquanto couberem e, se sobrar tempo, acrescenta séries.
// `garantir`: cadeias que entram sempre, no fim do bloco, com o tempo reservado antes
// de os principais o gastarem em séries extra. Sem isto o curl e o tríceps eram os
// últimos da fila e, num dia de 30 ou 40 minutos, nunca chegavam a entrar.
function strengthBlock(title, chains, state, week, budgetSec, opts = {}) {
  const minItems = opts.min ?? 3;
  const maxItems = opts.max ?? 7;
  const maxSets = opts.maxSets ?? (week === 4 ? 3 : 5);
  const items = [];
  const used = new Set();
  const fixos = (opts.garantir || []).map(c => pickFromChain(c, state)).filter(Boolean)
    .map(ex => { used.add(ex.id); return strengthItem(ex, state, week, 2); });
  const reservado = fixos.reduce((a, i) => a + estimateStrengthSeconds(i), 0);
  const total = () => items.reduce((a, i) => a + estimateStrengthSeconds(i), 0) + reservado;

  for (const c of chains) {
    if (items.length >= maxItems) break;
    const ex = typeof c === 'string' ? pickFromChain(c, state) : pickId(c.id, state);
    if (!ex || used.has(ex.id)) continue;
    const item = strengthItem(ex, state, week, opts.sets);
    if (items.length >= minItems && total() + estimateStrengthSeconds(item) > budgetSec) break;
    items.push(item);
    used.add(ex.id);
  }

  // sobra tempo: acrescenta séries, sempre ao exercício com menos séries
  let guard = 40;
  while (guard-- > 0) {
    const cand = items.filter(i => i.sets < maxSets).sort((a, b) => a.sets - b.sets)[0];
    if (!cand) break;
    const cost = estimateStrengthSeconds({ ...cand, sets: 1 });
    if (total() + cost > budgetSec) break;
    cand.sets += 1;
  }

  items.push(...fixos);
  fitToBudget(items, budgetSec);
  return { kind: 'strength', title, items };
}

function hiitBlock(state, week, budgetSec) {
  const pool = EXERCISES.filter(e => e.pattern === 'hiit' && allowed(e, state.profile, state.kneeFlag));
  // rotação determinística por semana para variar a ordem sem repetir tudo
  const rotated = [...pool.slice(week % pool.length), ...pool.slice(0, week % pool.length)];
  // Entre rondas descansa-se o mesmo que entre exercícios, como nos HIIT que ele
  // segue. Os 90 s de antes são para sprints no máximo; em 40 s de esforço forte
  // mas não máximo, os 20 s já recuperam, e a pausa curta mantém o coração em cima
  // (Buchheit & Laursen 2013; McRae et al. 2012). O tempo poupado vai para um 6.º
  // exercício e não para mais rondas: mais variedade, menos repetição já cansado.
  const work = 40, rest = 20, between = rest;
  const wantRounds = week === 4 ? 3 : 4;
  // custo real: o último exercício de cada ronda não tem pausa própria, tem a
  // pausa entre rondas, e a última ronda não tem nenhuma
  const custo = (r, n) => r * (n * work + (n - 1) * rest) + (r - 1) * between;
  // prefere manter as rondas e cortar exercícios (6 → 5 → 4) antes de cortar rondas
  let items = [];
  for (const n of [6, 5, 4]) {
    items = rotated.slice(0, n).map(ex => ({ kind: 'interval', ex, work, rest }));
    if (custo(wantRounds, n) <= budgetSec) break;
  }
  const cost = r => custo(r, items.length);
  let rounds = wantRounds;
  while (rounds > 2 && cost(rounds) > budgetSec) rounds -= 1;
  while (rounds < (week === 4 ? 4 : 7) && cost(rounds + 1) <= budgetSec) rounds += 1;
  return { kind: 'hiit', title: `${rounds} rondas · ${work}s trabalho / ${rest}s pausa`, items, rounds, betweenRounds: between };
}

function circuitBlock(title, ids, state, week, budgetSec) {
  const items = ids.map(id => pickId(id, state) || pickFromChain(id, state)).filter(Boolean)
    .map(ex => ({ kind: 'interval', ex, work: 40, rest: 15, load: loadHint(ex, state, week) }));
  const between = 60;
  const per = items.length * 55;
  const cost = r => r * per + (r - 1) * between;
  let rounds = week === 4 ? 2 : (week === 3 ? 4 : 3);
  while (rounds > 2 && cost(rounds) > budgetSec) rounds -= 1;
  while (rounds < (week === 4 ? 3 : 8) && cost(rounds + 1) <= budgetSec) rounds += 1;
  return { kind: 'circuit', title: `${title} · ${rounds} rondas · 40s / 15s`, items, rounds, betweenRounds: between };
}

function cardioBlock(ex, minutes, note) {
  return { kind: 'cardio', title: ex.name, items: [{ kind: 'cardio', ex, time: minutes * 60, note }] };
}

function mobilityBlock(ids, state, budgetSec = Infinity) {
  const all = ids.map(id => pickId(id, state)).filter(Boolean).map(ex => ({
    kind: 'mobility', ex, sets: 1, reps: ex.reps || null, time: ex.time || null, rest: 0, perSide: !!ex.perSide,
  }));
  const cost = it => (it.time || (it.reps ? it.reps[1] * 3 : 30)) * (it.perSide ? 2 : 1) + 10;
  const items = [];
  let sec = 0;
  for (const it of all) {
    if (items.length >= 3 && sec + cost(it) > budgetSec) break;
    items.push(it); sec += cost(it);
  }
  // sobra bastante tempo: segura cada posição duas vezes em vez de deixar folga
  if (items.length && sec * 2 <= budgetSec) { items.forEach(i => { i.sets = 2; }); sec *= 2; }
  return { kind: 'mobility', title: 'Mobilidade', items };
}

// ---------- sessões ----------
// O orçamento de tempo é o que sobra depois do aquecimento e do arrefecimento.
// Os blocos principais ENCHEM esse tempo: mudar 30 para 45 minutos dá mais trabalho,
// não mais folga. A semana de deload encurta o próprio orçamento.
// Dias de força têm a sua própria duração. Em 30 minutos só cabiam três exercícios
// principais, e os braços e os ombros nunca chegavam a entrar.
const DIAS_FORCA = new Set(['forcaA', 'forcaB', 'push', 'pull', 'pernas', 'full']);

function buildSession(type, state, week, dateISO, cardioIndex) {
  if (DIAS_FORCA.has(type) && state.profile.minutesForca > (state.profile.minutes || 0)) {
    state = { ...state, profile: { ...state.profile, minutes: state.profile.minutesForca } };
  }
  const p = state.profile;
  const meta = DAY_META[type];
  const s = { date: dateISO, type, title: meta.title, subtitle: meta.sub, tone: meta.tone, week, blocks: [], notes: [], alternatives: [] };
  const altB = (chainA, chainB) => (week % 2 === 1 ? chainA : chainB);

  // monta aquecimento/arrefecimento primeiro para saber quanto tempo sobra
  const frame = (warm, cool) => {
    const w = warm ? warmupBlock(warm, state) : null;
    const c = cool ? cooldownBlock(cool, state) : null;
    const used = blockSeconds(w) + blockSeconds(c);
    return { w, c, budget: budgetFor(p, week, used) };
  };

  switch (type) {
    case 'forcaA': {
      const f = frame(['arm-circles', 'hip-circles', 'slow-pushup'], ['hip-flexor-stretch', 'downdog-cobra']);
      s.blocks.push(f.w);
      // flexões e supino alternam por semana: a board numa, o banco na outra
      s.blocks.push(strengthBlock('Principal', [altB('pushup', 'chestpress'), 'squat', 'thrust', 'press', 'lateral'], state, week, f.budget * 0.75, { garantir: ['triceps'] }));
      s.blocks.push(strengthBlock('Core', [altB('antiext', 'plank'), altB('sideplank', 'birddog')], state, week, f.budget * 0.25, { sets: 2, min: 1, max: 2, maxSets: 3 }));
      s.blocks.push(f.c);
      break;
    }
    case 'forcaB': {
      const f = frame(['arm-circles', 'towel-pull-apart', 'hip-circles'], ['figure-four', 'hamstring-stretch']);
      s.blocks.push(f.w);
      // remo unilateral e remo com o peito apoiado alternam por semana
      s.blocks.push(strengthBlock('Principal', [altB('row', 'chestrow'), 'hinge', 'lunge', altB('kneeiso', 'stepdown'), 'reardelt', 'pullover', 'backext'], state, week, f.budget * 0.75, { garantir: ['curl'] }));
      s.blocks.push(strengthBlock('Core', [altB('sideplank', 'birddog'), altB('plank', 'antiext')], state, week, f.budget * 0.25, { sets: 2, min: 1, max: 2, maxSets: 3 }));
      s.blocks.push(f.c);
      break;
    }
    case 'push': {
      const f = frame(['arm-circles', 'slow-pushup'], ['thoracic-rotation']);
      s.blocks.push(f.w);
      s.blocks.push(strengthBlock('Principal', ['chestpress', 'pushup', 'press', 'dips', 'pike', 'lateral', 'triceps'], state, week, f.budget));
      s.blocks.push(f.c);
      break;
    }
    case 'pull': {
      const f = frame(['arm-circles', 'towel-pull-apart'], ['cat-cow']);
      s.blocks.push(f.w);
      s.blocks.push(strengthBlock('Principal', ['row', 'chestrow', 'curl', 'pullover', 'reardelt', 'backext', 'hangcore'], state, week, f.budget));
      s.blocks.push(f.c);
      break;
    }
    case 'pernas': {
      const f = frame(['hip-circles', 'bw-squat-warm'], ['hip-flexor-stretch', 'figure-four']);
      s.blocks.push(f.w);
      s.blocks.push(strengthBlock('Principal', ['squat', 'hinge', 'lunge', 'thrust', altB('calf', 'stepdown'), 'kneeiso'], state, week, f.budget));
      s.blocks.push(f.c);
      s.notes.push('Prioridade: joelho alinhado em todas as repetições. Se doer, troca por wall sit.');
      break;
    }
    case 'full': {
      const f = frame(['march-in-place', 'arm-circles', 'hip-circles'], ['worlds-greatest']);
      s.blocks.push(f.w);
      s.blocks.push(strengthBlock('Principal', ['swing', 'pushup', 'row', 'squat', 'antiext', 'press'], state, week, f.budget));
      s.blocks.push(f.c);
      break;
    }
    case 'circuitoA': {
      const f = frame(['march-in-place', 'hip-circles'], ['hip-flexor-stretch', 'diaphragm-breathing']);
      s.blocks.push(f.w);
      s.blocks.push(circuitBlock('Circuito', ['goblet-squat', 'pushup-board', 'db-swing', 'db-row-1arm', 'mountain-climber-slow', 'plank'], state, week, f.budget));
      s.blocks.push(f.c);
      s.notes.push('Perder gordura decide-se na cozinha. O treino mantém o músculo e acelera o resto.');
      break;
    }
    case 'circuitoB': {
      const f = frame(['march-in-place', 'arm-circles'], ['figure-four', 'hamstring-stretch']);
      s.blocks.push(f.w);
      s.blocks.push(circuitBlock('Circuito', ['reverse-lunge', 'db-press-standing', 'db-rdl', 'renegade-row', 'shadow-boxing', 'dead-bug'], state, week, f.budget));
      s.blocks.push(f.c);
      break;
    }
    case 'hiit': {
      const f = frame(['march-in-place', 'hip-circles'], ['diaphragm-breathing']);
      s.blocks.push(f.w);
      s.blocks.push(hiitBlock(state, week, f.budget));
      s.blocks.push(f.c);
      s.notes.push('Sem saltos. Escolhe pesos que aguentes com forma perfeita os 40 segundos inteiros.');
      break;
    }
    case 'cardio': {
      const f = frame(['hip-circles', 'ankle-mobility'], ['hamstring-stretch', 'hip-flexor-stretch']);
      const minutes = Math.max(10, Math.round(f.budget / 60));
      const wantsTempo = cardioIndex === 1 && (week === 2 || week === 3);
      const runsAllowed = p.runsPerWeek ?? 2;
      const deloadSwim = week === 4 && cardioIndex >= 1;
      let ex = BY_ID['run-z2'];
      let note = 'Zona 2: consegues falar. Mais lento do que te apetece.';
      if (cardioIndex >= runsAllowed || state.kneeFlag || deloadSwim) {
        ex = BY_ID['swim-easy'];
        note = state.kneeFlag ? 'Joelho a queixar-se: hoje a piscina substitui a corrida.' : 'Semana de deload ou corridas já feitas: piscina, zero impacto.';
        s.alternatives.push({ label: 'Trocar por corrida zona 2', session: { blockOverride: cardioBlock(BY_ID['run-z2'], minutes, 'Se o joelho permitir.') } });
      } else if (wantsTempo) {
        ex = BY_ID['run-tempo'];
        note = '5 min fáceis · 15 min firmes · 5 min fáceis. Só uma por semana.';
      }
      s.title = ex.chain === 'swim' ? 'Natação' : (ex.id === 'run-tempo' ? 'Corrida tempo' : 'Corrida zona 2');
      s.subtitle = ex.chain === 'swim' ? 'Contínua · zero impacto' : (ex.id === 'run-tempo' ? 'Piso regular · ritmo firme' : 'Piso regular · conversável');
      s.blocks.push(f.w);
      s.blocks.push(cardioBlock(ex, minutes, note));
      s.blocks.push(f.c);
      if (ex.chain !== 'swim') {
        s.alternatives.push({ label: 'Trocar por natação', session: { blockOverride: cardioBlock(BY_ID['swim-easy'], minutes, 'Zero impacto. Boa escolha.') } });
      }
      break;
    }
    case 'mobilidade': {
      const f = frame(null, ['diaphragm-breathing']);
      s.blocks.push(mobilityBlock(['cat-cow', 'worlds-greatest', 'ninety-ninety', 'hip-flexor-stretch', 'thoracic-rotation', 'deep-squat-hold', 'ankle-mobility', 'figure-four', 'hamstring-stretch'], state, f.budget * 0.65));
      s.blocks.push(strengthBlock('Core', ['antiext', 'sideplank', 'birddog', 'plank'], state, week, f.budget * 0.35, { sets: 2, min: 2, max: 4, maxSets: 3 }));
      s.blocks.push(f.c);
      break;
    }
    case 'core': {
      const f = frame(['cat-cow', 'hip-circles'], ['diaphragm-breathing', 'figure-four']);
      s.blocks.push(f.w);
      s.blocks.push(strengthBlock('Core', ['antiext', 'plank', 'sideplank', 'birddog', 'hangcore'], state, week, f.budget, { sets: 3, min: 3, max: 5, maxSets: 3 }));
      s.blocks.push(f.c);
      s.notes.push('O core treina-se a resistir ao movimento, não a fazê-lo. Se a lombar arqueia, encurta a alavanca.');
      break;
    }
    case 'ativo': {
      const minutes = p.minutes;
      const walk = BY_ID['walk-brisk'];
      s.blocks.push(cardioBlock(walk, minutes, 'Ritmo que aqueça sem ofegar. Ou escolhe outra opção em baixo.'));
      s.alternatives.push({ label: 'Basket livre', session: { blockOverride: cardioBlock(BY_ID['basket-shoot'], minutes, 'Sem saltos nem travagens bruscas.') } });
      s.alternatives.push({ label: 'Natação leve', session: { blockOverride: cardioBlock(BY_ID['swim-easy'], minutes, 'Zero impacto.') } });
      break;
    }
    case 'rest':
    default: {
      s.blocks = [];
      s.notes.push('Sem treino estruturado. Caminhada leve, água e sono.');
    }
  }

  s.blocks = s.blocks.filter(b => b && b.items && b.items.length);

  // a nota das barras só faz sentido se o dia tiver mesmo exercício de barra
  if (s.blocks.some(b => b.items.some(i => i.homeAlt))) {
    s.notes.push('Se as barras estiverem ocupadas, os exercícios de barra têm o botão “casa” para trocar pela versão sem barra.');
  }

  // Em modo cuidado, as isometrias de parede ficam (costumam até aliviar), mas
  // só até meio: a app não sabe o ângulo, por isso diz-lho.
  if (state.kneeFlag && s.blocks.some(b => b.items.some(i => i.ex.pattern === 'knee'))) {
    s.notes.push('Joelho em modo cuidado: nas isometrias de parede desce só até meio, joelho pouco dobrado. Acima de 3 em 10 de dor, salta o exercício.');
  }

  encherAteMinimo(s, state);
  s.estMinutes = estimateMinutes(s);
  return s;
}

// ── modo recém-nascido ───────────────────────────────────────────────────────
// Não é um segundo motor: usa os mesmos blocos, com três diferenças. O tempo é o
// que ele disse que tinha (o mínimo de 30 minutos não vale aqui), a prescrição é
// sempre a de uma semana de volume (manter a intensidade, não progredir) e a força
// vem em superséries, que é o que cabe em 15 minutos.
const SEMANA_BEBE = 2;
const TROCA = 15;   // segundos entre os dois exercícios de um par

// Cada posição tem recuos: com o joelho em modo cuidado o agachamento sai e entra
// a ponte de glúteos, em vez de o par ficar coxo.
const FORCA_BEBE = {
  A: {
    pares: [[['squat', 'thrust', 'kneeiso'], ['pushup', 'chestpress']], [['row', 'chestrow'], ['antiext', 'plank']], [['thrust', 'calf'], ['lateral', 'triceps']]],
    aquecer: ['arm-circles', 'hip-circles'], arrefecer: ['hip-flexor-stretch', 'downdog-cobra'],
    sub: 'Agachar · Empurrar · Puxar · Core',
  },
  B: {
    pares: [[['hinge', 'thrust', 'backext'], ['press', 'pike', 'pushup']], [['chestrow', 'row'], ['sideplank', 'birddog']], [['kneeiso', 'lunge', 'calf'], ['curl', 'reardelt']]],
    aquecer: ['arm-circles', 'hip-circles'], arrefecer: ['figure-four', 'hamstring-stretch'],
    sub: 'Anca · Ombros · Puxar · Core',
  },
};

function forcaBebe(s, state, e) {
  const v = FORCA_BEBE[e.variante] || FORCA_BEBE.A;
  const total = e.minutos * 60;
  // Aquecimento só a partir dos 15 minutos, e curto: em 10 a primeira série faz de
  // aquecimento (Iversen et al. 2021: chega o aquecimento específico do exercício).
  const w = e.minutos >= 15 ? warmupBlock(v.aquecer.slice(0, e.minutos >= 20 ? 2 : 1), state) : null;
  const c = e.minutos >= 20 ? cooldownBlock(v.arrefecer.slice(0, e.minutos >= 30 ? 2 : 1), state) : null;
  const budget = total - blockSeconds(w) - blockSeconds(c);

  const usados = new Set();
  const escolher = cadeias => {
    for (const ch of cadeias) {
      const ex = pickFromChain(ch, state);
      if (ex && !usados.has(ex.id)) { usados.add(ex.id); return ex; }
    }
    return null;
  };
  const pausa = e.sono === 'mal' ? 60 : 45;
  const montar = par => {
    const itens = par.map(escolher).filter(Boolean).map(ex => ({ ...strengthItem(ex, state, SEMANA_BEBE, 1), sets: 1 }));
    itens.forEach((it, k) => { it.rest = k < itens.length - 1 ? TROCA : pausa; });
    return itens;
  };
  let atual = v.pares.slice(0, 2).map(montar).filter(p => p.length);
  const custo = ps => ps.reduce((a, p) => a + p.reduce((b, i) => b + estimateStrengthSeconds(i), 0), 0);
  // Sobe por degraus enquanto couber, um par de cada vez: segunda série a cada par,
  // depois um terceiro par, depois a terceira e a quarta séries. Um degrau que não
  // cabe salta-se, e os pares nunca ficam com mais de uma série de diferença.
  const mais = k => () => (atual[k] && atual[k][0].sets < 4 ? atual.map((p, j) => (j === k ? p.map(i => ({ ...i, sets: i.sets + 1 })) : p)) : null);
  const terceiro = () => { const p = montar(v.pares[2]); return p.length ? [...atual, p.map(i => ({ ...i, sets: 2 }))] : null; };
  for (const degrau of [mais(0), mais(1), terceiro, mais(0), mais(1), mais(2), mais(0), mais(1)]) {
    const cand = degrau();
    if (!cand || custo(cand) > budget) continue;
    atual = cand;
  }
  if (w) s.blocks.push(w);
  atual.forEach((p, k) => s.blocks.push({ kind: 'strength', superserie: p.length > 1, title: `Par ${k + 1}`, items: p }));
  if (c) s.blocks.push(c);
  s.title = `Força curta ${e.variante || 'A'}`;
  s.subtitle = v.sub;
  s.notes.push('Superséries: uma série de um, 15 segundos, uma série do outro, e só então a pausa.');
  if (!w) s.notes.push('Sem aquecimento à parte: faz a primeira série de cada exercício mais devagar.');
  // à frente das outras: na Home só cabe a primeira nota, e esta é a que muda o treino
  if (e.sono === 'mal') s.notes.unshift('Noite má: o mesmo peso, mas fica a duas ou três repetições do limite.');
}

// Minutos fáceis · firmes · fáceis para cada duração. O aquecimento da corrida é a
// própria corrida devagar, por isso o tempo todo é dela.
const RITMO = { 10: [2, 6, 2], 15: [4, 8, 3], 20: [5, 12, 3], 30: [5, 20, 5] };

function corridaBebe(s, state, e) {
  const correr = pickId('run-z2', state);
  if (!correr) {
    // joelho em modo cuidado: a corrida sai, e sem impacto sobra andar depressa
    s.blocks.push(cardioBlock(BY_ID['walk-brisk'], e.minutos, 'Joelho em modo cuidado: caminhada rápida, a aquecer sem ofegar.'));
    s.title = 'Caminhada rápida'; s.subtitle = 'Sem impacto';
    return;
  }
  if (e.intenso) {
    const [a, b, c] = RITMO[e.minutos] || RITMO[15];
    // nas mais longas alterna intervalos e ritmo contínuo, pelo número de corridas já feitas
    const feitas = (state.logs || []).filter(l => l.completed && l.type === 'bebeCorrida' && l.date < s.date).length;
    const intervalos = e.minutos >= 20 && feitas % 2 === 1;
    const n = Math.floor(b / 3);
    const nota = intervalos
      ? `${a} min fáceis · ${n} × (2 min fortes + 1 min leve) · ${e.minutos - a - n * 3} min fáceis.`
      : `${a} min fáceis · ${b} min firmes, a frases curtas · ${c} min fáceis.`;
    s.blocks.push(cardioBlock(BY_ID['run-tempo'], e.minutos, nota));
    s.title = intervalos ? 'Corrida com intervalos' : 'Corrida com ritmo';
    s.subtitle = 'Piso regular · ritmo firme';
  } else {
    const nota = e.sono === 'mal' ? 'Noite má: zona 2, a conseguir falar. Hoje não é dia de ritmo.' : 'Zona 2: consegues falar. O dia intenso fica para outro.';
    s.blocks.push(cardioBlock(correr, e.minutos, nota));
    s.title = 'Corrida fácil'; s.subtitle = 'Piso regular · conversável';
  }
}

function hiitBebe(s, state, e) {
  const w = warmupBlock(e.minutos >= 15 ? ['march-in-place', 'hip-circles'] : ['march-in-place'], state);
  const c = e.minutos >= 20 ? cooldownBlock(['diaphragm-breathing'], state) : null;
  const feitos = (state.logs || []).filter(l => l.completed && l.type === 'bebeHiit' && l.date < s.date).length;
  s.blocks.push(w);
  s.blocks.push(hiitBlock(state, 1 + (feitos % 3), e.minutos * 60 - blockSeconds(w) - blockSeconds(c)));
  if (c) s.blocks.push(c);
  s.notes.push('Sem saltos. Forte mas não no máximo: aguenta os 40 segundos inteiros com boa forma.');
}

const MOB_BEBE = ['cat-cow', 'worlds-greatest', 'ninety-ninety', 'hip-flexor-stretch', 'thoracic-rotation', 'deep-squat-hold', 'ankle-mobility', 'figure-four', 'hamstring-stretch'];

function mobBebe(s, state, e) {
  const total = e.minutos * 60;
  // o core só entra a partir dos 20 minutos: antes disso tirava tempo à mobilidade,
  // que é o que este treino existe para dar
  if (e.minutos < 20) { s.blocks.push(mobilityBlock(MOB_BEBE, state, total)); return; }
  const c = cooldownBlock(['diaphragm-breathing'], state);
  const budget = total - blockSeconds(c);
  s.blocks.push(mobilityBlock(MOB_BEBE, state, budget * 0.65));
  s.blocks.push(strengthBlock('Core', ['antiext', 'sideplank', 'birddog', 'plank'], state, SEMANA_BEBE, budget * 0.35, { sets: 2, min: 2, max: 4, maxSets: 3 }));
  s.blocks.push(c);
  s.title = 'Mobilidade + Core';
}

export function buildSessaoBebe(state, dateISO, e) {
  const meta = DAY_META[e.tipo] || DAY_META.bebeMob;
  const s = {
    date: dateISO, type: DAY_META[e.tipo] ? e.tipo : 'bebeMob', title: meta.title, subtitle: meta.sub, tone: meta.tone,
    week: SEMANA_BEBE, blocks: [], notes: [], alternatives: [], bebe: true, intenso: !!e.intenso, pedido: e,
  };
  if (s.type === 'bebeForca') forcaBebe(s, state, e);
  else if (s.type === 'bebeCorrida') corridaBebe(s, state, e);
  else if (s.type === 'bebeHiit') hiitBebe(s, state, e);
  else mobBebe(s, state, e);
  s.blocks = s.blocks.filter(b => b && b.items && b.items.length);
  if (state.kneeFlag && s.blocks.some(b => b.items.some(i => i.ex.pattern === 'knee'))) {
    s.notes.push('Joelho em modo cuidado: nas isometrias de parede desce só até meio, joelho pouco dobrado. Acima de 3 em 10 de dor, salta o exercício.');
  }
  s.estMinutes = estimateMinutes(s);
  return s;
}

// O dia no modo recém-nascido: a sessão que ele pediu, ou um dia livre. Um dia
// livre é do tipo descanso para todo o resto da app (calendário, contas, anéis),
// e por isso nunca vira falta.
function buildDiaBebe(state, dateISO, hoje = iso(new Date())) {
  const e = escolhaBebe(state, dateISO, hoje);
  if (e) return buildSessaoBebe(state, dateISO, e);
  const log = (state.logs || []).find(l => l.date === dateISO && l.completed);
  // treino do plano normal feito no dia em que ligou o modo: mostra-se como foi
  if (log && DAY_META[log.type] && log.type !== 'rest' && !log.type.startsWith('bebe')) {
    const s = buildSession(log.type, state, cycleInfo(state.profile, dataLocal(dateISO), state).week, dateISO, 0);
    s.bebe = true;
    return s;
  }
  const sub = dateISO > hoje ? 'Decide-se no dia' : dateISO === hoje ? 'Diz quanto tempo tens e monta-se' : 'Sem treino registado';
  return { date: dateISO, type: 'rest', title: 'Dia livre', subtitle: sub, tone: 'rest', week: SEMANA_BEBE, blocks: [], notes: [], alternatives: [], bebe: true, livre: true, estMinutes: 0 };
}

export const FOCO_BEBE = { label: 'Modo recém-nascido', desc: 'Sem dias marcados. Conta a lista da semana: duas de força, duas de cardio, duas de mobilidade.' };

export function estimateMinutes(session) {
  return Math.round(session.blocks.reduce((a, b) => a + blockSeconds(b), 0) / 60);
}

// Aplica as trocas por versao em casa guardadas para o dia. Fica registado de onde
// veio a troca, para a interface poder oferecer o caminho de volta.
export function applySwaps(session, state) {
  const map = state.swaps && state.swaps[session.date];
  if (!map) return session;
  for (const b of session.blocks) {
    for (const it of b.items) {
      const to = map[it.ex.id];
      const alt = to && BY_ID[to];
      if (alt) { it.swappedFrom = it.ex; it.ex = alt; it.homeAlt = null; }
    }
  }
  return session;
}

// ---------- semana ----------
// Índice 0-6 de uma data dentro desta semana, ou -1 se for de outra.
function diaDaSemana(monday, dateISO) {
  const [y, m, d] = String(dateISO).split('-').map(Number);
  if (!y || !m || !d) return -1;
  const i = Math.round((new Date(y, m - 1, d) - monday) / 864e5);
  return i >= 0 && i <= 6 ? i : -1;
}

export function buildWeek(state, date = new Date()) {
  const p = state.profile;
  const { week, cycle, monday } = cycleInfo(p, date, state);
  const days = Math.min(7, Math.max(5, p.daysPerWeek || 5));
  const template = [...(TEMPLATES[p.goal]?.[days] || TEMPLATES.saude[5])];
  // Trocas de dia: quando ele não pode treinar num dia e passa o treino para outro.
  // É uma TROCA, não uma remoção — a semana mantém os dias de treino que o perfil
  // pede. As trocas são uma lista aplicada por ordem: guardadas por dia de origem,
  // uma segunda troca a partir do mesmo dia apagava a primeira.
  const trocado = new Array(7).fill(false);
  for (const [de, para] of state.trocas || []) {
    const i = diaDaSemana(monday, de), j = diaDaSemana(monday, para);
    if (i < 0 || j < 0 || i === j) continue;
    [template[i], template[j]] = [template[j], template[i]];
    trocado[i] = trocado[j] = true;
  }
  // O que ficou registado manda. Se ele fez uma corrida num dia que o plano dá como
  // força, a força vai para o dia da semana que ficou com a corrida — de preferência
  // um que ele trocou à mão, que é onde a intenção dele está. Sem isto, o registo
  // da corrida aparecia dentro de um treino de força e a corrida repetia-se.
  for (let d = 0; d < 7; d++) {
    const dd = new Date(monday); dd.setDate(monday.getDate() + d);
    const feito = (state.logs || []).find(l => l.date === iso(dd) && l.completed);
    if (!feito || !DAY_META[feito.type] || feito.type === 'rest' || template[d] === 'rest' || template[d] === feito.type) continue;
    const livres = [0, 1, 2, 3, 4, 5, 6].filter(j => {
      if (j === d || template[j] !== feito.type) return false;
      const dj = new Date(monday); dj.setDate(monday.getDate() + j);
      return !(state.logs || []).some(l => l.date === iso(dj) && l.completed);
    });
    if (!livres.length) continue;
    const j = livres.find(k => trocado[k]) ?? livres.find(k => k > d) ?? livres[0];
    [template[d], template[j]] = [template[j], template[d]];
    trocado[d] = trocado[j] = true;
  }
  let cardioIndex = 0;
  const sessions = template.map((type, i) => {
    const d = new Date(monday); d.setDate(monday.getDate() + i);
    const dateISO = iso(d);
    const pausa = emPausa(state, dateISO);
    // Um treino avulso ocupa um dia de descanso e mais nada: nunca substitui um
    // treino planeado nem entra durante uma pausa marcada.
    const bebe = !pausa && faseBebe(state, dateISO);
    const avulso = !pausa && !bebe && type === 'rest' ? (state.extras || {})[dateISO] : null;
    const sess = bebe ? buildDiaBebe(state, dateISO)
      : avulso ? buildExtra(state, dateISO, avulso.tipo, avulso.minutos)
      : buildSession(pausa ? 'rest' : type, state, week, dateISO, type === 'cardio' && !pausa ? cardioIndex : 0);
    if (type === 'cardio' && !pausa) cardioIndex += 1;
    if (pausa) {
      sess.pausa = pausa;
      sess.title = pausa.motivo || 'Pausa';
      sess.subtitle = 'Fora do plano, sem falta a registar';
    }
    applySwaps(sess, state);
    sess.weekday = WEEKDAYS[i];
    sess.weekdayShort = WEEKDAYS_SHORT[i];
    sess.dayIndex = i;
    sess.movido = trocado[i] && !sess.bebe;
    return sess;
  });
  // `bebe`: a semana tem dias do modo recém-nascido. `soBebe`: tem-nos todos.
  const bebe = sessions.some(x => x.bebe);
  const soBebe = sessions.every(x => x.bebe || x.pausa);
  return { week, cycle, monday, focus: soBebe && bebe ? FOCO_BEBE : WEEK_FOCUS[week], sessions, bebe, soBebe: soBebe && bebe };
}

// ── Treino avulso num dia de descanso ────────────────────────────────────────
// Ele planeia cinco dias e às vezes, ao sábado, apetece-lhe um sexto. Isto não é
// um segundo motor: escolhe um dos tipos que o motor já sabe montar e monta-o
// para aquele dia. O que muda é o estatuto — um extra NÃO conta como dia
// planeado, e por isso não pode virar falta se ele não o fizer. Foi ele que o
// pediu, não é o plano a exigir-lho.
export const TIPOS_EXTRA = [
  { id: 'mobilidade', label: 'Mobilidade e core', porque: 'A escolha certa na maior parte dos sábados: dá-te sessão estruturada sem acrescentar carga a um corpo que já treinou cinco dias.' },
  { id: 'ativo', label: 'Recuperação ativa', porque: 'Caminhada, piscina ou basket. Serve para recuperar do que fizeste, não para treinar mais.' },
  { id: 'core', label: 'Core', porque: 'Trabalho de tronco isolado. Pouco stress nas articulações e não interfere com os treinos de força da semana.' },
  { id: 'cima', label: 'Parte de cima', porque: 'Força a sério, mas só do tronco para cima — as pernas, que já levam cinco dias, ficam de fora.' },
  { id: 'cardio', label: 'Cardio leve', porque: 'Se as corridas da semana já foram feitas, sai natação: continuas a somar volume sem somar impacto.' },
];

// "Parte de cima" resolve-se no momento: empurrar ou puxar, o que andar mais
// atrasado nos últimos dez dias. Dito no ecrã, para ele saber o que vai apanhar.
export function resolveTipoExtra(tipo, state, dateISO) {
  if (tipo !== 'cima') return tipo;
  const limite = new Date(dateISO); limite.setDate(limite.getDate() - 10);
  const recentes = (state.logs || []).filter(l => l.completed && new Date(l.date) >= limite);
  const conta = t => recentes.filter(l => (l.type || '') === t).length;
  return conta('pull') + conta('forcaB') <= conta('push') + conta('forcaA') ? 'pull' : 'push';
}

export function buildExtra(state, dateISO, tipo, minutos) {
  const real = resolveTipoExtra(tipo, state, dateISO);
  if (!DAY_META[real]) return null;
  const [y, m, d] = String(dateISO).split('-').map(Number);
  const dia = new Date(y, m - 1, d);
  const { week } = cycleInfo(state.profile, dia, state);
  // O tempo pedido entra pelo perfil, que é por onde o orçamento já se calcula.
  // (e sem a duração própria dos dias de força, senão um extra de 30 min virava 40)
  const comMinutos = { ...state, profile: { ...state.profile, minutes: Math.max(MIN_MINUTOS, minutos || MIN_MINUTOS), minutesForca: null } };
  // Cardio extra vem DEPOIS das corridas da semana: contadas aqui para o motor
  // escolher a piscina em vez de lhe pôr uma terceira corrida em cima.
  const template = TEMPLATES[state.profile.goal]?.[Math.min(7, Math.max(5, state.profile.daysPerWeek || 5))] || TEMPLATES.saude[5];
  const cardios = template.filter(t => t === 'cardio').length;
  const sess = buildSession(real, comMinutos, week, dateISO, cardios);
  sess.extra = true;
  sess.extraTipo = tipo;
  sess.subtitle = `${sess.subtitle} · treino extra`;
  return sess;
}

export function sessionFor(state, date = new Date()) {
  const wk = buildWeek(state, date);
  const idx = (new Date(date).getDay() + 6) % 7;
  return { ...wk.sessions[idx], weekInfo: { week: wk.week, cycle: wk.cycle, focus: wk.focus } };
}

// Aplica mudança de objetivo agendada quando começa um novo ciclo.
export function applyPendingGoal(state, date = new Date()) {
  const p = state.profile;
  if (!p.pendingGoal || !p.pendingGoalFrom) return false;
  if (iso(mondayOf(date)) >= p.pendingGoalFrom) {
    p.goal = p.pendingGoal;
    p.pendingGoal = null;
    p.pendingGoalFrom = null;
    p.cycleStart = iso(mondayOf(date));
    return true;
  }
  return false;
}

export function nextCycleStart(profile, date = new Date()) {
  const { week, monday } = cycleInfo(profile, date);
  const d = new Date(monday);
  d.setDate(d.getDate() + (4 - week + 1) * 7);
  return iso(d);
}
