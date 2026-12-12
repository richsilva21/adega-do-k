import { describe, expect, it } from 'vitest'
import { AcessoOffline, acessoVazio, VALIDADE_DIAS, type DadosAcesso } from '../src/main/acesso-offline'
import type { PerfilLocal } from '../src/shared/tipos-ipc'

const maria: PerfilLocal = { id: 'u1', nome: 'Maria', login: 'maria', papel: 'operador', ativo: true, criado_em: '' }
const DIA = 864e5

function montar() {
  const dados: DadosAcesso = acessoVazio()
  const relogio = { t: Date.UTC(2026, 11, 12) }
  const acesso = new AcessoOffline({ ler: async () => dados, alterar: async (fn) => fn(dados) }, () => relogio.t)
  return { dados, relogio, acesso }
}

describe('login sem internet', () => {
  it('aceita só a senha certa de quem já entrou neste computador, sem guardar a senha', async () => {
    const { acesso, dados } = montar()
    expect(await acesso.entrar('maria@adega.local', 'segredo123')).toEqual({ ok: false, motivo: 'desconhecido' })
    await acesso.registrar('Maria@adega.local', 'segredo123', maria)
    expect(JSON.stringify(dados)).not.toContain('segredo123')
    expect(await acesso.entrar('maria@adega.local', 'segredo123')).toEqual({ ok: true, perfil: maria })
    expect(await acesso.entrar('maria@adega.local', 'segredo124')).toEqual({ ok: false, motivo: 'senha' })
  })

  it('bloqueia depois de 5 erros, com espera crescente, e zera ao acertar', async () => {
    const { acesso, relogio } = montar()
    await acesso.registrar('maria@x.y', 'certa', maria)
    for (let i = 0; i < 5; i++) expect(await acesso.entrar('maria@x.y', 'errada')).toMatchObject({ motivo: 'senha' })
    // nem a senha certa passa durante o bloqueio
    expect(await acesso.entrar('maria@x.y', 'certa')).toEqual({ ok: false, motivo: 'bloqueado', esperarSegundos: 60 })
    relogio.t += 61_000
    expect(await acesso.entrar('maria@x.y', 'errada')).toMatchObject({ motivo: 'senha' })
    expect(await acesso.entrar('maria@x.y', 'certa')).toMatchObject({ motivo: 'bloqueado', esperarSegundos: 120 })
    relogio.t += 121_000
    expect(await acesso.entrar('maria@x.y', 'certa')).toMatchObject({ ok: true })
    expect(await acesso.entrar('maria@x.y', 'errada')).toMatchObject({ motivo: 'senha' })
    expect(await acesso.entrar('maria@x.y', 'certa')).toMatchObject({ ok: true })
  })

  it('vence sem confirmação do servidor e recusa relógio atrasado', async () => {
    const { acesso, relogio } = montar()
    await acesso.registrar('maria@x.y', 'certa', maria)
    relogio.t += (VALIDADE_DIAS - 1) * DIA
    expect(await acesso.entrar('maria@x.y', 'certa')).toMatchObject({ ok: true })
    await acesso.atualizarPerfis([maria], 'u1')
    relogio.t += 10 * DIA
    expect(await acesso.entrar('maria@x.y', 'certa')).toMatchObject({ ok: true })
    relogio.t += 21 * DIA
    expect(await acesso.entrar('maria@x.y', 'certa')).toEqual({ ok: false, motivo: 'vencido' })
    relogio.t -= 60 * DIA
    expect(await acesso.entrar('maria@x.y', 'certa')).toEqual({ ok: false, motivo: 'relogio' })
  })

  it('perfil relido do servidor muda o papel, revoga desativado e não renova o prazo dos outros', async () => {
    const { acesso, relogio } = montar()
    const ana = { ...maria, id: 'u2', login: 'ana' }
    await acesso.registrar('maria@x.y', 'certa', maria)
    await acesso.registrar('ana@x.y', 'certa', ana)
    relogio.t += 20 * DIA
    await acesso.atualizarPerfis([{ ...maria, papel: 'gerente' }, ana], 'u1')
    expect(await acesso.entrar('maria@x.y', 'certa')).toMatchObject({ ok: true, perfil: { papel: 'gerente' } })
    relogio.t += 15 * DIA
    expect(await acesso.entrar('ana@x.y', 'certa')).toMatchObject({ motivo: 'vencido' })
    await acesso.atualizarPerfis([{ ...maria, ativo: false }], 'u2')
    expect(await acesso.entrar('maria@x.y', 'certa')).toMatchObject({ motivo: 'desconhecido' })
    await acesso.esquecer('u2')
    expect(await acesso.usuarios()).toEqual([])
  })
})
