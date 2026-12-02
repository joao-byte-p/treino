// Verifica a troca de dias: a semana mantém os dias de treino, a troca é simétrica
// e desfaz-se, e nada disto mexe noutras semanas.
const g = new Map();
globalThis.localStorage = { getItem: k => g.get(k) ?? null, setItem: (k, v) => g.set(k, String(v)), removeItem: k => g.delete(k) };
globalThis.window = { matchMedia: () => ({ matches: false }) };
const { defaultState, iso, mondayOf } = await import('../js/store.js');
const { buildWeek } = await import('../js/engine/planner.js');

const problemas = [];
const s = defaultState(); s.onboarded = true;
const seg = mondayOf(new Date(2026, 8, 14));
const dia = n => { const d = new Date(seg); d.setDate(seg.getDate() + n); return iso(d); };

const antes = buildWeek(s, seg);
const ativosAntes = antes.sessions.filter(x => x.type !== 'rest').length;
const qua = antes.sessions[2], sab = antes.sessions[5];

s.trocas = [[dia(2), dia(5)]];
const dep = buildWeek(s, seg);
const ativosDep = dep.sessions.filter(x => x.type !== 'rest').length;

if (ativosDep !== ativosAntes) problemas.push(`a troca mudou os dias de treino: ${ativosAntes} → ${ativosDep}`);
if (dep.sessions[5].type !== qua.type) problemas.push(`sábado não recebeu o treino de quarta (${dep.sessions[5].type} != ${qua.type})`);
if (dep.sessions[2].type !== sab.type) problemas.push(`quarta não recebeu o que estava no sábado (${dep.sessions[2].type} != ${sab.type})`);
if (!dep.sessions[2].movido || !dep.sessions[5].movido) problemas.push('os dois dias deviam ficar marcados como trocados');
if (dep.sessions[5].date !== dia(5)) problemas.push('a data do dia mudou com a troca');
for (const x of dep.sessions) if (![0, 2, 5].includes(x.dayIndex) && x.movido) problemas.push(`dia ${x.dayIndex} marcado como trocado sem o ser`);

// a semana seguinte não pode ser afetada
const prox = new Date(seg); prox.setDate(seg.getDate() + 7);
const semProx = buildWeek(s, prox);
const base = buildWeek(defaultState(), prox);
for (let i = 0; i < 7; i++) if (semProx.sessions[i].type !== base.sessions[i].type) problemas.push(`a troca vazou para a semana seguinte no dia ${i}`);

// desfazer devolve tudo ao sítio
s.trocas = [];
const volta = buildWeek(s, seg);
for (let i = 0; i < 7; i++) if (volta.sessions[i].type !== antes.sessions[i].type) problemas.push(`desfazer não repôs o dia ${i}`);

// trocar um dia de treino com outro dia de treino continua a dar os mesmos dias ativos
s.trocas = [[dia(0), dia(1)]];
const dois = buildWeek(s, seg);
if (dois.sessions.filter(x => x.type !== 'rest').length !== ativosAntes) problemas.push('trocar dois dias de treino mudou a contagem');

// ── o caso dele (dezembro 2026): duas trocas a partir da mesma terça ─────────
// Seg força ↔ Ter corrida, corrida feita e registada na segunda; depois Ter ↔ Sáb.
// Guardadas por dia de origem, a 2.ª troca apagava a 1.ª: a segunda voltava a ser
// força (com a corrida lá dentro) e o sábado ficava corrida.
{
  // semana atual: a migração descarta trocas com mais de dois meses
  const store = await import('../js/store.js');
  const seg = mondayOf(new Date());
  const dia = n => { const d = new Date(seg); d.setDate(seg.getDate() + n); return iso(d); };
  const base = defaultState(); base.onboarded = true; base.profile.cycleStart = iso(seg);
  const tipos = () => buildWeek(store.getState(), seg).sessions.map(x => x.type);
  store.importJSON(JSON.stringify(base));
  const [seg0, ter, sab] = [dia(0), dia(1), dia(5)];
  const orig = tipos();
  store.moverTreino(ter, seg0);
  store.saveLog({ date: seg0, type: tipos()[0], title: 'Corrida', completed: true, minutes: 25, cardio: { seconds: 1500, dist: 5, unit: 'km' } });
  store.moverTreino(ter, sab);
  const t = tipos();
  if (t[0] !== orig[1]) problemas.push(`segunda devia ficar ${orig[1]} (o que foi feito), ficou ${t[0]}`);
  if (t[5] !== orig[0]) problemas.push(`sábado devia ficar ${orig[0]} (a força que saiu de terça), ficou ${t[5]}`);
  if (t[1] !== orig[5]) problemas.push(`terça devia ficar ${orig[5]}, ficou ${t[1]}`);

  // os dados dele como ficaram: só a 2.ª troca guardada, e a corrida registada na
  // segunda. A app tem de pôr a força no sábado sem ele fazer nada.
  const estragado = { ...base, movidos: { [ter]: sab }, logs: [{ date: seg0, type: orig[1], title: 'Corrida', completed: true, minutes: 25 }] };
  delete estragado.trocas;
  store.importJSON(JSON.stringify(estragado));
  const r = tipos();
  if (r[0] !== orig[1] || r[5] !== orig[0]) problemas.push(`reparação dos dados dele: segunda ${r[0]}, sábado ${r[5]} (esperado ${orig[1]} e ${orig[0]})`);
  if (r.filter(x => x !== 'rest').length !== orig.filter(x => x !== 'rest').length) problemas.push('a reparação mudou o número de dias de treino');
  if (store.getState().movidos) problemas.push('o formato antigo das trocas não foi migrado');

  // trocar o mesmo par duas vezes seguidas desfaz
  store.importJSON(JSON.stringify(base));
  store.moverTreino(dia(2), dia(5)); store.moverTreino(dia(5), dia(2));
  if (tipos().join() !== orig.join() || store.getState().trocas.length) problemas.push('a mesma troca duas vezes não desfez');
}

console.log(`troca de dias: 9 cenários · dias de treino ${ativosAntes}`);
if (problemas.length) { console.log(`${problemas.length} problemas:\n  ` + problemas.join('\n  ')); process.exitCode = 1; }
else console.log('sem problemas');
