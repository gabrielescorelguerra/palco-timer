const test = require('node:test');
const assert = require('node:assert/strict');
const T = require('../src/shared/timing');

const svc = {
  id: 's1', name: 'Culto', start: '19:30',
  items: [
    { id: 'a', kind: 'Louvor', title: 'Louvor', minutes: 20, note: '', color: '#111111' },
    { id: 'b', kind: 'Oração', title: '', minutes: 3, note: '', color: '#222222' },
    { id: 'c', kind: 'Palavra', title: 'Palavra', minutes: 40, note: '', color: '#333333' },
  ],
};
const theme = { warnSeconds: 60 };

test('formato do timer', () => {
  assert.equal(T.fmtTimer(272000), '04:32');
  assert.equal(T.fmtTimer(500), '00:01'); // arredonda para cima enquanto falta tempo
  assert.equal(T.fmtTimer(0), '00:00');
  assert.equal(T.fmtTimer(-500), '00:00');
  assert.equal(T.fmtTimer(-12000), '-00:12');
  assert.equal(T.fmtTimer(3723000), '1:02:03');
});

test('formatos de horário e duração', () => {
  assert.equal(T.fmtHHMM(19 * 60 + 30), '19:30');
  assert.equal(T.fmtHHMM(24 * 60 + 5), '00:05');
  assert.equal(T.fmtDuration(45), '45 min');
  assert.equal(T.fmtDuration(2.5), '2,5 min');
  assert.equal(T.fmtDuration(80), '1h20');
});

test('horários previstos', () => {
  assert.deepEqual(T.plannedStarts(svc).map(T.fmtHHMM), ['19:30', '19:50', '19:53']);
  assert.equal(T.plannedStarts({ ...svc, start: '' }), null);
});

test('iniciar, pausar e continuar acumulam o tempo certo', () => {
  let r = T.initialRun(svc);
  r = T.toggleRun(r, 1000);            // inicia
  assert.equal(T.elapsedMs(r, 6000), 5000);
  r = T.toggleRun(r, 6000);            // pausa com 5s
  assert.equal(T.elapsedMs(r, 60000), 5000);
  r = T.toggleRun(r, 60000);           // continua
  assert.equal(T.elapsedMs(r, 61000), 6000);
});

test('ir para outro momento zera o tempo e mantém rodando', () => {
  let r = T.toggleRun(T.initialRun(svc), 0);
  r = T.gotoItem(r, svc, 2, 10000);
  assert.equal(r.itemId, 'c');
  assert.equal(r.running, true);
  assert.equal(T.elapsedMs(r, 15000), 5000);
  assert.equal(T.gotoItem(r, svc, 9, 0), r); // fora do roteiro: não muda
});

test('ajuste de tempo nunca deixa a duração negativa', () => {
  let r = T.gotoItem(T.initialRun(svc), svc, 1, 0); // 3 min
  r = T.adjustRun(r, svc, -5 * 60000);
  assert.equal(T.durationMs(r, svc), 0);
  r = T.adjustRun(r, svc, 60000);
  assert.equal(T.durationMs(r, svc), 60000);
});

test('reordenar o roteiro não muda o momento em execução', () => {
  const r = T.gotoItem(T.initialRun(svc), svc, 2, 0);
  const reordered = { ...svc, items: [svc.items[2], svc.items[0], svc.items[1]] };
  const resolved = T.resolveRun(r, reordered, 0);
  assert.equal(resolved.itemId, 'c');
  assert.equal(resolved.index, 0);
});

test('excluir o momento atual passa para o que ficou na mesma posição', () => {
  let r = T.toggleRun(T.gotoItem(T.initialRun(svc), svc, 1, 0), 0);
  const without = { ...svc, items: [svc.items[0], svc.items[2]] };
  r = T.resolveRun(r, without, 50000);
  assert.equal(r.itemId, 'c');
  assert.equal(T.elapsedMs(r, 50000), 0);
});

test('run de outro culto é descartado', () => {
  const r = T.resolveRun({ ...T.initialRun(svc), serviceId: 'outro' }, svc, 0);
  assert.equal(r.serviceId, 's1');
  assert.equal(r.itemId, 'a');
});

test('estados normal, atenção e estourado', () => {
  const base = T.snapshot(T.initialRun(svc), svc, theme);
  const at = (elapsedBase) => T.readSnapshot({ ...base, elapsedBase }, 0).state;
  assert.equal(at(0), 'ok');
  assert.equal(at(19 * 60000 + 30000), 'warn');
  assert.equal(at(20 * 60000 + 1000), 'over');
});

test('snapshot usa o tipo quando o título está vazio', () => {
  const s = T.snapshot(T.gotoItem(T.initialRun(svc), svc, 0, 0), svc, theme);
  assert.equal(s.next.title, 'Oração');
  assert.equal(s.afterMs, 43 * 60000);
});

test('previsão de término soma o restante do momento e os seguintes', () => {
  const r = T.toggleRun(T.initialRun(svc), 0);
  assert.equal(T.forecastEnd(r, svc, 5 * 60000), 5 * 60000 + 15 * 60000 + 43 * 60000);
});

test('variáveis de texto e itens vazios', () => {
  const s = T.snapshot(T.initialRun(svc), svc, theme);
  const vars = T.variables(s, T.readSnapshot(s, 0), 0);
  assert.equal(T.expandTemplate('{{title}} → {{next}}', vars).text, 'Louvor → Oração');
  assert.equal(T.expandTemplate('{{message}}', vars).empty, true);
  assert.equal(T.expandTemplate('{{inexistente}}', vars).text, '');
});

// ---------- momento interrompido (ex.: louvor dividido ao meio) ----------
const MIN = 60000;

test('momento interrompido guarda o tempo usado e continua de onde parou', () => {
  let r = T.toggleRun(T.initialRun(svc), 0);          // louvor (20 min) começa
  r = T.gotoItem(r, svc, 2, 12 * MIN);                // aos 12 min sai para a Palavra
  assert.deepEqual(T.parkedList(r, svc), [{ itemId: 'a', index: 0, remainingMs: 8 * MIN }]);
  assert.equal(T.elapsedMs(r, 12 * MIN), 0);          // Palavra começa do zero
  r = T.gotoItem(r, svc, 0, 52 * MIN);                // 40 min depois, volta ao louvor
  assert.equal(T.remainingMs(r, svc, 52 * MIN), 8 * MIN);
  assert.equal(r.running, true);
  assert.deepEqual(T.parkedList(r, svc), []); // a Palavra rodou os 40 min inteiros: concluída, não fica em espera
});

test('o ajuste de tempo do momento interrompido também é lembrado', () => {
  let r = T.toggleRun(T.initialRun(svc), 0);
  r = T.adjustRun(r, svc, 5 * MIN);
  r = T.gotoItem(r, svc, 1, 10 * MIN);
  r = T.gotoItem(r, svc, 0, 12 * MIN);
  assert.equal(T.durationMs(r, svc), 25 * MIN);
  assert.equal(T.remainingMs(r, svc, 12 * MIN), 15 * MIN);
});

test('momento concluído ou quase concluído não fica em espera', () => {
  let r = T.toggleRun(T.initialRun(svc), 0);
  r = T.gotoItem(r, svc, 1, 20 * MIN - 5000);         // faltavam 5 s
  assert.deepEqual(T.parkedList(r, svc), []);
  r = T.gotoItem(r, svc, 0, 30 * MIN);                // revisitar recomeça do zero
  assert.equal(T.elapsedMs(r, 30 * MIN), 0);
});

test('momento que nem começou não vai para a espera', () => {
  const r = T.gotoItem(T.initialRun(svc), svc, 1, 0);
  assert.deepEqual(r.parked, []);
});

test('dispensar tira o momento da espera; excluí-lo também', () => {
  let r = T.toggleRun(T.initialRun(svc), 0);
  r = T.gotoItem(r, svc, 1, 5 * MIN);
  assert.equal(T.parkedList(r, svc).length, 1);
  assert.equal(T.parkedList(T.dropParked(r, 'a'), svc).length, 0);
  const without = { ...svc, items: svc.items.slice(1) };
  assert.deepEqual(T.resolveRun(r, without, 0).parked, []);
});

test('previsão de término inclui o que falta nos momentos em espera', () => {
  let r = T.toggleRun(T.initialRun(svc), 0);
  r = T.gotoItem(r, svc, 1, 12 * MIN);                // louvor: faltam 8 min
  const end = T.forecastEnd(r, svc, 12 * MIN);
  assert.equal(end, 12 * MIN + 3 * MIN + 40 * MIN + 8 * MIN);
  assert.equal(T.snapshot(r, svc, theme).afterMs, 40 * MIN + 8 * MIN);
});

test('run salvo por versão anterior (sem "parked") continua funcionando', () => {
  const old = { serviceId: 's1', itemId: 'a', index: 0, running: false, anchor: 0, elapsedBase: 0, adjMs: 0, message: null };
  const r = T.resolveRun(old, svc, 0);
  assert.deepEqual(T.parkedList(r, svc), []);
  assert.equal(T.gotoItem(r, svc, 1, 0).itemId, 'b');
});

test('hora atual com segundos', () => {
  const s = T.snapshot(T.initialRun(svc), svc, theme);
  const vars = T.variables(s, T.readSnapshot(s, 0), new Date(2026, 0, 1, 19, 5, 9).getTime());
  assert.equal(vars.clock, '19:05');
  assert.equal(vars.clocks, '19:05:09');
});

test('passar rapidamente por um momento não o deixa em espera', () => {
  let r = T.toggleRun(T.initialRun(svc), 0);
  r = T.gotoItem(r, svc, 1, 12 * MIN);                // Oração
  r = T.gotoItem(r, svc, 0, 12 * MIN + 3000);         // volta ao louvor após 3 s
  assert.deepEqual(T.parkedList(r, svc), []);
  assert.equal(T.remainingMs(r, svc, 12 * MIN + 3000), 8 * MIN);
});

// ---------- hora atual no palco: pausa o timer, como se fosse outro timer ----------
test('hora atual no palco pausa o timer e, ao voltar, retoma de onde parou', () => {
  const at = new Date(2026, 0, 1, 20, 47, 30).getTime();
  let r = T.toggleRun(T.initialRun(svc), at - 5 * MIN);      // rodando há 5 min
  r = T.toggleClockMode(r, at);
  assert.equal(r.clockMode, true);
  assert.equal(r.running, false);                            // pausou
  assert.equal(T.elapsedMs(r, at + 10 * MIN), 5 * MIN);      // e não anda enquanto a hora está no palco
  const snap = T.snapshot(r, svc, theme);
  assert.equal(T.readSnapshot(snap, at).timer, '20:47');     // o palco mostra a hora
  assert.equal(T.variables(snap, T.readSnapshot(snap, at), at).timer, '20:47'); // {{timer}} também
  // o painel (sem o modo relógio) mostra o timer congelado
  assert.equal(T.readSnapshot({ ...snap, clockMode: false }, at + 10 * MIN).timer, '15:00');

  r = T.toggleClockMode(r, at + 10 * MIN);                   // volta ao timer
  assert.equal(r.clockMode, false);
  assert.equal(r.running, true);                             // retoma, porque estava rodando
  assert.equal(T.remainingMs(r, svc, at + 11 * MIN), 14 * MIN);
});

test('se o timer já estava pausado, voltar da hora não o faz rodar', () => {
  let r = T.initialRun(svc);
  r = T.toggleClockMode(r, 0);
  r = T.toggleClockMode(r, 1000);
  assert.equal(r.running, false);
});

test('Iniciar com a hora no palco volta ao timer e o põe para rodar', () => {
  let r = T.toggleClockMode(T.toggleRun(T.initialRun(svc), 0), 5000);
  r = T.toggleRun(r, 9000);
  assert.deepEqual([r.clockMode, r.running], [false, true]);
  assert.equal(T.elapsedMs(r, 9000), 5000);                  // continua dos 5 s, sem perder nem ganhar
});

test('trocar de momento encerra a hora no palco e mantém o ritmo', () => {
  let r = T.toggleClockMode(T.toggleRun(T.initialRun(svc), 0), 15 * MIN);
  r = T.gotoItem(r, svc, 2, 16 * MIN);
  assert.deepEqual([r.clockMode, r.running], [false, true]);  // estava rodando antes da hora → o novo roda
  assert.deepEqual(T.parkedList(r, svc).map((p) => p.itemId), ['a']);   // e o louvor ficou em espera, pausado
  assert.equal(T.parkedList(r, svc)[0].remainingMs, 5 * MIN);
});

// ---------- tipos de momento: relógio e texto no lugar do timer ----------
const mixed = {
  id: 's2', name: 'Culto', start: '19:30',
  items: [
    { id: 'a', kind: 'Louvor', mode: 'timer', title: 'Louvor', text: '', minutes: 20, note: '', color: '#111111' },
    { id: 'n', kind: 'Nomes', mode: 'text', title: 'Aniversariantes', text: 'Maria\nJoão', minutes: 0, note: '', color: '#222222' },
    { id: 'r', kind: 'Relógio', mode: 'clock', title: 'Hora', text: '', minutes: 0, note: '', color: '#333333' },
  ],
};

test('momento de texto mostra o texto; de relógio mostra a hora; ambos sem alertas', () => {
  const at = new Date(2026, 0, 1, 21, 5).getTime();
  let r = T.gotoItem(T.toggleRun(T.initialRun(mixed), 0), mixed, 1, 0);
  let snap = T.snapshot(r, mixed, theme);
  let read = T.readSnapshot(snap, at + 60 * MIN);              // muito além do tempo previsto
  assert.deepEqual([read.timer, read.mode, read.plain, read.state], ['Maria\nJoão', 'text', true, 'ok']);
  r = T.gotoItem(r, mixed, 2, 0);
  read = T.readSnapshot(T.snapshot(r, mixed, theme), at);
  assert.deepEqual([read.timer, read.mode, read.state], ['21:05', 'clock', 'ok']);
  assert.equal(T.readSnapshot(T.snapshot(r, mixed, theme), at + 60 * MIN).state, 'ok'); // uma hora depois, nada de estouro
});

test('relógio e texto nunca ficam "em espera" (não têm contagem para guardar)', () => {
  let r = T.toggleRun(T.gotoItem(T.initialRun(mixed), mixed, 1, 0), 0);
  r = T.gotoItem(r, mixed, 0, 5 * MIN);
  assert.deepEqual(r.parked, []);
});

test('o timer interrompido por um momento de texto continua de onde parou', () => {
  let r = T.toggleRun(T.initialRun(mixed), 0);
  r = T.gotoItem(r, mixed, 1, 8 * MIN);                        // louvor aos 8 min → nomes
  assert.equal(T.parkedList(r, mixed)[0].remainingMs, 12 * MIN);
  r = T.gotoItem(r, mixed, 0, 9 * MIN);
  assert.equal(T.remainingMs(r, mixed, 9 * MIN), 12 * MIN);
});
