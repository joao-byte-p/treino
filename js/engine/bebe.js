// Modo recém-nascido: semanas sem rotina. Em vez de dias marcados há uma lista
// semanal por prioridade (força, cardio, mobilidade) e a sessão monta-se no próprio
// dia, a partir de duas respostas: quanto tempo há e como foi a noite.
//
// De onde vêm as regras (resumos lidos em dezembro de 2026, não os artigos inteiros):
// - Manter e não progredir: a força aguenta-se com 1 sessão por semana e a
//   resistência com 2, desde que a intensidade se mantenha (Spiering et al. 2021).
//   Duas de cada dão folga para a semana em que uma falha.
// - Sessões de 10 a 30 min: HIIT de baixo volume vale o contínuo para a capacidade
//   cardiorrespiratória (Sabag et al. 2021), e exercício partido em bocados vale o
//   mesmo que seguido (Murphy et al. 2019).
// - A força não se larga: a dormir pouco, o peso que se perde é menos gordura e mais
//   massa magra (Nedeltcheva et al. 2010).
// - Noite má sem ritmos fortes: o rendimento cai e o esforço parece maior depois de
//   dormir pouco (meta-análise na Sports Medicine, 2022). O intenso fica para os dias em que rende.
// - Superséries e aquecimento só específico: metade do tempo para o mesmo volume
//   (Iversen et al. 2021).
//
// Aqui vive só o que não precisa do motor: fases, contas da semana e a proposta.
// As sessões montam-se em planner.js, que é quem tem os blocos.
import { iso } from '../store.js';

export const ALVOS = { forca: 2, cardio: 2, mob: 2 };
export const MINUTOS_BEBE = [10, 15, 20, 30];
export const SONOS = [['mal', 'Mal'], ['razoavel', 'Razoável'], ['bem', 'Bem']];
export const MAX_INTENSOS = 3;

export const TIPOS_BEBE = {
  bebeForca: { cat: 'forca', label: 'Força' },
  bebeCorrida: { cat: 'cardio', label: 'Corrida' },
  bebeHiit: { cat: 'cardio', label: 'HIIT em casa' },
  bebeMob: { cat: 'mob', label: 'Mobilidade' },
};

// Os treinos do plano normal também contam para a lista: na semana em que ele liga
// o modo a uma quinta, a força de segunda já está feita.
const CATEGORIA = {
  bebeForca: 'forca', forcaA: 'forca', forcaB: 'forca', push: 'forca', pull: 'forca', pernas: 'forca', full: 'forca',
  bebeCorrida: 'cardio', bebeHiit: 'cardio', cardio: 'cardio', hiit: 'cardio', circuitoA: 'cardio', circuitoB: 'cardio',
  bebeMob: 'mob', mobilidade: 'mob', core: 'mob',
};
export const categoriaDe = tipo => CATEGORIA[tipo] || null;

// ── datas em texto, sempre na hora local ─────────────────────────────────────
const dia = s => { const [y, m, d] = String(s).split('-').map(Number); return new Date(y, m - 1, d); };
export const soma = (s, n) => { const d = dia(s); d.setDate(d.getDate() + n); return iso(d); };
const segundaDe = s => soma(s, -((dia(s).getDay() + 6) % 7));

// ── fases ────────────────────────────────────────────────────────────────────
// Guardam-se intervalos e não um interruptor: as semanas passadas continuam a ser
// lidas como foram vividas, e a sequência de semanas completas não parte por causa
// de meses em que não havia dias marcados. `ate` é exclusivo e é sempre uma segunda.
export function faseBebe(state, dateISO) {
  return (state?.fasesBebe || []).find(f => dateISO >= f.de && (!f.ate || dateISO < f.ate)) || null;
}

const feito = (state, dateISO) => (state.logs || []).find(l => l.date === dateISO && l.completed) || null;

export function ligarBebe(state, hoje = iso(new Date())) {
  if (!state.fasesBebe) state.fasesBebe = [];
  const f = faseBebe(state, hoje);
  if (f) { f.ate = null; return f; }          // estava de saída marcada: fica
  const nova = { de: hoje, ate: null };
  state.fasesBebe.push(nova);
  state.fasesBebe.sort((a, b) => a.de.localeCompare(b.de));
  return nova;
}

// Sair vale a partir da segunda seguinte: a semana em curso acaba como começou, e o
// plano normal volta numa semana inteira. Ligado e desligado na mesma semana sem
// nenhum treino do modo guardado foi engano ou experiência, e não deixa rasto: a
// semana e o ciclo ficam como estavam. Um treino do plano normal feito nesses dias
// (o de hoje de manhã, antes de ligar) não conta como treino do modo.
export function desligarBebe(state, hoje = iso(new Date())) {
  const f = faseBebe(state, hoje);
  if (!f || f.ate) return null;
  const treinouHoje = !!feito(state, hoje);
  const treinosDoModo = (state.logs || []).some(l => l.completed && l.date >= f.de && String(l.type).startsWith('bebe'));
  if (f.de >= segundaDe(hoje) && !treinosDoModo) {
    state.fasesBebe = state.fasesBebe.filter(x => x !== f);
    for (const d of Object.keys(state.bebe || {})) if (d >= f.de) delete state.bebe[d];
    return null;
  }
  const seg = segundaDe(hoje);
  f.ate = seg === hoje && !treinouHoje ? hoje : soma(seg, 7);
  return f;
}

// ── contas da semana ─────────────────────────────────────────────────────────
export function semanaBebe(dateISO) {
  const de = segundaDe(dateISO);
  return { de, ate: soma(de, 6) };
}

// `sem`: um dia a deixar de fora — o de hoje, quando se decide o que propor.
export function contasBebe(state, dateISO, sem = null) {
  const { de, ate } = semanaBebe(dateISO);
  const c = { forca: 0, cardio: 0, mob: 0, intensos: 0, minutos: 0, passeios: 0, treinos: 0 };
  for (const l of state.logs || []) {
    if (!l.completed || l.date < de || l.date > ate || l.date === sem) continue;
    const cat = categoriaDe(l.type);
    if (cat) c[cat] += 1;
    if (foiIntenso(state, l)) c.intensos += 1;
    c.minutos += l.minutes || 0;
    c.treinos += 1;
  }
  for (const [d, min] of Object.entries(state.passeios || {})) if (d >= de && d <= ate) c.passeios += min || 0;
  return c;
}

const foiIntenso = (state, l) => l.type === 'hiit' || l.type === 'bebeHiit' || (l.type === 'bebeCorrida' && !!state.bebe?.[l.date]?.intenso);

// Pode haver ritmo forte hoje? Três travões: a noite, o dia de ontem e a semana.
export function podeIntenso(state, dateISO, sono) {
  if (sono === 'mal') return { ok: false, porque: 'Noite má: hoje não há HIIT nem ritmos fortes.' };
  const ontem = feito(state, soma(dateISO, -1));
  if (ontem && foiIntenso(state, ontem)) return { ok: false, porque: 'Ontem foi intenso: hoje o cardio é fácil.' };
  if (contasBebe(state, dateISO, dateISO).intensos >= MAX_INTENSOS) return { ok: false, porque: `Já vão ${MAX_INTENSOS} treinos intensos esta semana: o resto é fácil.` };
  return { ok: true, porque: '' };
}

// Força A e B alternam pelo último que ele fez, não pelo calendário.
function varianteForca(state, dateISO) {
  const ult = (state.logs || []).filter(l => l.completed && l.type === 'bebeForca' && l.date < dateISO).map(l => l.date).sort().pop();
  return ult && state.bebe?.[ult]?.variante === 'A' ? 'B' : 'A';
}

function fechar(state, dateISO, tipo, sono) {
  const intenso = tipo === 'bebeHiit' || (tipo === 'bebeCorrida' && !state.kneeFlag && podeIntenso(state, dateISO, sono).ok);
  return { tipo, intenso, variante: tipo === 'bebeForca' ? varianteForca(state, dateISO) : null };
}

// O que falta mais na lista da semana, sem repetir a categoria de ontem quando há
// alternativa. Dez minutos são de força (uma série de cada) ou de mobilidade.
export function proporBebe(state, dateISO, { minutos, sono }) {
  const c = contasBebe(state, dateISO, dateISO);
  const ontem = categoriaDe(feito(state, soma(dateISO, -1))?.type);
  const quer = { forca: c.forca < ALVOS.forca, cardio: c.cardio < ALVOS.cardio, mob: c.mob < ALVOS.mob };
  let cat;
  if (minutos <= 10) {
    cat = quer.forca && ontem !== 'forca' ? 'forca' : quer.mob ? 'mob' : ontem === 'forca' ? 'mob' : 'forca';
  } else if (quer.forca && quer.cardio) {
    cat = ontem === 'forca' ? 'cardio' : ontem === 'cardio' ? 'forca' : c.forca <= c.cardio ? 'forca' : 'cardio';
  } else if (quer.forca) cat = 'forca';
  else if (quer.cardio) cat = 'cardio';
  else if (quer.mob) cat = 'mob';
  else cat = ontem === 'forca' ? 'cardio' : 'forca';

  let tipo = cat === 'forca' ? 'bebeForca' : cat === 'mob' ? 'bebeMob' : 'bebeCorrida';
  // joelho em modo cuidado: o intenso possível é o HIIT sem impacto
  if (tipo === 'bebeCorrida' && state.kneeFlag && podeIntenso(state, dateISO, sono).ok) tipo = 'bebeHiit';
  return fechar(state, dateISO, tipo, sono);
}

// As trocas que ele pode fazer hoje. O HIIT só aparece quando o intenso é permitido:
// um botão que a regra ia recusar não devia estar lá.
export function opcoesBebe(state, dateISO, sono) {
  const intenso = podeIntenso(state, dateISO, sono);
  return {
    tipos: Object.keys(TIPOS_BEBE).filter(t => t !== 'bebeHiit' || intenso.ok),
    porque: intenso.ok ? '' : intenso.porque,
  };
}

// A escolha do dia guarda-se já resolvida (tipo, intenso, variante). Se fosse
// recalculada a cada ecrã, guardar a força de hoje fazia o dia passar a propor
// cardio, e o registo ficava com o título de um treino que não foi o feito.
export function responderBebe(state, dateISO, minutos, sono, hoje = iso(new Date())) {
  if (!state.bebe) state.bebe = {};
  const limite = soma(hoje, -120);
  for (const d of Object.keys(state.bebe)) if (d < limite) delete state.bebe[d];
  state.bebe[dateISO] = { minutos: Number(minutos) || 15, sono, criado: hoje, ...proporBebe(state, dateISO, { minutos, sono }) };
  return state.bebe[dateISO];
}

export function definirTipoBebe(state, dateISO, tipo) {
  const e = state.bebe?.[dateISO];
  if (!e || !TIPOS_BEBE[tipo]) return false;
  if (!opcoesBebe(state, dateISO, e.sono).tipos.includes(tipo)) return false;
  Object.assign(e, fechar(state, dateISO, tipo, e.sono));
  return true;
}

export function limparBebe(state, dateISO) {
  if (state.bebe) delete state.bebe[dateISO];
}

// A escolha de um dia que passou sem treino deixa de valer: ele respondeu às
// perguntas e depois o dia não deu. Não é falta, é um dia livre. Respondida mais
// tarde (para registar um treino de ontem), vale.
export function escolhaBebe(state, dateISO, hoje = iso(new Date())) {
  const e = state.bebe?.[dateISO];
  if (!e) return null;
  if (dateISO < hoje && e.criado <= dateISO && !feito(state, dateISO)) return null;
  return e;
}

// ── passeios ─────────────────────────────────────────────────────────────────
// Caminhar é a única atividade que não cai com a paternidade (Pot & Keizer 2016).
// Conta-se à parte: é movimento, não é treino, e não fecha nenhuma linha da lista.
export function addPasseio(state, dateISO, minutos) {
  if (!state.passeios) state.passeios = {};
  state.passeios[dateISO] = Math.min(600, (state.passeios[dateISO] || 0) + (Number(minutos) || 0));
}

export function limparPasseio(state, dateISO) {
  if (state.passeios) delete state.passeios[dateISO];
}

// Uma linha para a orientação da Home e para o aviso depois de guardar.
export function resumoBebe(c) {
  return `Força ${Math.min(c.forca, 99)}/${ALVOS.forca} · Cardio ${c.cardio}/${ALVOS.cardio} · Mobilidade ${c.mob}/${ALVOS.mob}`;
}

export const essenciaisFeitos = c => c.forca >= ALVOS.forca && c.cardio >= ALVOS.cardio;
