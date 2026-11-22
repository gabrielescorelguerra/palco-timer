/*
 * Tutorial guiado: um passeio pelas telas reais do app. Cada passo destaca uma
 * parte da interface (e troca de aba sozinho quando precisa) com uma explicação ao lado.
 * Não altera nenhum dado do usuário — apenas lê o que está na tela.
 */
const TOUR_STEPS = [
  {
    section: 'Início', view: 'operar', title: 'Bem-vindo ao Palco Timer',
    body: [
      'Este passeio mostra tudo que o app faz, usando as telas reais. Leva uns 4 minutos.',
      'O app tem **três telas** (abas no topo): **Operar**, para conduzir o culto; **Culto**, para montar o roteiro; e **Temas do palco**, para desenhar o que aparece no telão.',
      'Use **→** e **←** do teclado, ou os botões. **Esc** sai a qualquer momento.',
    ],
  },

  // ---------- Operar ----------
  {
    section: 'Operar', view: 'operar', target: '#op-service', title: 'Escolha o culto',
    body: ['Aqui você escolhe qual culto vai conduzir. Ao lado, o app mostra quantos momentos ele tem, a duração total e — depois que o culto começa — a **previsão de término** e quanto ele está adiantado ou atrasado.'],
  },
  {
    section: 'Operar', view: 'operar', target: '#op-list', place: 'right', title: 'O roteiro do culto',
    body: [
      'Cada linha é um **momento** (louvor, oração, palavra…), com o horário previsto e a duração. A barra colorida acima mostra a proporção de cada um.',
      '**Clique em qualquer linha** para ir direto a esse momento — o palco muda na hora. O momento atual fica destacado e mostra uma barra de progresso.',
    ],
  },
  {
    section: 'Operar', view: 'operar', target: '.now', title: 'O momento no ar',
    body: ['Aqui está o que o palco está mostrando: o tipo e o título do momento, e o **tempo restante**. O número fica amarelo quando falta pouco e **vermelho com sinal de menos** quando o tempo estoura.'],
  },
  {
    section: 'Operar', view: 'operar', target: '.transport', title: 'Iniciar, pausar e navegar',
    body: [
      '**Iniciar / Pausar** controla o relógio. As setas vão ao momento anterior ou ao próximo, e a seta circular **recomeça** o momento atual.',
      'Ao trocar de momento com o timer rodando, o novo começa a contar sozinho.',
    ],
  },
  {
    section: 'Operar', view: 'operar', target: '#op-clock', title: 'Hora atual no lugar do timer',
    body: ['Clique aqui para o palco mostrar a **hora atual** no lugar do timer. É como um outro timer: o do momento **fica pausado** e, ao voltar, **retoma de onde parou**. A tecla **H** faz o mesmo.', 'Para um momento que só mostra a hora, adicione um **Relógio** ao roteiro (na tela Culto).'],
  },
  {
    section: 'Operar', view: 'operar', target: '#op-adjust', title: 'Ajustar o tempo',
    body: ['O pregador pediu mais cinco minutos? Use **+1** ou **+5 min** para dar mais tempo ao momento atual (ou **−** para encurtar). Isso vale só para este momento e o palco atualiza na hora.'],
  },
  {
    section: 'Operar', view: 'operar', target: '.console', place: 'left', title: 'Louvor dividido ao meio',
    body: [
      'Quando o louvor é interrompido (por um aviso, uma oração…), basta **clicar no outro momento**. O louvor fica **em espera**, guardando o tempo que já usou.',
      'Na hora de voltar, clique no louvor — ou em **Retomar**, no painel “Em espera” que aparece à direita — e ele **continua de onde parou**. A previsão de término já leva em conta o que falta nele.',
    ],
  },
  {
    section: 'Operar', view: 'operar', target: '#op-msgs', title: 'Avisos ao palco',
    body: ['Um clique em **Falta 1 minuto**, **Encerrar** ou outro aviso pronto faz a mensagem aparecer em destaque no palco. Clique de novo para tirar. Você também pode digitar um aviso na hora e enviar. Os avisos prontos são editados na tela **Culto**.'],
  },
  {
    section: 'Operar', view: 'operar', target: '.preview', place: 'left', title: 'Prévia do palco',
    body: ['Este é o espelho do que está no telão, com o tema do culto. Assim você confere o resultado sem olhar para o palco.'],
  },
  {
    section: 'Operar', view: 'operar', target: '#output', place: 'bottom', title: 'O timer do palco',
    body: [
      '**Abrir timer do palco** cria uma janela só com o timer. **Arraste-a para o telão/monitor** do palco e dê **duplo clique** (ou aperte **F11**) para tela cheia.',
      'Em tela cheia, ao mexer o mouse aparece um **X** no canto para fechar. Clique com o **botão direito** no timer para “sempre por cima” e “enviar para a tela”. Com dois monitores, o botão **Enviar para** faz isso por aqui.',
    ],
  },
  {
    section: 'Operar', view: 'operar', target: '.shortcuts', place: 'left', title: 'Atalhos de teclado',
    body: ['Com as mãos no teclado: **Espaço** inicia/pausa, **← →** trocam de momento, **R** recomeça, **↑ ↓** ajustam um minuto e **Esc** tira o aviso do palco.'],
  },

  // ---------- Culto ----------
  {
    section: 'Culto', view: 'editar', target: '.sidebar', place: 'right', title: 'Seus cultos',
    body: [
      'Aqui ficam todos os cultos. Use **Novo** para criar um, e passe o mouse sobre um culto para **duplicar**, **exportar** (arquivo para levar a outro computador) ou **excluir**. O botão de importar fica no topo da lista.',
      'A bolinha verde marca o culto **em operação**. Você pode preparar o culto de quarta enquanto o de domingo está rodando — editar não interfere no timer.',
    ],
  },
  {
    section: 'Culto', view: 'editar', target: '.svc-form', title: 'Dados do culto',
    body: ['Dê um **nome** ao culto, defina o **horário de início** (assim cada momento ganha seu horário previsto) e escolha o **tema do palco** que ele vai usar. À direita, o total e a hora em que o culto deve terminar.'],
  },
  {
    section: 'Culto', view: 'editar', target: '#svc-items', place: 'top', title: 'Os momentos do culto',
    body: [
      'Cada linha é um momento: **tipo**, **cor**, **título** (é o que aparece no palco), **duração** em minutos e uma **anotação** que só você vê.',
      'Arraste o ícone ⠿ para **reordenar**. A **cor** de cada momento pode ser usada pelo tema: na barra de progresso, no brilho do fundo e nos textos.',
    ],
  },
  {
    section: 'Culto', view: 'editar', target: '.add-bar', place: 'top', title: 'Adicionar momentos',
    body: [
      'Um clique em **Louvor**, **Oração**, **Palavra** etc. acrescenta o momento já com uma duração e uma cor sugeridas. Depois é só ajustar.',
      'Depois do traço ficam os momentos **sem contagem**, que mostram outra coisa no lugar do timer: **Relógio** (a hora atual) e **Nomes** (um texto livre, como nomes de aniversariantes ou um versículo — escreva o texto na própria linha).',
    ],
  },
  {
    section: 'Culto', view: 'editar', target: '.panel', place: 'left', title: 'Avisos prontos',
    body: ['Esta é a sua lista de **avisos ao palco**. Escreva os que você mais usa, mude a ordem com a seta e apague os que não precisa. Eles viram botões na tela Operar.'],
  },

  // ---------- Temas ----------
  {
    section: 'Temas', view: 'temas', target: '#th-list', place: 'right', title: 'Temas do palco',
    body: ['Um **tema** é o visual do telão. O app já vem com três. Use **Novo** para criar a partir de um modelo ou do zero, **duplicar** para variar um tema existente, e **exportar/importar** para compartilhar — as imagens vão junto no arquivo.'],
  },
  {
    section: 'Temas', view: 'temas', target: '#layers', place: 'right', title: 'Camadas',
    body: [
      'O tema é feito de **camadas**: timer, textos, barra de progresso, imagens, formas e **relógio com a hora atual**. Use **Adicionar** para incluir novas.',
      'Passe o mouse sobre uma camada para trazê-la para frente/trás, duplicar ou excluir. **Fundo e cores do tema** (no topo da lista) controla o fundo e os alertas.',
    ],
  },
  {
    section: 'Temas', view: 'temas', target: '#canvas-host', place: 'top', title: 'Arraste para montar',
    body: ['Clique numa camada para selecionar e **arraste para mover** ou use as **alças** para redimensionar. Linhas rosa ajudam a alinhar ao centro e às bordas. As **setas do teclado** movem de leve (com Shift, mais rápido) e **Delete** apaga.'],
  },
  {
    section: 'Temas', view: 'temas', target: '#ed-mode', place: 'bottom', title: 'Teste os estados',
    body: ['Veja como o tema fica quando o timer está **Normal**, em **Atenção** (falta pouco) ou **Estourado**, e simule um **aviso** na tela. “Ao vivo” mostra o que está acontecendo agora no culto.'],
  },
  {
    section: 'Temas', view: 'temas', target: '#props', place: 'left', title: 'Propriedades',
    body: [
      'Aqui você ajusta a camada selecionada: fonte, tamanho, cores, sombra, posição e quando ela aparece.',
      'Nos textos, os botões de **variáveis** inserem informações do culto: título, tipo, **próximo momento**, aviso, hora atual, término previsto… Sem nada selecionado, aqui ficam o **fundo** (cor, degradê ou imagem) e as cores dos **alertas**.',
    ],
  },

  // ---------- Geral ----------
  {
    section: 'Geral', view: 'operar', target: '#btn-remote', place: 'bottom', title: 'Controle pelo celular',
    body: [
      'Este botão abre a janela do **controle remoto**. Ela mostra um **código de 6 letras** e um **QR code**: aponte a câmera do celular para o QR (ou abra o seu site e digite o código) e o celular vira um controle do timer.',
      'O que for tocado no celular — iniciar, pausar, trocar de momento, retomar, ajustar o tempo, mostrar a hora, enviar avisos — acontece aqui na hora. Na primeira vez, informe o endereço do site que você publicou (veja a pasta **server** do projeto).',
    ],
  },
  {
    section: 'Geral', view: 'operar', target: '#btn-appearance', place: 'bottom', title: 'Aparência do aplicativo',
    body: ['Escolha entre seis aparências para o painel de controle: **Noturno**, **Grafite** (cinza escuro), **Preto**, **Verbo da Vida**, **Claro** e **Claro quente**. Isso muda só o painel; o telão continua com o tema do culto.'],
  },
  {
    section: 'Geral', view: 'operar', target: '#btn-tutorial', place: 'bottom', title: 'Pronto!',
    body: [
      'Tudo é salvo automaticamente, e se o app fechar no meio do culto ele **retoma de onde parou**.',
      'Para rever este tutorial quando quiser, clique neste botão **?** (ou use o menu **Ajuda**). Bom culto!',
    ],
  },
];

const Tutorial = {
  active: false,
  index: 0,
  returnView: 'operar',
  els: null,
  token: 0,
  PAD: 8,

  start({ auto = false } = {}) {
    if (this.active) return;
    this.active = true;
    this.returnView = App.view;
    this.build();
    document.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', this.onResize);
    this.show(0, { auto });
  },

  /** Fecha o tutorial; `completed` marca como visto (também ao pular, para não reabrir sozinho). */
  close() {
    if (!this.active) return;
    this.active = false;
    this.token++;
    document.removeEventListener('keydown', this.onKey, true);
    window.removeEventListener('resize', this.onResize);
    this.els.root.remove();
    this.els = null;
    if (App.view !== this.returnView) App.showView(this.returnView);
    if (!App.data.tutorialSeen) {
      App.data.tutorialSeen = true;
      api.data.save(App.data);
    }
    $('#btn-tutorial').focus();
  },

  build() {
    const spot = h('div', { class: 'tour-spot' });
    const card = h('section', { class: 'tour-card', role: 'dialog', 'aria-modal': 'true', 'aria-labelledby': 'tour-title', 'aria-live': 'polite' });
    const root = h('div', { class: 'tour' }, spot, card);
    document.body.append(root);
    this.els = { root, spot, card };
  },

  /** Mostra o passo `i`, trocando de aba se for preciso. */
  async show(i, { auto = false } = {}) {
    const step = TOUR_STEPS[i];
    const token = ++this.token;
    this.index = i;
    const { card } = this.els;
    card.classList.add('is-leaving');

    if (step.view !== App.view) {
      App.showView(step.view);
      await new Promise((r) => setTimeout(r, 260)); // espera a animação de entrada da tela
      if (token !== this.token) return;
    }
    this.renderCard(step, i, auto);
    this.place(step);
    card.classList.remove('is-leaving');
    replay(card, 'is-entering');
    card.querySelector('.tour-next').focus({ preventScroll: true });
  },

  renderCard(step, i, auto) {
    const last = i === TOUR_STEPS.length - 1;
    const body = step.body.map((p) => h('p', {}, ...this.rich(p)));
    this.els.card.replaceChildren(
      h('div', { class: 'tour-head' },
        h('span', { class: 'tour-section' }, step.section),
        h('span', { class: 'tour-count' }, `${i + 1} de ${TOUR_STEPS.length}`)),
      h('div', { class: 'tour-progress', 'aria-hidden': 'true' }, h('i', { style: { width: ((i + 1) / TOUR_STEPS.length) * 100 + '%' } })),
      h('h2', { id: 'tour-title', class: 'tour-title' }, step.title),
      h('div', { class: 'tour-body' }, body),
      h('div', { class: 'tour-actions' },
        last ? h('span') : h('button', { type: 'button', class: 'btn-ghost', onclick: () => this.close() }, auto && i === 0 ? 'Agora não' : 'Pular tutorial'),
        h('span', { class: 'tour-nav' },
          i > 0 ? h('button', { type: 'button', onclick: () => this.show(i - 1) }, 'Voltar') : null,
          h('button', { type: 'button', class: 'btn-primary tour-next', onclick: () => (last ? this.close() : this.show(i + 1)) }, last ? 'Concluir' : i === 0 ? 'Começar' : 'Próximo'))));
  },

  /** Texto com **negrito** simples, sem inserir HTML. */
  rich(text) {
    return text.split(/\*\*(.+?)\*\*/g).map((part, idx) => (idx % 2 ? h('strong', {}, part) : part));
  },

  // ---------- posicionamento ----------
  place(step) {
    const { spot, card } = this.els;
    const target = step.target ? $(step.target) : null;
    const vw = window.innerWidth, vh = window.innerHeight;
    const M = 14;

    if (!target || target.offsetParent === null) {
      // sem alvo (abertura): escurece tudo e centraliza o cartão
      Object.assign(spot.style, { left: vw / 2 + 'px', top: vh / 2 + 'px', width: '0px', height: '0px', opacity: '1' });
      Object.assign(card.style, { left: Math.round((vw - card.offsetWidth) / 2) + 'px', top: Math.round((vh - card.offsetHeight) / 2) + 'px' });
      return;
    }

    target.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    const r = target.getBoundingClientRect();
    // o destaque nunca passa da janela (alvos maiores que a tela, como listas longas)
    const x = Math.max(4, r.left - this.PAD), y = Math.max(4, r.top - this.PAD);
    const w = Math.min(vw - 4, r.right + this.PAD) - x, hgt = Math.min(vh - 4, r.bottom + this.PAD) - y;
    Object.assign(spot.style, { left: x + 'px', top: y + 'px', width: w + 'px', height: hgt + 'px', opacity: '1' });

    const cw = card.offsetWidth, ch = card.offsetHeight;
    const clamp = (p) => ({ left: Math.min(Math.max(M, p.left), vw - cw - M), top: Math.min(Math.max(M, p.top), vh - ch - M) });
    const overlaps = (p) => !(p.left + cw + 4 < x || p.left - 4 > x + w || p.top + ch + 4 < y || p.top - 4 > y + hgt);
    const sides = {
      right: { left: x + w + M, top: y + (hgt - ch) / 2 },
      left: { left: x - cw - M, top: y + (hgt - ch) / 2 },
      bottom: { left: x + (w - cw) / 2, top: y + hgt + M },
      top: { left: x + (w - cw) / 2, top: y - ch - M },
    };
    // cada lado é ajustado aos limites da janela; vale o primeiro que não cobre o destaque
    const options = [step.place, 'right', 'left', 'bottom', 'top'].filter(Boolean).map((side) => clamp(sides[side]));
    // alvo grande demais para o cartão ficar ao lado: ele se apoia na base do alvo, deixando o topo visível
    const pos = options.find((o) => !overlaps(o)) || clamp({ left: x + (w - cw) / 2, top: y + hgt - ch - M });
    Object.assign(card.style, { left: Math.round(pos.left) + 'px', top: Math.round(pos.top) + 'px' });
  },

  onResize: () => { if (Tutorial.active) Tutorial.place(TOUR_STEPS[Tutorial.index]); },

  // ---------- teclado: durante o tutorial, nada vaza para o resto do app ----------
  onKey: (e) => {
    const t = Tutorial;
    const last = t.index === TOUR_STEPS.length - 1;
    const actions = {
      ArrowRight: () => (last ? t.close() : t.show(t.index + 1)),
      Enter: () => (last ? t.close() : t.show(t.index + 1)),
      ArrowLeft: () => t.index > 0 && t.show(t.index - 1),
      Escape: () => t.close(),
    };
    e.stopImmediatePropagation();
    const act = actions[e.key];
    if (e.key === 'Tab') {
      // mantém o foco dentro do cartão
      const items = [...t.els.card.querySelectorAll('button')];
      const first = items[0], lastBtn = items[items.length - 1];
      if (e.shiftKey && document.activeElement === first) { e.preventDefault(); lastBtn.focus(); }
      else if (!e.shiftKey && document.activeElement === lastBtn) { e.preventDefault(); first.focus(); }
      return;
    }
    e.preventDefault();
    if (act) act();
  },
};
