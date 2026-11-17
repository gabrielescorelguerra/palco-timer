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

test('modo relógio: o palco mostra a hora atual e o painel segue contando', () => {
  const at = new Date(2026, 0, 1, 20, 47, 30).getTime();
  let r = T.toggleRun(T.initialRun(svc), at);
  assert.equal(r.clockMode, false);
  r = T.toggleClockMode(r);
  const snap = T.snapshot(r, svc, theme);
  assert.equal(snap.clockMode, true);
  assert.equal(T.readSnapshot(snap, at).timer, '20:47');
  assert.equal(T.variables(snap, T.readSnapshot(snap, at), at).timer, '20:47'); // {{timer}} também
  // a contagem continua correndo por baixo e o painel (clockMode desligado) a mostra
  assert.equal(T.readSnapshot({ ...snap, clockMode: false }, at + 5000).timer, '19:55');
  assert.equal(T.toggleClockMode(r).clockMode, false);
});

test('o modo relógio sobrevive a trocar de momento', () => {
  const r = T.gotoItem(T.toggleClockMode(T.initialRun(svc)), svc, 2, 0);
  assert.equal(r.clockMode, true);
});
