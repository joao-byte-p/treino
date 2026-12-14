// Estado da app: perfil, níveis das cadeias, cargas, registos. Persistência em localStorage.
// Estrutura pensada para sincronizar com Supabase na fase 3 (cada registo tem id e updatedAt).

const KEY = 'treino.v1';

// Versão do formato dos dados. Sobe quando eu mudar a FORMA do estado (campos novos
// não contam: esses ganham valor por omissão sozinhos). Um aparelho nunca aceita um
// documento escrito por um formato mais recente do que o que sabe ler — sem isto, a
// sincronização entre um telefone atualizado e outro por atualizar corrompia dados.
export const SCHEMA = 1;

export const GOALS = {
  saude: { label: 'Saúde geral', short: 'Saúde', desc: 'Força, cardio em zona 2, mobilidade e um HIIT. O plano mais equilibrado.' },
  musculo: { label: 'Criar músculo', short: 'Músculo', desc: 'Mais dias de força e mais séries. Menos HIIT, duas corridas.' },
  gordura: { label: 'Queimar gordura', short: 'Gordura', desc: 'Circuitos densos e mais zona 2. Força mantida. A alimentação manda.' },
};

export function mondayOf(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  const day = (d.getDay() + 6) % 7; // 0 = segunda
  d.setDate(d.getDate() - day);
  return d;
}

export function iso(d) {
  const x = new Date(d);
  return `${x.getFullYear()}-${String(x.getMonth() + 1).padStart(2, '0')}-${String(x.getDate()).padStart(2, '0')}`;
}

export function defaultState() {
  return {
    schema: SCHEMA,
    onboarded: false,
    profile: {
      name: 'João',
      goal: 'saude',
      pendingGoal: null,
      daysPerWeek: 5,
      minutes: 30,
      minutesForca: 40,       // dias de força: 30 minutos davam três exercícios e nada de braços
      runsPerWeek: 2,
      dumbbellMaxKg: 10,       // Decathlon 20 kg: 2 barras de 2 kg + 16 kg de discos → 10 kg por halter
      theme: 'dark',            // dark | light | auto
      trainTime: '18:00',
      syncEmail: '',
      lastSync: null,
      lastBackup: null,
      remindMin: 30,
      kneeSensitive: true,
      equipment: { dumbbells: true, board: true, bench: true, rope: true, bars: true, pool: true, court: true, chair: true, wall: true, run: true, body: true },
      barsOptional: true,
      cycleStart: iso(mondayOf()),
    },
    chainLevels: {},          // chain -> nível atual (default 1)
    chainStreak: {},          // chain -> sessões consecutivas com sucesso
    chainLastDate: {},        // chain -> último dia contado (evita contar o mesmo treino duas vezes)
    loads: {},                // exerciseId -> último peso usado (kg)
    repBonus: {},             // exerciseId -> reps extra, quando a carga chegou ao teto dos halteres
    timeBonus: {},            // exerciseId -> segundos extra numa isometria no topo da cadeia
    tetoAvisado: {},          // exerciseId -> data do último aviso de comprar mais peso
    figuraMarcada: {},        // exerciseId -> { date, nota } quando ele marca a figura como errada
    logs: [],                 // sessões registadas
    swaps: {},                // "YYYY-MM-DD" -> { exerciseId: replacementId }
    trocas: [],               // [[dia, dia], ...] trocas de treino entre dias, aplicadas por ordem
    extras: {},               // "YYYY-MM-DD" -> { tipo, minutos }: treino pedido por ele num dia de descanso
    fechosVistos: {},         // segunda-feira "YYYY-MM-DD" -> true: o ecrã de fecho dessa semana já foi visto
    pausas: [],               // [{ de, ate, motivo }]: férias, doença, viagem — o ciclo congela
    fasesBebe: [],            // [{ de, ate }]: modo recém-nascido; `ate` exclusivo, vazio enquanto dura
    bebe: {},                 // "YYYY-MM-DD" -> { minutos, sono, tipo, intenso, variante, criado }: o treino pedido nesse dia
    passeios: {},             // "YYYY-MM-DD" -> minutos de caminhada com o bebé
    kneeFlag: false,          // joelho a queixar-se esta semana
    updatedAt: Date.now(),
  };
}

// Até à 0.19 o tempo de um treino era o que a app via passar entre "Começar" e
// "Guardar". Numa corrida feita sem telemóvel isso é um ou dois minutos, e o tempo
// que ele escreveu ficava guardado à parte sem contar para nada. Corrige registos
// antigos: idempotente, corre a cada arranque e a cada sincronização sem estragar.
// Os halteres dele são o conjunto de 20 kg da Decathlon: 10 kg por halter, e não os
// 12 que a app assumia desde o início. Corrige uma vez (o teto que ele escolha
// depois no Perfil fica) e baixa as cargas guardadas acima do que dá para montar.
function corrigeHalteres(st) {
  const p = st.profile || {};
  if (!p.halteresRevistos) {
    if (p.dumbbellMaxKg === 12) p.dumbbellMaxKg = 10;
    p.halteresRevistos = true;
  }
  const teto = p.dumbbellMaxKg || 10;
  for (const [id, kg] of Object.entries(st.loads || {})) if (kg > teto) st.loads[id] = teto;
}

// As trocas eram um objeto { origem: destino }; passam a lista ordenada. A ordem
// das chaves é a ordem em que foram feitas. Trocas com mais de dois meses saem.
function migraTrocas(st) {
  if (st.movidos && Object.keys(st.movidos).length) {
    st.trocas = [...(st.trocas || []), ...Object.entries(st.movidos)];
  }
  delete st.movidos;
  const limite = iso(new Date(Date.now() - 60 * 864e5));
  st.trocas = (st.trocas || []).filter(t => Array.isArray(t) && t[0] >= limite && t[1] >= limite);
}

function corrigeTempos(st) {
  for (const l of st.logs || []) {
    const c = l.cardio;
    if (!c) continue;
    if (c.seconds == null && c.minutes) c.seconds = Math.round(c.minutes * 60);
    if (c.seconds && (l.minutes || 0) < Math.round(c.seconds / 60)) l.minutes = Math.round(c.seconds / 60);
  }
}

// As figuras marcadas até à 0.20 foram todas revistas. Limpo as marcas anteriores
// a este dia, e não "todas", para que uma figura que ele volte a marcar depois de
// atualizar sobreviva. Idempotente, e apanha também a cópia que vem da sincronização.
const FIGURAS_REVISTAS_ATE = '2026-10-13';
function limpaFigurasRevistas(st) {
  for (const [id, m] of Object.entries(st.figuraMarcada || {})) {
    if (!m?.date || m.date < FIGURAS_REVISTAS_ATE) delete st.figuraMarcada[id];
  }
}

let state = load();
const listeners = new Set();

function load() {
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return defaultState();
    const parsed = JSON.parse(raw);
    const st = { ...defaultState(), ...parsed, profile: { ...defaultState().profile, ...(parsed.profile || {}) } };
    if (st.profile.minutes < 30) st.profile.minutes = 30; // 30 min passou a ser o mínimo
    corrigeTempos(st);
    migraTrocas(st);
    corrigeHalteres(st);
    limpaFigurasRevistas(st);
    return st;
  } catch {
    return defaultState();
  }
}

// `manterHora`: o estado veio do outro aparelho e traz a hora dele. Carimbar a hora
// de agora fazia este aparelho parecer o último a mexer — e, na sincronização
// seguinte, as alterações ainda por enviar do outro perdiam contra uma cópia.
function persist(manterHora = false) {
  if (!manterHora || !state.updatedAt) state.updatedAt = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sem espaço ou modo privado */ }
  listeners.forEach(fn => fn(state));
}

export function getState() { return state; }

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }

export function update(mutator) {
  mutator(state);
  persist();
}

export function setProfile(patch) {
  update(s => { s.profile = { ...s.profile, ...patch }; });
}

export function resetAll() {
  state = defaultState();
  persist();
}

export function exportJSON() {
  return JSON.stringify(state, null, 2);
}

// Marcar uma figura como errada, durante ou fora do treino. Alterna, para poder
// desmarcar sem sair do sítio. Vai no estado, logo viaja na cópia e na sincronização.
export function marcarFigura(exId, nota) {
  if (!state.figuraMarcada) state.figuraMarcada = {};
  if (state.figuraMarcada[exId] && nota === undefined) delete state.figuraMarcada[exId];
  else state.figuraMarcada[exId] = { date: iso(new Date()), nota: nota ?? state.figuraMarcada[exId]?.nota ?? '' };
  persist();
  return !!state.figuraMarcada[exId];
}

// Treino avulso num dia de descanso. Guardo só o pedido (tipo e duração), não a
// sessão montada: assim o treino é construído com o estado de HOJE — nível das
// cadeias, cargas, joelho — e não com o do dia em que carregou no botão.
export function marcarExtra(dateISO, tipo, minutos) {
  if (!state.extras) state.extras = {};
  state.extras[dateISO] = { tipo, minutos: Number(minutos) || 30, criado: iso(new Date()) };
  persist();
  return true;
}

export function removerExtra(dateISO) {
  if (state.extras) delete state.extras[dateISO];
  persist();
}

export function extraDe(dateISO) { return state.extras?.[dateISO] || null; }

export function figuraMarcada(exId) { return !!state.figuraMarcada?.[exId]; }

// Trocar o treino de um dia com o de outro, dentro da mesma semana. Guarda-se a
// troca e não o resultado, para o plano continuar a ser gerado e a semana a ter os
// dias de treino que o perfil pede. Chamar com o mesmo par desfaz.
export function moverTreino(de, para) {
  if (!state.trocas) state.trocas = [];
  const ult = state.trocas[state.trocas.length - 1];
  // trocar o mesmo par duas vezes seguidas desfaz; tudo o resto acumula por ordem
  if (ult && ((ult[0] === de && ult[1] === para) || (ult[0] === para && ult[1] === de))) state.trocas.pop();
  else state.trocas.push([de, para]);
  persist();
}

// Pausas: intervalos em que ele não vai treinar. Não são faltas, e o ciclo não anda.
export function addPausa(de, ate, motivo = '') {
  if (!state.pausas) state.pausas = [];
  if (!de || !ate || ate < de) return false;
  state.pausas = state.pausas.filter(p => !(p.de === de && p.ate === ate));
  state.pausas.push({ de, ate, motivo: motivo.trim() });
  state.pausas.sort((a, b) => a.de.localeCompare(b.de));
  persist();
  return true;
}

export function removePausa(de, ate) {
  state.pausas = (state.pausas || []).filter(p => !(p.de === de && p.ate === ate));
  persist();
}

export function importJSON(text, { manterHora = false } = {}) {
  const parsed = JSON.parse(text);
  if (!parsed || !parsed.profile || typeof parsed.schema !== 'number') throw new Error('Ficheiro inválido');
  if (parsed.schema > SCHEMA) {
    throw new Error('Estes dados vêm de uma versão mais recente da app. Atualiza este aparelho antes de os trazer.');
  }
  // O perfil junta-se campo a campo, como no arranque: uma cópia antiga não pode
  // apagar definições que ainda não existiam quando foi feita.
  state = { ...defaultState(), ...parsed, profile: { ...defaultState().profile, ...parsed.profile } };
  corrigeTempos(state);
  migraTrocas(state);
  corrigeHalteres(state);
  limpaFigurasRevistas(state);
  persist(manterHora);
}

// A hora da última sincronização é deste aparelho. Grava-se sem mexer em
// `updatedAt` nem avisar ninguém: não é uma alteração que valha a pena enviar.
export function marcarSincronizado() {
  state.profile.lastSync = Date.now();
  try { localStorage.setItem(KEY, JSON.stringify(state)); } catch { /* sem espaço */ }
}

// ---- registos ----
export function findLog(dateISO) {
  return state.logs.find(l => l.date === dateISO);
}

export function saveLog(log) {
  update(s => {
    const i = s.logs.findIndex(l => l.date === log.date);
    const entry = { ...log, id: log.id || `${log.date}-${Math.random().toString(36).slice(2, 8)}`, updatedAt: Date.now() };
    if (i >= 0) s.logs[i] = entry; else s.logs.push(entry);
    s.logs.sort((a, b) => a.date.localeCompare(b.date));
  });
}

// Corrigir o tempo e a distância de um cardio já registado. Só mexe nisso: não volta
// a aplicar progressão nem toca no resto do registo. O tempo que conta na semana é,
// como no registo, o maior entre o que a app mediu e o que ele escreveu.
export function corrigirCardio(dateISO, { seconds, dist }) {
  const l = findLog(dateISO);
  if (!l?.cardio || !(seconds > 0)) return false;
  // Registos de antes de `minutosApp`: se os minutos eram maiores que o tempo escrito,
  // a diferença era a app a medir (aquecimento, alongamentos); senão não se sabe.
  const app = l.minutosApp ?? (l.minutes > Math.round((l.cardio.seconds || 0) / 60) ? l.minutes : 0);
  const cardio = { ...l.cardio, seconds, minutes: seconds / 60, dist: dist > 0 ? dist : null };
  const mm = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
  const soCardio = !Object.keys(l.results || {}).length;
  saveLog({
    ...l, cardio, minutosApp: app, minutes: Math.max(app, Math.round(seconds / 60)),
    summary: soCardio ? `${mm}${cardio.dist ? ` · ${cardio.dist} ${cardio.unit || 'km'}` : ''}` : l.summary,
  });
  return true;
}

export function setLoad(exerciseId, kg) {
  update(s => { s.loads[exerciseId] = kg; });
}
