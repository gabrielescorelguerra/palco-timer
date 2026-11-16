// Janela do palco: só desenha o que a janela de controle manda.
const stage = Stage.create(document.getElementById('stage'));

api.stage.onSnapshot((snap) => {
  stage.setTheme(snap.theme);
  stage.setSnapshot(snap);
});

document.addEventListener('dblclick', () => api.stage.toggleFullscreen());
document.addEventListener('contextmenu', (e) => { e.preventDefault(); api.stage.contextMenu(); });
document.addEventListener('keydown', (e) => {
  if (e.key === 'F11' || e.key === 'f' || e.key === 'F') api.stage.toggleFullscreen();
  else if (e.key === 'Escape') api.stage.exitFullscreen();
});

// esconde o cursor parado sobre o palco
let idleTimer;
function wake() {
  document.body.classList.remove('idle');
  clearTimeout(idleTimer);
  idleTimer = setTimeout(() => document.body.classList.add('idle'), 2000);
}
document.addEventListener('mousemove', wake);
wake();
