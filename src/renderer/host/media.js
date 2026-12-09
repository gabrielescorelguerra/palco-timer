// Imagens locais: o app guarda `file:///caminho/media/xxx.png` (formato herdado das versões em Electron),
// mas a página só pode carregar arquivos pelo protocolo "asset" do Tauri. Esta camada converte nas duas direções.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(root);
  else root.Media = factory(root);
})(typeof self !== 'undefined' ? self : this, function (root) {
  /** file:///C:/Users/x/a%20b.png → C:/Users/x/a b.png ; file:///home/x/a.png → /home/x/a.png */
  function toPath(fileUrl) {
    let p = decodeURIComponent(new URL(fileUrl).pathname);
    if (/^\/[A-Za-z]:/.test(p)) p = p.slice(1);
    return p;
  }

  function toFileUrl(path) {
    let p = String(path).replace(/\\/g, '/');
    if (!p.startsWith('/')) p = '/' + p;
    return 'file://' + encodeURI(p).replace(/#/g, '%23').replace(/\?/g, '%3F');
  }

  /** URL que a página consegue carregar. Fora do Tauri (testes, navegador) devolve a própria origem. */
  function url(src) {
    if (!/^file:/i.test(src || '')) return src || '';
    const t = root.__TAURI__;
    if (!t) return src;
    try { return t.core.convertFileSrc(toPath(src)); } catch { return ''; }
  }

  return { toPath, toFileUrl, url };
});
