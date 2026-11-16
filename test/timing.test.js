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
