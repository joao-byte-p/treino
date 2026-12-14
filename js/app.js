import { getState, update, subscribe, importJSON, marcarSincronizado, corrigirCardio, marcarFigura, moverTreino, marcarExtra, removerExtra, extraDe } from './store.js';
import * as sync from './sync.js';
import { applyPendingGoal } from './engine/planner.js';
import { renderHome, renderPlan, renderDay, renderLibrary, renderExercise, renderProgress, renderSettings, renderExtra, bindSettings } from './ui/views.js';
import { renderKit, renderKitItem } from './ui/kit.js';
import { mountSession } from './ui/session.js';
import { montarFecho } from './ui/fecho.js';
import { toast, ligarMmss, lerMmss } from './ui/components.js';
import { mountFigure } from './ui/figure.js';
import { chainLevels } from './data/exercises.js';
import { responderBebe, definirTipoBebe, limparBebe, addPasseio, limparPasseio } from './engine/bebe.js';

const view = document.getElementById('view');
const tabs = document.getElementById('tabs');
const app = document.getElementById('app');

let route = { name: 'home' };
const history = [];
let cleanup = null;
let figOffs = [];
let planOffset = 0;
let libQuery = '';
let libFilter = 'todos';
let libMine = false;
let libMuscle = 'todos';

const TAB_OF = { home: 'home', fecho: 'home', plan: 'plan', day: 'plan', extra: 'plan', library: 'library', exercise: 'library', kit: 'library', 'kit-item': 'library', progress: 'progress', settings: 'settings' };

const nav = {
  go(name, params = {}) {
    if (route.name !== name || JSON.stringify(route.params) !== JSON.stringify(params)) history.push(route);
    if (history.length > 20) history.shift();
    route = { name, params };
    render();
  },
  back() { route = history.pop() || { name: 'home' }; render(); },
  rerender() { render(false); },
};

// Tema: "dark" e "light" fixam; "auto" segue o telefone. A cor da barra de estado
// do iOS lê-se do próprio CSS depois de aplicado, para nunca ficar desencontrada.
const mqLight = window.matchMedia?.('(prefers-color-scheme: light)');
function applyTheme() {
  const t = getState().profile.theme || 'dark';
  const html = document.documentElement;
  html.dataset.theme = t;
  html.classList.toggle('light-ok', t === 'auto' && !!mqLight?.matches);
  const bg = getComputedStyle(html).getPropertyValue('--bg').trim();
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', bg || '#15181e');
}
mqLight?.addEventListener?.('change', applyTheme);

function render(scrollTop = true) {
  applyTheme();
  if (cleanup) { cleanup(); cleanup = null; }
  figOffs.forEach(fn => fn());
  figOffs = [];
  const state = getState();
  if (!state.onboarded && route.name !== 'onboarding') { route = { name: 'onboarding' }; }
  const inSession = route.name === 'session' || route.name === 'fecho';
  app.classList.toggle('in-session', inSession);
  tabs.hidden = inSession || route.name === 'onboarding';

  let html = '';
  switch (route.name) {
    case 'onboarding': html = renderSettings(nav, true); break;
    case 'home': html = renderHome(nav); break;
    case 'plan': html = renderPlan(nav, planOffset); break;
    case 'day': html = renderDay(nav, route.params.date, route.params.alt ?? null); break;
    case 'extra': html = renderExtra(nav, route.params.date); break;
    case 'library': html = renderLibrary(nav, libQuery, libFilter, libMine, libMuscle); break;
    case 'exercise': html = renderExercise(nav, route.params.id); break;
    case 'kit': html = renderKit(nav); break;
    case 'kit-item': html = renderKitItem(nav, route.params.id); break;
    case 'progress': html = renderProgress(nav); break;
    case 'settings': html = renderSettings(nav, false); break;
    case 'fecho': {
      // é um ecrã inteiro como o fim da sessão, e usa o mesmo contentor
      const [y, m, d] = String(route.params.date).split('-').map(Number);
      view.innerHTML = '';
      montarFecho(view, nav, new Date(y, m - 1, d));
      if (scrollTop) window.scrollTo(0, 0);
      return;
    }
    case 'session':
      view.innerHTML = '';
      cleanup = mountSession(view, nav, route.params.date, route.params.alt ?? null, { soRegistar: !!route.params.registar });
      return;
  }
  view.innerHTML = html;
  view.querySelectorAll('[data-fig]').forEach(hostEl => {
    figOffs.push(mountFigure(hostEl, hostEl.dataset.fig, { size: 300, maxH: 300, period: 3400, animate: state.profile.animate !== false }));
  });
  view.classList.remove('enter'); void view.offsetWidth; view.classList.add('enter');
  if (scrollTop) window.scrollTo(0, 0);

  tabs.querySelectorAll('button').forEach(b => b.classList.toggle('on', b.dataset.tab === TAB_OF[route.name]));
  if (route.name === 'onboarding' || route.name === 'settings') bindSettings(view, nav, route.name === 'onboarding');
  if (route.name === 'library') {
    const inp = view.querySelector('[data-lib-search]');
    inp?.addEventListener('input', () => { libQuery = inp.value; const pos = inp.selectionStart; render(false); const n = view.querySelector('[data-lib-search]'); n?.focus(); try { n?.setSelectionRange(pos, pos); } catch { /* ok */ } });
    view.querySelectorAll('[data-lib-filter]').forEach(b => b.addEventListener('click', () => { libFilter = b.dataset.libFilter; render(false); }));
    view.querySelectorAll('[data-lib-muscle]').forEach(b => b.addEventListener('click', () => { libMuscle = b.dataset.libMuscle; render(false); }));
    view.querySelector('[data-lib-mine]')?.addEventListener('change', e => { libMine = e.target.checked; render(false); });
  }
  if (route.name === 'exercise') {
    view.querySelector('[data-anim-toggle]')?.addEventListener('click', () => {
      update(s => { s.profile.animate = s.profile.animate === false; });
      render(false); // o rótulo do botão é derivado do estado em figCaption
    });
    view.querySelector('[data-flag]')?.addEventListener('click', e => {
      const on = marcarFigura(e.currentTarget.dataset.flag);
      toast(on ? 'Marcada. Fica no Perfil, com espaço para uma nota.' : 'Marca removida');
      render(false);
    });
  }
  if (route.name === 'exercise') {
    view.querySelectorAll('[data-level]').forEach(b => b.addEventListener('click', () => {
      const chain = b.dataset.level, dir = Number(b.dataset.dir);
      update(s => { const max = chainLevels(chain).length; s.chainLevels[chain] = Math.min(max, Math.max(1, (s.chainLevels[chain] || 1) + dir)); s.chainStreak[chain] = 0; });
      toast('Nível ajustado'); render(false);
    }));
  }
  // Treino avulso: a duração escolhe-se primeiro e fica; o tipo confirma.
  if (route.name === 'extra') {
    const data = route.params.date;
    let minutos = extraDe(data)?.minutos || Math.max(30, getState().profile.minutes || 30);
    view.querySelectorAll('[data-extra-min]').forEach(b => b.addEventListener('click', () => {
      minutos = Number(b.dataset.extraMin);
      const ja = extraDe(data);
      if (ja) marcarExtra(data, ja.tipo, minutos);
      view.querySelectorAll('[data-extra-min]').forEach(o => o.classList.toggle('on', o === b));
    }));
    view.querySelectorAll('[data-extra-tipo]').forEach(b => b.addEventListener('click', () => {
      marcarExtra(data, b.dataset.extraTipo, minutos);
      toast('Treino montado. Não conta para a semana.');
      nav.go('day', { date: data });
    }));
  }
  // Modo recém-nascido: as duas respostas ficam no ecrã até ele montar o treino;
  // só aí se guardam, já com o tipo resolvido.
  view.querySelectorAll('[data-bebe-perguntas]').forEach(card => {
    const data = card.dataset.bebePerguntas;
    const montar = card.querySelector('[data-bebe-montar]');
    const escolhido = attr => card.querySelector(`[${attr}].on`)?.getAttribute(attr) || null;
    const grupo = attr => card.querySelectorAll(`[${attr}]`).forEach(b => b.addEventListener('click', () => {
      card.querySelectorAll(`[${attr}]`).forEach(o => { o.classList.toggle('on', o === b); o.setAttribute('aria-pressed', String(o === b)); });
      const pronto = escolhido('data-bebe-min') && escolhido('data-bebe-sono');
      montar.disabled = !pronto;
      montar.textContent = pronto ? 'Montar o treino' : 'Diz como dormiste';
    }));
    grupo('data-bebe-min'); grupo('data-bebe-sono');
    montar.addEventListener('click', () => {
      const min = escolhido('data-bebe-min'), sono = escolhido('data-bebe-sono');
      if (!min || !sono) return;
      update(s => { responderBebe(s, data, Number(min), sono); });
      render(false);
    });
  });
  view.querySelectorAll('[data-bebe-tipo]').forEach(b => b.addEventListener('click', () => {
    update(s => { definirTipoBebe(s, b.dataset.date, b.dataset.bebeTipo); });
    render(false);
  }));
  view.querySelectorAll('[data-bebe-limpar]').forEach(b => b.addEventListener('click', () => {
    update(s => { limparBebe(s, b.dataset.bebeLimpar); });
    render(false);
  }));
  const hojeISO = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
  view.querySelectorAll('[data-passeio]').forEach(b => b.addEventListener('click', () => {
    update(s => { addPasseio(s, hojeISO(), Number(b.dataset.passeio)); });
    toast(`+${b.dataset.passeio} min de passeio`);
    render(false);
  }));
  view.querySelector('[data-passeio-limpar]')?.addEventListener('click', () => {
    update(s => { limparPasseio(s, hojeISO()); });
    render(false);
  });
  view.querySelector('[data-discos-adiar]')?.addEventListener('click', () => {
    const d = new Date(); d.setDate(d.getDate() + 60);
    update(s => { s.profile.discosAdiadoAte = d.toISOString().slice(0, 10); });
    toast('Volto a lembrar daqui a dois meses');
    render(false);
  });
  view.querySelector('[data-discos-comprei]')?.addEventListener('click', () => {
    toast('Sobe o peso máximo por halter no Perfil');
    nav.go('settings');
  });
  const corrigir = view.querySelector('[data-corrigir]');
  if (corrigir) {
    ligarMmss(corrigir);
    corrigir.querySelector('[data-guardar-correcao]').addEventListener('click', () => {
      const seconds = lerMmss(corrigir);
      if (!seconds) return toast('Falta o tempo');
      const dist = Number(String(corrigir.querySelector('[data-c-dist]')?.value || '').replace(',', '.')) || null;
      corrigirCardio(corrigir.dataset.corrigir, { seconds, dist });
      toast('Registo corrigido');
      render(false);
    });
  }
  view.querySelectorAll('[data-rm-extra]').forEach(b => b.addEventListener('click', () => {
    removerExtra(b.dataset.rmExtra);
    toast('Voltou a ser dia de descanso');
    nav.go('home');
  }));

  view.querySelectorAll('[data-mover]').forEach(b => b.addEventListener('click', () => {
    const { mover, para } = b.dataset;
    moverTreino(mover, para);
    toast('Treino trocado de dia');
    render(false);
  }));
  view.querySelectorAll('[data-swap]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const date = route.params.date; if (!date) return;
    update(s => { s.swaps[date] = { ...(s.swaps[date] || {}), [b.dataset.swap]: b.dataset.alt }; });
    toast('Trocado pela versão em casa'); render(false);
  }));
  view.querySelectorAll('[data-unswap]').forEach(b => b.addEventListener('click', e => {
    e.stopPropagation();
    const date = route.params.date; if (!date) return;
    update(s => {
      if (!s.swaps[date]) return;
      delete s.swaps[date][b.dataset.unswap];
      if (!Object.keys(s.swaps[date]).length) delete s.swaps[date];
    });
    toast('Voltou ao exercício de barra'); render(false);
  }));
}

// teclado: o que é tocável mas não é <button> responde a Enter e espaço
document.addEventListener('keydown', e => {
  if (e.key !== 'Enter' && e.key !== ' ') return;
  const el = e.target.closest('[data-nav][role="button"]');
  if (!el) return;
  e.preventDefault();
  el.click();
});

// navegação por delegação
document.addEventListener('click', e => {
  const el = e.target.closest('[data-nav]');
  if (!el || el.closest('.srun')) return;
  const n = el.dataset.nav;
  if (n === 'back') return nav.back();
  if (n === 'session') return nav.go('session', { date: el.dataset.date, alt: el.dataset.alt != null ? Number(el.dataset.alt) : null, registar: el.dataset.registar === '1' });
  if (n === 'day') return nav.go('day', { date: el.dataset.date, alt: el.dataset.alt != null ? Number(el.dataset.alt) : null });
  if (n === 'extra') return nav.go('extra', { date: el.dataset.date });
  if (n === 'fecho') return nav.go('fecho', { date: el.dataset.date });
  if (n === 'exercise') return nav.go('exercise', { id: el.dataset.ex });
  if (n === 'kit-item') return nav.go('kit-item', { id: el.dataset.kit });
  nav.go(n);
});
document.addEventListener('click', e => {
  const b = e.target.closest('[data-plan-offset]');
  if (b) { planOffset = Number(b.dataset.planOffset); render(); }
});
tabs.addEventListener('click', e => {
  const b = e.target.closest('button[data-tab]');
  if (!b) return;
  if (b.dataset.tab === 'plan') planOffset = 0;
  history.length = 0;
  nav.go(b.dataset.tab);
});

// objetivo agendado
update(s => { if (applyPendingGoal(s)) setTimeout(() => toast('Novo ciclo: objetivo atualizado'), 500); });

// service worker
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('./sw.js').then(reg => {
    reg.addEventListener('updatefound', () => {
      const nw = reg.installing;
      nw?.addEventListener('statechange', () => { if (nw.state === 'installed' && navigator.serviceWorker.controller) toast('Nova versão disponível. Fecha e reabre a app.'); });
    });
  }).catch(() => { /* offline ou file:// */ });
}

// Sincronização automática: só com sessão iniciada por ele. Falhar em silêncio é
// de propósito — a app tem de continuar a funcionar sem rede, e o ecrã das
// Definições diz quando foi a última vez que correu bem.
let avisouFormato = false; // o aviso de formato diz-se uma vez por sessão, não a cada gravação
let emCurso = Promise.resolve();

// Uma de cada vez: duas a correr ao mesmo tempo liam o mesmo servidor e a segunda
// podia enviar uma cópia sem o que a primeira acabou de juntar.
function sincronizarJa({ avisar = false, keepalive = false } = {}) {
  if (!sync.ligado()) return emCurso;
  emCurso = emCurso.then(() => sync.sincronizar(getState(), dados => {
    // Guarda a hora que vem no documento: ver `persist` em store.js.
    importJSON(JSON.stringify(dados), { manterHora: true });
    render(false);
  }, { keepalive }))
    .then(r => { marcarSincronizado(); if (avisar && (r.acao === 'recebido' || r.acao === 'juntado')) toast(r.texto); })
    .catch(e => { if (e.message === sync.ERRO_FORMATO && !avisouFormato) { avisouFormato = true; toast(e.message); } });
  return emCurso;
}

// Envio de cada alteração, com folga de 4 segundos para não fazer um pedido por
// cada tecla das definições.
let porEnviar = null;
subscribe(() => {
  if (!sync.ligado()) return;
  clearTimeout(porEnviar);
  porEnviar = setTimeout(() => { porEnviar = null; sincronizarJa(); }, 4000);
});

// Ao abrir, vê se o outro aparelho tem novidades.
sincronizarJa({ avisar: true });

// No iPhone e no iPad a app não arranca de novo quando volta do segundo plano:
// retoma onde estava. Por isso:
// - ao sair (bloquear o ecrã, mudar de app), envia já o que estava à espera dos 4
//   segundos. Guardar o treino e bloquear o telefone logo a seguir é o normal, e
//   sem isto o treino ficava no iPhone até à próxima vez que lhe pegasse.
// - ao voltar, vai buscar o que o outro aparelho entretanto mandou.
let ultimaBusca = Date.now();
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState === 'hidden') {
    if (porEnviar) { clearTimeout(porEnviar); porEnviar = null; sincronizarJa({ keepalive: true }); }
    return;
  }
  if (Date.now() - ultimaBusca < 30000) return;
  ultimaBusca = Date.now();
  sincronizarJa({ avisar: true });
});
render();
