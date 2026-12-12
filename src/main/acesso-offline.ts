/**
 * Login sem internet.
 *
 * Quem já entrou com internet neste computador pode entrar de novo sem ela. A senha nunca
 * é guardada: fica só um verificador (scrypt com sal aleatório), dentro de um arquivo
 * criptografado pelo Windows. Isso dá acesso apenas aos dados locais; para enviar as
 * operações, o servidor exige o login de verdade quando a internet volta.
 *
 * Sem dependência do Electron para ser testável.
 */
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto'
import type { PerfilLocal, ResultadoAcessoOffline } from '../shared/tipos-ipc'

interface Acesso {
  email: string
  sal: string
  verificador: string
  perfil: PerfilLocal
  /** última vez em que o servidor confirmou esta conta neste computador */
  confirmadoEm: number
}

export interface DadosAcesso {
  usuarios: Record<string, Acesso>
  /** tentativas erradas por e-mail (inclui e-mails desconhecidos, para não revelar quais existem) */
  falhas: Record<string, { n: number; ate: number }>
}

export interface Armazenamento {
  ler(): Promise<DadosAcesso>
  alterar<R>(fn: (d: DadosAcesso) => R): Promise<R>
}

export const acessoVazio = (): DadosAcesso => ({ usuarios: {}, falhas: {} })

const DIA = 24 * 60 * 60_000
export const VALIDADE_DIAS = 30
const TENTATIVAS_LIVRES = 5
const ESPERA_MAXIMA = 15 * 60_000

function derivar(senha: string, sal: string): Promise<Buffer> {
  return new Promise((ok, falha) =>
    scrypt(senha.normalize('NFC'), Buffer.from(sal, 'hex'), 32, { N: 2 ** 15, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (e, k) =>
      e ? falha(e) : ok(k)
    )
  )
}

const chaveEmail = (email: string) => `e:${email.trim().toLowerCase()}`

export class AcessoOffline {
  constructor(
    private readonly arquivo: Armazenamento,
    private readonly agora: () => number = Date.now
  ) {}

  /** Chamado após um login confirmado pelo servidor (ou troca de senha). */
  async registrar(email: string, senha: string, perfil: PerfilLocal): Promise<void> {
    const sal = randomBytes(16).toString('hex')
    const verificador = (await derivar(senha, sal)).toString('hex')
    const confirmadoEm = this.agora()
    await this.arquivo.alterar((d) => {
      d.usuarios[perfil.id] = { email: email.trim().toLowerCase(), sal, verificador, perfil, confirmadoEm }
      delete d.falhas[chaveEmail(email)]
    })
  }

  async entrar(email: string, senha: string): Promise<ResultadoAcessoOffline> {
    const alvo = email.trim().toLowerCase()
    const k = chaveEmail(alvo)
    // a tentativa é contada ANTES de conferir: fechar o programa no meio não zera a contagem
    const espera = await this.arquivo.alterar((d) => {
      const agora = this.agora()
      const f = d.falhas[k]
      // relógio atrasado de propósito não encurta nem prende a espera além do máximo
      const falta = f ? Math.min(f.ate - agora, ESPERA_MAXIMA) : 0
      if (falta > 0) return falta
      const n = (f?.n ?? 0) + 1
      d.falhas[k] = { n, ate: n < TENTATIVAS_LIVRES ? 0 : agora + Math.min(60_000 * 2 ** (n - TENTATIVAS_LIVRES), ESPERA_MAXIMA) }
      const conhecidas = Object.keys(d.falhas)
      if (conhecidas.length > 50) delete d.falhas[conhecidas[0]]
      return 0
    })
    if (espera > 0) return { ok: false, motivo: 'bloqueado', esperarSegundos: Math.ceil(espera / 1000) }

    const acesso = Object.values((await this.arquivo.ler()).usuarios).find((u) => u.email === alvo)
    if (!acesso) return { ok: false, motivo: 'desconhecido' }
    const informado = await derivar(senha, acesso.sal)
    if (!timingSafeEqual(informado, Buffer.from(acesso.verificador, 'hex'))) return { ok: false, motivo: 'senha' }

    await this.arquivo.alterar((d) => {
      delete d.falhas[k]
    })
    const idade = this.agora() - acesso.confirmadoEm
    if (idade < -DIA) return { ok: false, motivo: 'relogio' }
    if (idade > VALIDADE_DIAS * DIA) return { ok: false, motivo: 'vencido' }
    if (!acesso.perfil.ativo) return { ok: false, motivo: 'desconhecido' }
    return { ok: true, perfil: acesso.perfil }
  }

  async usuarios(): Promise<string[]> {
    return Object.keys((await this.arquivo.ler()).usuarios)
  }

  /** Perfis relidos do servidor: atualiza o papel e revoga quem foi desativado. */
  async atualizarPerfis(perfis: PerfilLocal[], confirmado: string): Promise<void> {
    if (!Object.keys((await this.arquivo.ler()).usuarios).length) return
    await this.arquivo.alterar((d) => {
      for (const p of perfis) {
        const u = d.usuarios[p.id]
        if (!u) continue
        if (!p.ativo) delete d.usuarios[p.id]
        else {
          u.perfil = p
          // só a conta cuja sessão o servidor acabou de aceitar ganha prazo novo
          if (p.id === confirmado) u.confirmadoEm = this.agora()
        }
      }
    })
  }

  /** Revoga pelo id do usuário ou pelo e-mail de login. */
  async esquecer(quem: string): Promise<void> {
    const alvo = quem.trim().toLowerCase()
    const ids = Object.entries((await this.arquivo.ler()).usuarios)
      .filter(([id, u]) => id === quem || u.email === alvo)
      .map(([id]) => id)
    if (!ids.length) return
    await this.arquivo.alterar((d) => {
      for (const id of ids) delete d.usuarios[id]
    })
  }
}
