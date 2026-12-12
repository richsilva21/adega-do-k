import { app, BrowserWindow, dialog, ipcMain, powerMonitor, safeStorage, session, shell, Menu } from 'electron'
import { pathToFileURL } from 'node:url'
import { join } from 'node:path'
import { promises as fs } from 'node:fs'
import { autoUpdater } from 'electron-updater'
import { TIPOS_OPERACAO, type ConfigServidor, type EstadoAtualizacao, type OperacaoOffline, type PerfilLocal } from '../shared/tipos-ipc'
import { AcessoOffline, acessoVazio, type DadosAcesso } from './acesso-offline'
import { ArquivoCriptografado, gravarDuravel } from './armazenamento-local'

const ARQ_SESSAO = () => join(app.getPath('userData'), 'sessao.bin')
const ARQ_CONFIG = () => join(app.getPath('userData'), 'config.json')

let janela: BrowserWindow | null = null
let fila: ArquivoCriptografado<OperacaoOffline[]>
let cache: ArquivoCriptografado<Record<string, unknown>>
let ids: ArquivoCriptografado<Record<string, number>>
let acesso: AcessoOffline
let permitirFechar = false

const LIMITE_CACHE = 20 * 1024 * 1024 // 20 MB por chave
const LIMITE_SESSAO = 64 * 1024
/** Nomes de chave aceitos no armazenamento local (evita __proto__ e lixo). */
const CHAVE_VALIDA = /^[a-z0-9][a-z0-9:._-]{0,99}$/i

function validarChave(chave: unknown): string {
  const c = String(chave)
  if (!CHAVE_VALIDA.test(c) || c === '__proto__' || c === 'constructor' || c === 'prototype') {
    throw new Error('Chave inválida.')
  }
  return c
}

function validarOperacao(op: OperacaoOffline): OperacaoOffline {
  if (!op || typeof op !== 'object') throw new Error('Operação inválida.')
  if (!/^[0-9a-f-]{36}$/i.test(String(op.id))) throw new Error('Identificador da operação inválido.')
  if (!TIPOS_OPERACAO.includes(op.tipo)) throw new Error('Tipo de operação inválido.')
  if (!op.operadorId || !op.dados || typeof op.dados !== 'object') throw new Error('Operação incompleta.')
  if (JSON.stringify(op).length > 1_000_000) throw new Error('Operação grande demais.')
  return op
}

function validarCredencial(email: unknown, senha: unknown): [string, string] {
  if (typeof email !== 'string' || !email || email.length > 320) throw new Error('Usuário inválido.')
  if (typeof senha !== 'string' || !senha || senha.length > 1024) throw new Error('Senha inválida.')
  return [email, senha]
}

/** Copia só os campos conhecidos do perfil. */
function validarPerfil(p: PerfilLocal): PerfilLocal {
  if (!p || !/^[0-9a-f-]{36}$/i.test(String(p.id))) throw new Error('Perfil inválido.')
  if (!['admin', 'gerente', 'operador'].includes(p.papel)) throw new Error('Perfil inválido.')
  return {
    id: String(p.id),
    nome: String(p.nome).slice(0, 200),
    login: String(p.login).slice(0, 320),
    papel: p.papel,
    ativo: p.ativo === true,
    criado_em: String(p.criado_em)
  }
}

/** Sessão em memória; só vai para o disco se a criptografia do SO estiver disponível. */
let sessaoMemoria: Record<string, string> | null = null

// ---------------------------------------------------------------------------
// Instância única (evita dois caixas abertos na mesma máquina)
// ---------------------------------------------------------------------------
// A segunda cópia só traz a primeira para a frente e encerra, sem abrir janela nem
// tocar nos arquivos locais (duas cópias gravando a fila poderiam perder operações).
const instanciaPrincipal = app.requestSingleInstanceLock()
if (!instanciaPrincipal) {
  app.quit()
} else {
  app.on('second-instance', () => {
    if (janela) {
      if (janela.isMinimized()) janela.restore()
      janela.focus()
    }
  })
}

async function gravarAtomico(caminho: string, dados: string | Buffer) {
  await gravarDuravel(caminho, dados)
}

// ---------------------------------------------------------------------------
// Sessão de login criptografada (DPAPI no Windows / Keychain no macOS)
// ---------------------------------------------------------------------------
async function lerSessao(): Promise<Record<string, string>> {
  if (sessaoMemoria) return sessaoMemoria
  sessaoMemoria = {}
  if (!safeStorage.isEncryptionAvailable()) return sessaoMemoria
  try {
    const bruto = await fs.readFile(ARQ_SESSAO())
    sessaoMemoria = JSON.parse(safeStorage.decryptString(bruto))
  } catch {
    sessaoMemoria = {} // inexistente ou de outro usuário do Windows: começa sem sessão
  }
  return sessaoMemoria!
}

async function salvarSessao() {
  if (!safeStorage.isEncryptionAvailable() || !sessaoMemoria) return
  await gravarAtomico(ARQ_SESSAO(), safeStorage.encryptString(JSON.stringify(sessaoMemoria)))
}

// ---------------------------------------------------------------------------
// Configuração do servidor (URL e chave pública do Supabase)
// ---------------------------------------------------------------------------
async function lerConfig(): Promise<Partial<ConfigServidor>> {
  try {
    return JSON.parse(await fs.readFile(ARQ_CONFIG(), 'utf8'))
  } catch {
    return {}
  }
}

function validarConfig(cfg: ConfigServidor): ConfigServidor {
  const url = new URL(String(cfg.supabaseUrl).trim())
  const local = ['localhost', '127.0.0.1'].includes(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('O endereço do servidor precisa usar HTTPS.')
  }
  const chave = String(cfg.supabaseAnonKey).trim()
  if (chave.length < 20) throw new Error('Chave pública inválida.')
  const dominio = String(cfg.dominioLogin || '').trim().toLowerCase()
  if (!/^[a-z0-9.-]+\.[a-z]{2,}$/.test(dominio)) throw new Error('Domínio de login inválido.')
  return { supabaseUrl: url.origin, supabaseAnonKey: chave, dominioLogin: dominio }
}

// ---------------------------------------------------------------------------
// Janela principal
// ---------------------------------------------------------------------------
function criarJanela() {
  janela = new BrowserWindow({
    width: 1366,
    height: 860,
    minWidth: 1024,
    minHeight: 680,
    show: false,
    autoHideMenuBar: true,
    title: 'Adega do K',
    backgroundColor: '#141415',
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false
    }
  })

  janela.once('ready-to-show', () => janela?.show())

  // Aviso ao fechar com operações offline ainda não enviadas (elas continuam salvas).
  janela.on('close', (e) => {
    if (permitirFechar || !fila) return
    e.preventDefault()
    void fila
      .ler()
      .then((ops) => {
        if (ops.length > 0 && janela) {
          const r = dialog.showMessageBoxSync(janela, {
            type: 'warning',
            buttons: ['Fechar mesmo assim', 'Voltar'],
            defaultId: 1,
            cancelId: 1,
            title: 'Operações não enviadas',
            message: `Há ${ops.length} operação(ões) feita(s) sem internet que ainda não foram enviadas ao servidor.`,
            detail:
              'Elas continuam salvas neste computador e serão enviadas automaticamente quando o programa ' +
              'for aberto com internet. Não desinstale o programa nem formate o computador antes disso.'
          })
          if (r !== 0) return
        }
        permitirFechar = true
        janela?.close()
      })
      .catch(() => {
        permitirFechar = true
        janela?.close()
      })
  })

  // Nenhuma navegação para fora do app; links externos abrem no navegador.
  janela.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith('https://')) void shell.openExternal(url)
    return { action: 'deny' }
  })
  // Só a própria página do app pode ser carregada (mudanças de rota usam #hash e não navegam).
  janela.webContents.on('will-navigate', (e, url) => {
    if (!enderecoDoApp(url)) e.preventDefault()
  })
  janela.webContents.on('will-redirect', (e, url) => {
    if (!enderecoDoApp(url)) e.preventDefault()
  })

  if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
    void janela.loadURL(process.env['ELECTRON_RENDERER_URL'])
  } else {
    void janela.loadFile(join(__dirname, '../renderer/index.html'))
  }
}

function enderecoDoApp(url: string): boolean {
  try {
    const u = new URL(url)
    if (!app.isPackaged && process.env['ELECTRON_RENDERER_URL']) {
      return u.origin === new URL(process.env['ELECTRON_RENDERER_URL']).origin
    }
    const pagina = pathToFileURL(join(__dirname, '../renderer/index.html'))
    return u.protocol === 'file:' && u.pathname === pagina.pathname
  } catch {
    return false
  }
}

// ---------------------------------------------------------------------------
// Impressão do comprovante (janela oculta, sem JavaScript)
// ---------------------------------------------------------------------------
async function imprimir(html: string): Promise<{ ok: boolean; erro?: string }> {
  const w = new BrowserWindow({
    show: false,
    webPreferences: { javascript: false, sandbox: true, contextIsolation: true, nodeIntegration: false }
  })
  try {
    await w.loadURL('data:text/html;charset=utf-8,' + encodeURIComponent(html))
    return await new Promise((resolve) => {
      w.webContents.print({ silent: false, printBackground: true }, (ok, motivo) => {
        resolve(ok ? { ok } : { ok, erro: motivo === 'cancelled' ? 'Impressão cancelada.' : motivo })
      })
    })
  } finally {
    w.destroy()
  }
}

// ---------------------------------------------------------------------------
// Atualização automática (GitHub Releases)
// ---------------------------------------------------------------------------
// O balcão fica aberto o dia todo: procurar só ao abrir não basta.
const INTERVALO_ATUALIZACAO = 2 * 60 * 60 * 1000 // a cada 2 horas
let estadoAtualizacao: EstadoAtualizacao | null = null
let verificando = false

function enviarAtualizacao(e: EstadoAtualizacao) {
  // depois de pronta, não deixa uma verificação posterior esconder o aviso
  if (estadoAtualizacao?.tipo === 'pronta' && e.tipo !== 'pronta') return
  estadoAtualizacao = e
  janela?.webContents.send('atualizacao', e)
}

/** Registro simples do atualizador em userData/logs/atualizacao.log (até ~1 MB, com rotação). */
function registrarAtualizacao(nivel: string, msg: unknown) {
  const pasta = join(app.getPath('userData'), 'logs')
  const arq = join(pasta, 'atualizacao.log')
  const linha = `${new Date().toISOString()} [${nivel}] ${typeof msg === 'string' ? msg : JSON.stringify(msg)}
`
  void fs
    .mkdir(pasta, { recursive: true })
    .then(async () => {
      const st = await fs.stat(arq).catch(() => null)
      if (st && st.size > 1_000_000) await fs.rename(arq, `${arq}.1`).catch(() => undefined)
      await fs.appendFile(arq, linha)
    })
    .catch(() => undefined)
}

function configurarAtualizacao() {
  autoUpdater.autoDownload = true
  autoUpdater.autoInstallOnAppQuit = true
  autoUpdater.logger = {
    info: (m: unknown) => registrarAtualizacao('info', m),
    warn: (m: unknown) => registrarAtualizacao('aviso', m),
    error: (m: unknown) => registrarAtualizacao('erro', m),
    debug: () => undefined
  }
  autoUpdater.on('checking-for-update', () => enviarAtualizacao({ tipo: 'verificando' }))
  autoUpdater.on('update-available', (i) => enviarAtualizacao({ tipo: 'disponivel', versao: i.version }))
  autoUpdater.on('update-not-available', () => enviarAtualizacao({ tipo: 'nenhuma' }))
  autoUpdater.on('download-progress', (p) => enviarAtualizacao({ tipo: 'baixando', percentual: Math.round(p.percent) }))
  autoUpdater.on('update-downloaded', (i) => enviarAtualizacao({ tipo: 'pronta', versao: i.version }))
  autoUpdater.on('error', (err) => enviarAtualizacao({ tipo: 'erro', mensagem: err?.message ?? String(err) }))
}

async function verificarAtualizacao() {
  if (!app.isPackaged) {
    enviarAtualizacao({ tipo: 'erro', mensagem: 'Atualização automática só funciona no app instalado.' })
    return
  }
  // já baixada (instala ao fechar) ou verificação em andamento: nada a fazer
  if (verificando || estadoAtualizacao?.tipo === 'pronta') return
  verificando = true
  try {
    await autoUpdater.checkForUpdates()
  } catch (err) {
    registrarAtualizacao('erro', (err as Error)?.message ?? String(err))
    enviarAtualizacao({ tipo: 'erro', mensagem: (err as Error)?.message ?? String(err) })
  } finally {
    verificando = false
  }
}

// ---------------------------------------------------------------------------
// IPC (somente a janela do próprio app pode chamar)
// ---------------------------------------------------------------------------
function origemConfiavel(e: Electron.IpcMainInvokeEvent) {
  return (
    janela !== null &&
    e.sender === janela.webContents &&
    e.senderFrame !== null &&
    e.senderFrame === e.sender.mainFrame &&
    enderecoDoApp(e.senderFrame.url)
  )
}

function registrarIpc() {
  const handle = (canal: string, fn: (...args: any[]) => unknown) =>
    ipcMain.handle(canal, (e, ...args) => {
      if (!origemConfiavel(e)) throw new Error('Origem não autorizada.')
      return fn(...args)
    })

  handle('app:versao', () => app.getVersion())

  handle('sessao:obter', async (chave: string) => (await lerSessao())[validarChave(chave)] ?? null)
  handle('sessao:gravar', async (chave: string, valor: string) => {
    const v = String(valor)
    if (v.length > LIMITE_SESSAO) throw new Error('Sessão grande demais.')
    ;(await lerSessao())[validarChave(chave)] = v
    await salvarSessao()
  })
  handle('sessao:remover', async (chave: string) => {
    delete (await lerSessao())[validarChave(chave)]
    await salvarSessao()
  })
  handle('sessao:cripto', () => safeStorage.isEncryptionAvailable())

  handle('config:obter', () => lerConfig())
  handle('config:gravar', async (cfg: ConfigServidor) => {
    const valida = validarConfig(cfg)
    await gravarAtomico(ARQ_CONFIG(), JSON.stringify(valida, null, 2))
  })

  handle('fila:disponivel', () => ArquivoCriptografado.disponivel())
  handle('fila:listar', async () => [...(await fila.ler())])
  handle('fila:adicionar', (op: OperacaoOffline) => {
    const valida = validarOperacao(op)
    return fila.alterar((ops) => {
      if (!ops.some((o) => o.id === valida.id)) ops.push(valida)
    })
  })
  handle('fila:atualizar', (id: string, mudancas: Partial<OperacaoOffline>) =>
    fila.alterar((ops) => {
      if (!mudancas || typeof mudancas !== 'object') return
      const op = ops.find((o) => o.id === id)
      if (!op) return
      if (mudancas.status === 'pendente' || mudancas.status === 'erro') op.status = mudancas.status
      if ('erro' in mudancas) op.erro = typeof mudancas.erro === 'string' ? mudancas.erro.slice(0, 1000) : undefined
      if (Number.isInteger(mudancas.tentativas) && (mudancas.tentativas as number) >= 0) op.tentativas = mudancas.tentativas as number
    })
  )
  handle('fila:remover', (id: string) =>
    fila.alterar((ops) => {
      const i = ops.findIndex((o) => o.id === id)
      if (i >= 0) ops.splice(i, 1)
    })
  )

  handle('acesso:registrar', (email: unknown, senha: unknown, perfil: PerfilLocal) =>
    acesso.registrar(...validarCredencial(email, senha), validarPerfil(perfil))
  )
  handle('acesso:entrar', (email: unknown, senha: unknown) => acesso.entrar(...validarCredencial(email, senha)))
  handle('acesso:usuarios', () => acesso.usuarios())
  handle('acesso:perfis', (perfis: PerfilLocal[], confirmado: string) =>
    acesso.atualizarPerfis(perfis.map(validarPerfil), String(confirmado))
  )
  handle('acesso:esquecer', (id: string) => acesso.esquecer(String(id)))

  handle('ids:listar', async () => ({ ...(await ids.ler()) }))
  handle('ids:gravar', (local: number, definitivo: number) => {
    if (!Number.isSafeInteger(local) || local >= 0 || !Number.isSafeInteger(definitivo) || definitivo <= 0) {
      throw new Error('Identificador inválido.')
    }
    return ids.alterar((m) => {
      m[String(local)] = definitivo
      // o id provisório é o horário em microssegundos: depois de 90 dias nada mais aponta para ele
      const limite = (Date.now() - 90 * 24 * 60 * 60_000) * 1000
      for (const k of Object.keys(m)) if (-Number(k) < limite) delete m[k]
    })
  })

  handle('cache:obter', async (chave: string) => (await cache.ler())[validarChave(chave)] ?? null)
  handle('cache:gravar', (chave: string, valor: unknown) => {
    const k = validarChave(chave)
    if (JSON.stringify(valor ?? null).length > LIMITE_CACHE) throw new Error('Dados grandes demais para o cache.')
    return cache.alterar((c) => {
      c[k] = valor
    })
  })

  handle('imprimir', (html: string) => {
    if (typeof html !== 'string' || html.length > 500_000) throw new Error('Comprovante inválido.')
    return imprimir(html)
  })

  handle('atualizacao:verificar', () => verificarAtualizacao())
  handle('atualizacao:estado', () => estadoAtualizacao)
  handle('atualizacao:instalar', () => {
    permitirFechar = true // a fila fica salva em userData e sobrevive à atualização
    autoUpdater.quitAndInstall()
  })
}

// Nenhuma janela pode embutir <webview> nem abrir conteúdo remoto com privilégios.
app.on('web-contents-created', (_, contents) => {
  contents.on('will-attach-webview', (e) => e.preventDefault())
})

app.whenReady().then(() => {
  if (!instanciaPrincipal) return
  Menu.setApplicationMenu(null)
  // O app não usa câmera, microfone, localização, notificações etc.
  session.defaultSession.setPermissionRequestHandler((_wc, _permissao, responder) => responder(false))
  session.defaultSession.setPermissionCheckHandler(() => false)
  fila = new ArquivoCriptografado<OperacaoOffline[]>(join(app.getPath('userData'), 'fila-offline.bin'), () => [])
  cache = new ArquivoCriptografado<Record<string, unknown>>(join(app.getPath('userData'), 'cache-offline.bin'), () => ({}))
  ids = new ArquivoCriptografado<Record<string, number>>(join(app.getPath('userData'), 'ids-offline.bin'), () => ({}))
  acesso = new AcessoOffline(
    new ArquivoCriptografado<DadosAcesso>(join(app.getPath('userData'), 'acesso-offline.bin'), acessoVazio)
  )
  registrarIpc()
  configurarAtualizacao()
  criarJanela()
  if (app.isPackaged) {
    setTimeout(() => void verificarAtualizacao(), 10_000)
    setInterval(() => void verificarAtualizacao(), INTERVALO_ATUALIZACAO)
    // computador que dormiu à noite: procura logo ao acordar
    powerMonitor.on('resume', () => setTimeout(() => void verificarAtualizacao(), 60_000))
  }
})

app.on('window-all-closed', () => app.quit())
