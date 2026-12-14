// Progressão: lê o registo de uma sessão e decide subidas de nível ou de carga.
// Regra: duas sessões consecutivas com todas as séries feitas, topo das reps atingido e esforço ≤ "Duro" → progride.
// No teto dos halteres a carga para de subir e passa a subir as repetições: pedir 16 kg
// a quem tem halteres de 12 é dar um conselho que não se pode seguir.
import { chainLevels } from '../data/exercises.js';
import { allowed } from './planner.js';

export const BONUS_MAX = 6;      // reps extra antes de a única saída ser comprar peso
export const TEMPO_MAX = 20;     // segundos extra numa isometria no topo da cadeia

// Subir de nível fica mais exigente à medida que se sobe: duas sessões boas chegam
// para sair do nível 1, mas o quarto nível de uma cadeia exige cinco. Com o critério
// fixo de duas, uma cadeia inteira esgotava-se em oito semanas.
export function sessoesParaSubir(nivel) { return nivel + 1; }

export const RPE = [
  { value: 6, label: 'Fácil', hint: 'Sobravam 4+ reps' },
  { value: 8, label: 'Bom', hint: 'Sobravam 2 a 3 reps' },
  { value: 9, label: 'Duro', hint: 'Sobrava 1 rep' },
  { value: 10, label: 'Máximo', hint: 'Não fazia mais nenhuma' },
];

// results: { [exerciseId]: { done: bool, top: bool, rpe: number|null, kg: number|null } }
// Idempotente por dia: guardar o mesmo treino outra vez (botão "repetir ou rever")
// corrige as cargas mas NÃO conta como sessão nova, senão saltavam-se níveis.
export function applyProgression(state, session, results) {
  const events = [];
  const strengthItems = session.blocks.flatMap(b => b.kind === 'strength' ? b.items : []);
  if (!state.chainLastDate) state.chainLastDate = {};

  for (const item of strengthItems) {
    const ex = item.ex;
    const r = results[ex.id];
    if (!r) continue;
    if (r.kg != null && ex.load) state.loads[ex.id] = r.kg;

    // Modo recém-nascido: manter, não progredir. Níveis e sequências ficam onde
    // estão. A única coisa que mexe é a carga, para baixo, quando ele diz que não
    // fazia mais nenhuma: a dormir mal, o peso de há um mês pode já não ser o de hoje.
    // Fica antes do "já contado" de propósito: guardar outra vez dá o mesmo resultado.
    if (session.bebe) {
      if (r.rpe === 10 && ex.load && (state.loads[ex.id] || 0) > 2) {
        state.loads[ex.id] -= 2;
        events.push({ type: 'menos', ex: ex.name, kg: state.loads[ex.id] });
      }
      continue;
    }

    const chain = ex.chain;
    if (state.chainLastDate[chain] === session.date) continue; // este dia já foi contado
    state.chainLastDate[chain] = session.date;

    // `joelho`: ele disse que o joelho se queixou neste exercício. Não é falhar o
    // exercício, mas também não é sinal para subir: a sequência recomeça.
    const success = r.done && r.top !== false && (r.rpe == null || r.rpe <= 9) && !r.joelho;
    const hardFail = !r.done || r.rpe === 10 || !!r.joelho;

    if (success) {
      state.chainStreak[chain] = (state.chainStreak[chain] || 0) + 1;
    } else if (hardFail) {
      state.chainStreak[chain] = 0;
    }

    const levels = chainLevels(chain);
    // O nível tem de ser limitado ao tamanho da cadeia antes de decidir quantas
    // sessões são precisas: com um valor guardado acima do topo (import antigo, ou
    // um ajuste manual) o requisito disparava para um número inalcançável e a
    // progressão de carga ficava presa em silêncio.
    const current = Math.min(state.chainLevels[chain] || 1, levels.length);
    // O nível que conta é o do exercício que ele fez, não o da cadeia: com as barras
    // desligadas a app recua para o remo com halteres, e subir a cadeia para um
    // nível de barras deixava esse remo sem carga a subir. O nível seguinte é o
    // próximo que o equipamento dele permite; se não houver, sobe a carga.
    const feito = Math.min(ex.level || current, current);
    const next = levels.filter(l => l.level > feito && allowed(l, state.profile || {}, state.kneeFlag)).sort((a, b) => a.level - b.level)[0];
    if ((state.chainStreak[chain] || 0) >= sessoesParaSubir(feito) && session.week !== 4) {
      if (next) {
        state.chainLevels[chain] = next.level;
        state.chainStreak[chain] = 0;
        events.push({ type: 'level', chain, from: ex.name, to: next.name });
      } else if (!ex.load) {
        // topo de uma cadeia sem carga: a alavanca que resta é o volume ou o tempo
        if (!state.repBonus) state.repBonus = {};
        if (!state.timeBonus) state.timeBonus = {};
        state.chainStreak[chain] = 0;
        if (ex.time) {
          const b = state.timeBonus[ex.id] || 0;
          if (b < TEMPO_MAX) {
            state.timeBonus[ex.id] = b + 5;
            events.push({ type: 'tempo', chain, ex: ex.name, bonus: b + 5 });
          } else events.push({ type: 'limite', chain, ex: ex.name });
        } else if (ex.reps) {
          const b = state.repBonus[ex.id] || 0;
          if (b < BONUS_MAX) {
            state.repBonus[ex.id] = b + 2;
            events.push({ type: 'reps', chain, ex: ex.name, bonus: b + 2 });
          } else events.push({ type: 'limite', chain, ex: ex.name });
        }
      } else {
        const teto = state.profile?.dumbbellMaxKg || 10;
        const atual = state.loads[ex.id] || 0;
        if (!state.repBonus) state.repBonus = {};
        if (atual + 2 <= teto) {
          state.loads[ex.id] = atual + 2;
          // a carga voltou a subir (comprou discos e subiu o teto): as repetições
          // extra eram o substituto da carga, e deixam de fazer falta
          if (state.repBonus[ex.id]) delete state.repBonus[ex.id];
          state.chainStreak[chain] = 0;
          events.push({ type: 'load', chain, ex: ex.name, kg: atual + 2 });
        } else {
          // no teto: sobem as repetições, até deixar de fazer sentido chamar-lhe força
          const bonus = state.repBonus[ex.id] || 0;
          if (bonus < BONUS_MAX) {
            state.repBonus[ex.id] = bonus + 2;
            state.chainStreak[chain] = 0;
            events.push({ type: 'reps', chain, ex: ex.name, bonus: bonus + 2, teto });
          } else {
            // a partir daqui a app não tem mais nada a oferecer sem material novo.
            // Diz-se uma vez e volta a dizer-se dois meses depois: repetir de duas em
            // duas semanas transforma um conselho útil em ruído que se aprende a ignorar.
            state.chainStreak[chain] = 0;
            if (!state.tetoAvisado) state.tetoAvisado = {};
            const antes = state.tetoAvisado[ex.id];
            const agora = Date.parse(session.date);
            if (!antes || !Number.isFinite(agora) || agora - Date.parse(antes) > 60 * 864e5) {
              state.tetoAvisado[ex.id] = session.date;
              events.push({ type: 'comprar', chain, ex: ex.name, teto, bonus });
            }
          }
        }
      }
    }
  }
  return events;
}

export function levelSummary(state) {
  const chains = {};
  for (const [chain, lvl] of Object.entries(state.chainLevels)) {
    const levels = chainLevels(chain);
    chains[chain] = { level: lvl, max: levels.length, current: levels.find(l => l.level === lvl) };
  }
  return chains;
}
