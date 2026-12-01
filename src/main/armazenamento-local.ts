/**
 * Armazenamento local para uso sem internet.
 *
 * - Conteúdo criptografado com safeStorage (DPAPI no Windows): só o mesmo usuário
 *   do Windows, nesta máquina, consegue ler.
 * - Gravação atômica e durável: escreve num arquivo temporário, faz fsync e só
 *   então substitui o original. Uma queda de energia deixa a versão anterior ou a
 *   nova, nunca um arquivo pela metade.
 * - Escritas serializadas (uma de cada vez) para não haver corrida entre IPCs.
 */
import { safeStorage } from 'electron'
import { promises as fs } from 'node:fs'
import { dirname } from 'node:path'

export class ArquivoCriptografado<T> {
  private dados: T | null = null
  private fila: Promise<unknown> = Promise.resolve()

  constructor(
    private readonly caminho: string,
    private readonly vazio: () => T
  ) {}

  static disponivel(): boolean {
    return safeStorage.isEncryptionAvailable()
  }

  async ler(): Promise<T> {
    if (this.dados) return this.dados
    if (!ArquivoCriptografado.disponivel()) {
      this.dados = this.vazio()
      return this.dados
    }
    try {
      const bruto = await fs.readFile(this.caminho)
      this.dados = JSON.parse(safeStorage.decryptString(bruto)) as T
    } catch (e) {
      const err = e as NodeJS.ErrnoException
      if (err.code !== 'ENOENT') {
        // Arquivo existe mas não pôde ser lido: preserva uma cópia para recuperação manual
        // e NÃO sobrescreve silenciosamente.
        const copia = `${this.caminho}.ilegivel-${Date.now()}`
        await fs.copyFile(this.caminho, copia).catch(() => undefined)
        console.error(`Arquivo local ilegível; cópia preservada em ${copia}`, e)
      }
      this.dados = this.vazio()
    }
    return this.dados
  }

  /** Aplica uma alteração e grava no disco antes de devolver. */
  alterar<R>(fn: (dados: T) => R): Promise<R> {
    const tarefa = this.fila.then(async () => {
      if (!ArquivoCriptografado.disponivel()) {
        throw new Error('A criptografia do sistema não está disponível; não é possível guardar dados offline.')
      }
      const dados = await this.ler()
      const resultado = fn(dados)
      await gravarDuravel(this.caminho, safeStorage.encryptString(JSON.stringify(dados)))
      return resultado
    })
    this.fila = tarefa.catch(() => undefined)
    return tarefa
  }
}

export async function gravarDuravel(caminho: string, conteudo: string | Buffer) {
  await fs.mkdir(dirname(caminho), { recursive: true })
  const tmp = `${caminho}.tmp`
  const h = await fs.open(tmp, 'w')
  try {
    await h.writeFile(conteudo)
    await h.sync()
  } finally {
    await h.close()
  }
  await fs.rename(tmp, caminho)
}
