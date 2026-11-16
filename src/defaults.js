// Dados e temas padrão (executado no processo principal)
const crypto = require('crypto');
const uid = () => crypto.randomBytes(5).toString('hex');

const KINDS = {
  Louvor: 15, Oração: 3, Avisos: 5, Oferta: 5, Palavra: 40, Ceia: 10, Vídeo: 3, Outro: 5,
};

function comp(type, o) {
  const base = { id: uid(), type, name: '', x: 10, y: 10, w: 30, h: 10, opacity: 100, showWhen: 'always' };
  const byType = {
    text: { text: 'Texto', font: 'Montserrat', weight: 700, size: 48, fit: false, color: '#ffffff', align: 'center', valign: 'middle', upper: false, italic: false, spacing: 0, shadow: 0, bgColor: '', radius: 0, padX: 0, hideEmpty: false },
    timer: { font: 'Oswald', weight: 700, size: 200, fit: true, color: '#ffffff', align: 'center', valign: 'middle', shadow: 4, stateColors: true, blink: false },
    progress: { color: '#7c8cff', track: '#ffffff22', radius: 100, mode: 'remaining', stateColors: true },
    image: { src: '', fit: 'contain', radius: 0 },
    shape: { color: '#000000', radius: 0, borderColor: '#ffffff', borderWidth: 0 },
  };
  return Object.assign(base, byType[type], o);
}

function themeVerbo() {
  return {
    id: uid(), name: 'Verbo da Vida',
    bg: { color: '#0b1026', color2: '#241660', gradient: true, angle: 160, image: '', imageFit: 'cover', dim: 0 },
    warnSeconds: 60, warnColor: '#ffc94d', overColor: '#ff5d5d', tint: true, bgItem: true,
    components: [
      comp('image', { name: 'Logo', src: 'assets/logo.png', x: 3, y: 4, w: 5.6, h: 10 }),
      comp('text', { name: 'Culto', text: '{{service}}', x: 9.5, y: 5.5, w: 50, h: 7, align: 'left', size: 40, color: '#cdd3ff', upper: true, spacing: 4 }),
      comp('text', { name: 'Relógio', text: '{{clock}}', x: 78, y: 5.5, w: 19, h: 7, align: 'right', font: 'Oswald', weight: 400, size: 56, color: '#8d96d9' }),
      comp('text', { name: 'Tipo', text: '{{kind}}', x: 5, y: 19, w: 90, h: 6, size: 38, color: '#8c9bff', itemColor: true, upper: true, spacing: 8, hideEmpty: true }),
      comp('text', { name: 'Título', text: '{{title}}', x: 5, y: 25.5, w: 90, h: 13, fit: true, font: 'Montserrat', weight: 900, color: '#ffffff' }),
      comp('timer', { name: 'Timer', x: 5, y: 40, w: 90, h: 34 }),
      comp('progress', { name: 'Progresso', x: 12, y: 77, w: 76, h: 1.8, itemColor: true }),
      comp('text', { name: 'Próximo', text: 'Próximo: {{next}}', x: 5, y: 83, w: 90, h: 6, size: 42, weight: 400, color: '#aab2ff', hideEmpty: true }),
      comp('text', { name: 'Mensagem', text: '{{message}}', x: 15, y: 90, w: 70, h: 8, fit: true, weight: 900, color: '#1a1300', bgColor: '#ffd75e', radius: 20, padX: 30, hideEmpty: true, upper: true }),
    ],
  };
}

function themeMinimal() {
  return {
    id: uid(), name: 'Minimalista preto',
    bg: { color: '#000000', color2: '#000000', gradient: false, angle: 0, image: '', imageFit: 'cover', dim: 0 },
    warnSeconds: 60, warnColor: '#ffc94d', overColor: '#ff4d4d', tint: false,
    components: [
      comp('text', { name: 'Título', text: '{{title}}', x: 4, y: 3, w: 92, h: 10, fit: true, font: 'Inter', weight: 700, color: '#8a8a8a', align: 'left' }),
      comp('timer', { name: 'Timer', x: 2, y: 16, w: 96, h: 66, font: 'Inter', weight: 900, shadow: 0 }),
      comp('progress', { name: 'Progresso', x: 0, y: 97, w: 100, h: 3, radius: 0, itemColor: true }),
      comp('text', { name: 'Próximo', text: 'Próximo: {{next}}', x: 4, y: 86, w: 60, h: 6, align: 'left', font: 'Inter', weight: 400, size: 40, color: '#8a8a8a', hideEmpty: true }),
      comp('text', { name: 'Relógio', text: '{{clock}}', x: 70, y: 86, w: 26, h: 6, align: 'right', font: 'Inter', weight: 400, size: 40, color: '#8a8a8a' }),
      comp('text', { name: 'Mensagem', text: '{{message}}', x: 4, y: 3, w: 92, h: 10, fit: true, font: 'Inter', weight: 900, color: '#000000', bgColor: '#ffd75e', radius: 12, hideEmpty: true, upper: true }),
    ],
  };
}

function themeClaro() {
  return {
    id: uid(), name: 'Claro',
    bg: { color: '#f5f6fb', color2: '#dfe3f5', gradient: true, angle: 180, image: '', imageFit: 'cover', dim: 0 },
    warnSeconds: 60, warnColor: '#e58a00', overColor: '#d62b2b', tint: false,
    components: [
      comp('text', { name: 'Culto', text: '{{service}}', x: 5, y: 5, w: 60, h: 6, align: 'left', size: 36, color: '#5560a8', upper: true, spacing: 4 }),
      comp('text', { name: 'Relógio', text: '{{clock}}', x: 75, y: 5, w: 20, h: 6, align: 'right', font: 'Oswald', weight: 400, size: 50, color: '#5560a8' }),
      comp('text', { name: 'Título', text: '{{title}}', x: 5, y: 17, w: 90, h: 13, fit: true, weight: 900, color: '#1b2250' }),
      comp('timer', { name: 'Timer', x: 5, y: 33, w: 90, h: 42, color: '#1b2250', shadow: 0 }),
      comp('progress', { name: 'Progresso', x: 10, y: 78, w: 80, h: 2, color: '#4b5bd6', track: '#1b225022', itemColor: true }),
      comp('text', { name: 'Próximo', text: 'Próximo: {{next}}', x: 5, y: 84, w: 90, h: 6, size: 42, weight: 400, color: '#5560a8', hideEmpty: true }),
      comp('text', { name: 'Mensagem', text: '{{message}}', x: 15, y: 91, w: 70, h: 7, fit: true, weight: 900, color: '#ffffff', bgColor: '#d62b2b', radius: 20, padX: 30, hideEmpty: true, upper: true }),
    ],
  };
}

const themePresets = () => [themeVerbo(), themeMinimal(), themeClaro()];

function newService(name = 'Novo culto', themeId) {
  const items = [
    ['Louvor', 'Louvor', 20], ['Oração', 'Oração de abertura', 3], ['Avisos', 'Avisos', 5],
    ['Oferta', 'Oferta', 5], ['Palavra', 'Palavra', 40], ['Louvor', 'Louvor final', 7],
  ].map(([kind, title, minutes]) => ({ id: uid(), kind, title, minutes, note: '' }));
  return { id: uid(), name, start: '19:30', themeId, items };
}

function defaultData() {
  const themes = themePresets();
  const svc = newService('Culto de Domingo', themes[0].id);
  return {
    version: 1,
    themes,
    services: [svc],
    currentServiceId: svc.id,
    messages: ['Falta 1 minuto', 'Encerrar', 'Acelerar', 'Pode descer'],
  };
}

module.exports = { defaultData, themePresets, newService, KINDS, uid };
