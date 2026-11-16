// Persistência em disco: dados do app, imagens importadas e import/export.
const fs = require('fs');
const path = require('path');
const { pathToFileURL, fileURLToPath } = require('url');
const Model = require('../shared/model');

const MAX_IMAGE_BYTES = 15 * 1024 * 1024;
const MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.gif': 'image/gif', '.svg': 'image/svg+xml' };

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

class Store {
  constructor(dir) {
    this.dir = dir;
    this.file = path.join(dir, 'palco-data.json');
    this.mediaDir = path.join(dir, 'media');
    this.current = null; // último estado conhecido (já normalizado)
    this.pending = null;
    this.timer = null;
    this.backedUp = false;
    this.onError = () => {};
  }

  /**
   * Lê os dados. Um arquivo ilegível nunca é sobrescrito: ele é renomeado
   * e o app começa com os dados padrão, avisando o usuário.
   * Retorna { data, notice } — notice é uma mensagem para mostrar, ou null.
   */
  load() {
    let text;
    try {
      text = fs.readFileSync(this.file, 'utf8');
    } catch (err) {
      if (err.code === 'ENOENT') return this.loaded(Model.defaultData(), null);
      throw err;
    }
    try {
      return this.loaded(Model.normalizeData(JSON.parse(text)), null);
    } catch {
      const kept = this.file.replace(/\.json$/, `.ilegivel-${Date.now()}.json`);
      fs.renameSync(this.file, kept);
      return this.loaded(Model.defaultData(),
        `O arquivo de dados estava danificado e foi guardado como "${path.basename(kept)}". O app começou com os dados padrão.`);
    }
  }

  loaded(data, notice) {
    this.current = data;
    return { data, notice };
  }

  /** Agenda a gravação (as edições chegam a cada tecla; o disco recebe no máximo uma escrita a cada 400 ms). */
  save(data) {
    this.pending = Model.normalizeData(data);
    this.current = this.pending;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => this.flush(), 400);
  }

  /** Grava o que estiver pendente agora. Chamado também ao fechar o app. */
  flush() {
    clearTimeout(this.timer);
    if (!this.pending) return true;
    try {
      // antes da primeira gravação da sessão, guarda a versão anterior como .bak
      if (!this.backedUp && fs.existsSync(this.file)) fs.copyFileSync(this.file, this.file.replace(/\.json$/, '.bak.json'));
      this.backedUp = true;
      writeAtomic(this.file, JSON.stringify(this.pending, null, 1));
      this.pending = null;
      return true;
    } catch (err) {
      this.onError(err);
      return false;
    }
  }

  /** Copia uma imagem escolhida pelo usuário para a pasta do app e devolve sua URL file:. */
  importImage(srcPath) {
    const ext = path.extname(srcPath).toLowerCase();
    if (!MIME[ext]) throw new Error('Formato de imagem não suportado');
    if (fs.statSync(srcPath).size > MAX_IMAGE_BYTES) throw new Error('Imagem muito grande (máximo 15 MB)');
    fs.mkdirSync(this.mediaDir, { recursive: true });
    const dest = path.join(this.mediaDir, Model.uid() + ext);
    fs.copyFileSync(srcPath, dest);
    return pathToFileURL(dest).href;
  }

  // ---------- tema ↔ arquivo portátil (imagens embutidas) ----------
  /** Troca imagens locais por data: URLs, para o tema funcionar em outro computador. */
  embedImages(theme) {
    const out = JSON.parse(JSON.stringify(theme));
    const embed = (src) => {
      if (!/^file:/i.test(src)) return src;
      try {
        const p = fileURLToPath(src);
        const mime = MIME[path.extname(p).toLowerCase()];
        if (!mime || fs.statSync(p).size > MAX_IMAGE_BYTES) return '';
        return `data:${mime};base64,${fs.readFileSync(p).toString('base64')}`;
      } catch {
        return ''; // imagem apagada do disco: exporta sem ela
      }
    };
    out.bg.image = embed(out.bg.image);
    out.components.forEach((c) => { if (c.type === 'image') c.src = embed(c.src); });
    return out;
  }

  /** Grava as data: URLs de um tema importado como arquivos na pasta de mídia. */
  extractImages(theme) {
    const extract = (src) => {
      const m = /^data:(image\/[\w+.-]+);base64,(.+)$/i.exec(src || '');
      if (!m) return src;
      const ext = Object.keys(MIME).find((e) => MIME[e] === m[1].toLowerCase()) || '.png';
      fs.mkdirSync(this.mediaDir, { recursive: true });
      const dest = path.join(this.mediaDir, Model.uid() + ext);
      fs.writeFileSync(dest, Buffer.from(m[2], 'base64'));
      return pathToFileURL(dest).href;
    };
    theme.bg.image = extract(theme.bg.image);
    theme.components.forEach((c) => { if (c.type === 'image') c.src = extract(c.src); });
    return theme;
  }
}

module.exports = { Store, writeAtomic };
