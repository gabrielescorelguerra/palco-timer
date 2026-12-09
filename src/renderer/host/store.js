// Persistência dos dados do app. Roda na janela de controle; o disco é acessado por `io`
// (comandos do Rust que só aceitam NOMES de arquivo dentro da pasta de dados).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('../../shared/model'), require('./media'));
  else root.HostStoreModule = factory(root.Model, root.Media);
})(typeof self !== 'undefined' ? self : this, function (Model, Media) {
  const FILE = 'palco-data.json';
  const BACKUP = 'palco-data.bak.json';
  const SAVE_DELAY_MS = 400;
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', svg: 'image/svg+xml' };
  const EXT_BY_MIME = Object.fromEntries(Object.entries(MIME).filter(([e]) => e !== 'jpeg').map(([e, m]) => [m, e]));
  const FORMATS = { service: 'palco-timer/culto', theme: 'palco-timer/tema' };
  const LEGACY = { service: 'culto', theme: 'tema' };
  const isObj = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);
  const safeName = (s) => String(s || 'arquivo').replace(/[\\/:*?"<>|]/g, '_').slice(0, 80);

  class HostStore {
    /** io: { read(name)→text|null, write(name,text), copy(from,to), rename(from,to), now() } */
    constructor(io) {
      this.io = io;
      this.pending = null;
      this.timer = null;
      this.backedUp = false;
      this.writing = Promise.resolve();
      this.onError = () => {};
    }

    /**
     * Lê os dados. Um arquivo ilegível nunca é sobrescrito: ele é renomeado e o app
     * começa com os dados padrão, avisando o usuário. Retorna { data, notice }.
     */
    async load() {
      const text = await this.io.read(FILE);
      if (text == null) return { data: Model.defaultData(), notice: null };
      try {
        return { data: Model.normalizeData(JSON.parse(text)), notice: null };
      } catch {
        const kept = `palco-data.ilegivel-${Date.now()}.json`;
        await this.io.rename(FILE, kept);
        return { data: Model.defaultData(), notice: `O arquivo de dados estava danificado e foi guardado como "${kept}". O app começou com os dados padrão.` };
      }
    }

    /** Agenda a gravação (as edições chegam a cada tecla; o disco recebe no máximo uma escrita a cada 400 ms). */
    save(data) {
      this.pending = Model.normalizeData(data);
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), SAVE_DELAY_MS);
    }

    /** Grava o que estiver pendente agora. Também é chamado ao fechar o app. */
    flush() {
      clearTimeout(this.timer);
      const snapshot = this.pending;
      if (!snapshot) return this.writing;
      this.pending = null;
      this.writing = this.writing.then(async () => {
        try {
          // antes da primeira gravação da sessão, guarda a versão anterior como .bak
          if (!this.backedUp) { await this.io.copy(FILE, BACKUP); this.backedUp = true; }
          await this.io.write(FILE, JSON.stringify(snapshot, null, 1));
        } catch (err) {
          this.pending = this.pending || snapshot; // tenta de novo na próxima gravação
          this.onError(err);
        }
      });
      return this.writing;
    }
  }

  // ---------- imagens ↔ arquivos portáteis ----------
  // `media` = { readBase64(path)→string, writeBase64(name, ext, b64)→path }

  /** Troca imagens locais por data: URLs, para o tema funcionar em outro computador. */
  async function embedImages(theme, media) {
    const out = JSON.parse(JSON.stringify(theme));
    const embed = async (src) => {
      if (!/^file:/i.test(src)) return src;
      try {
        const path = Media.toPath(src);
        const mime = MIME[(path.split('.').pop() || '').toLowerCase()];
        if (!mime) return '';
        return `data:${mime};base64,${await media.readBase64(path)}`;
      } catch {
        return ''; // imagem apagada do disco (ou fora da pasta de mídia): exporta sem ela
      }
    };
    out.bg.image = await embed(out.bg.image);
    for (const c of out.components) if (c.type === 'image') c.src = await embed(c.src);
    return out;
  }

  /** Grava as data: URLs de um tema importado como arquivos na pasta de mídia. */
  async function extractImages(theme, media) {
    const extract = async (src) => {
      const m = /^data:(image\/[\w+.-]+);base64,(.+)$/i.exec(src || '');
      if (!m) return src;
      const ext = EXT_BY_MIME[m[1].toLowerCase()] || 'png';
      return Media.toFileUrl(await media.writeBase64(Model.uid(), ext, m[2]));
    };
    theme.bg.image = await extract(theme.bg.image);
    for (const c of theme.components) if (c.type === 'image') c.src = await extract(c.src);
    return theme;
  }

  // ---------- importar / exportar ----------

  /** Gera o texto do arquivo de exportação de um culto ou tema. */
  async function exportText(kind, value, media) {
    const clean = kind === 'theme' ? Model.normalizeTheme(value) : Model.normalizeService(value, null);
    const payload = kind === 'theme' ? await embedImages(clean, media) : clean;
    return {
      name: safeName(clean.name) + '.json',
      text: JSON.stringify({ format: FORMATS[kind], version: Model.SCHEMA_VERSION, [kind]: payload }, null, 1),
    };
  }

  /** Lê o texto de um arquivo importado. Aceita o formato atual e o antigo (v1.0). */
  async function importText(kind, text, media) {
    let raw;
    try { raw = JSON.parse(text); } catch { return { error: 'O arquivo não pôde ser lido como JSON.' }; }
    const body = raw && raw.format === FORMATS[kind] ? raw[kind] : raw && raw.palcoTimer === LEGACY[kind] ? raw : null;
    if (!isObj(body)) return { error: kind === 'theme' ? 'Este arquivo não é um tema do Palco Timer.' : 'Este arquivo não é um culto do Palco Timer.' };
    try {
      if (kind === 'theme') {
        const t = Model.normalizeTheme({ ...body, id: '' });
        t.components.forEach((c) => (c.id = Model.uid()));
        return { value: await extractImages(t, media) };
      }
      const s = Model.normalizeService({ ...body, id: '' }, null);
      s.items.forEach((it) => (it.id = Model.uid()));
      return { value: s };
    } catch (err) {
      return { error: `Falha ao importar: ${err.message}` };
    }
  }

  return { HostStore, embedImages, extractImages, exportText, importText, FORMATS };
});
