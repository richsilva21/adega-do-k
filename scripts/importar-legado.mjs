#!/usr/bin/env node
/**
 * Importa categorias e produtos do sistema antigo (adega/dados/adega.db, SQLite)
 * para o Supabase, usando o login de um GERENTE ou ADMIN (as regras de permissão
 * do banco valem normalmente; nenhuma chave de serviço é usada).
 *
 * Uso:
 *   node scripts/importar-legado.mjs <caminho/adega.db> [--incluir-demo] [--simular]
 *
 * Variáveis (arquivo .env ou ambiente): VITE_SUPABASE_URL, VITE_SUPABASE_ANON_KEY, VITE_DOMINIO_LOGIN
 * O login e a senha são pedidos no terminal e não são gravados.
 *
 * - Produtos já existentes (mesmo código de barras/SKU ou mesmo nome) são ignorados.
 * - O estoque atual vira uma "entrada" com motivo "Importação do sistema anterior".
 * - Vendas e caixas antigos NÃO são importados (ficam no sistema anterior para consulta).
 */
import { DatabaseSync } from 'node:sqlite'
import { readFileSync, existsSync } from 'node:fs'
import { createInterface } from 'node:readline/promises'
import { stdin, stdout, argv, exit, env } from 'node:process'
import { createClient } from '@supabase/supabase-js'

function lerEnv() {
  if (!existsSync('.env')) return
  for (const linha of readFileSync('.env', 'utf8').split(/\r?\n/)) {
    const m = linha.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/)
    if (m && !env[m[1]]) env[m[1]] = m[2].replace(/^["']|["']$/g, '')
  }
}

async function perguntarSenha(rl, texto) {
  // oculta a digitação da senha
  const escrever = rl._writeToOutput
  rl._writeToOutput = (s) => (s.includes(texto) ? stdout.write(s) : stdout.write('*'))
  const r = await rl.question(texto)
  rl._writeToOutput = escrever
  stdout.write('\n')
  return r
}

async function main() {
  lerEnv()
  const args = argv.slice(2)
  const arquivo = args.find((a) => !a.startsWith('--'))
  const incluirDemo = args.includes('--incluir-demo')
  const simular = args.includes('--simular')
  if (!arquivo || !existsSync(arquivo)) {
    console.error('Informe o caminho do adega.db. Ex.: node scripts/importar-legado.mjs ../adega/dados/adega.db')
    exit(1)
  }
  const url = env.VITE_SUPABASE_URL
  const chave = env.VITE_SUPABASE_ANON_KEY
  const dominio = env.VITE_DOMINIO_LOGIN || 'adega.local'
  if (!url || !chave) {
    console.error('Defina VITE_SUPABASE_URL e VITE_SUPABASE_ANON_KEY no .env (veja .env.example).')
    exit(1)
  }

  const db = new DatabaseSync(arquivo, { readOnly: true })
  const categorias = db.prepare('select id, nome, ativo, demo from categorias').all()
  const produtos = db
    .prepare('select id, nome, sku, categoria_id, preco, custo, estoque, estoque_minimo, ativo, demo from produtos')
    .all()
    .filter((p) => incluirDemo || !p.demo)
  console.log(`Encontrados: ${categorias.length} categorias, ${produtos.length} produtos${incluirDemo ? '' : ' (sem os de demonstração)'}.`)
  if (!produtos.length) {
    console.log('Nada a importar. Use --incluir-demo para importar também os itens de demonstração.')
    return
  }
  if (simular) {
    for (const p of produtos) console.log(`  - ${p.nome} | R$ ${(p.preco / 100).toFixed(2)} | estoque ${p.estoque}`)
    console.log('Simulação: nada foi gravado.')
    return
  }

  const rl = createInterface({ input: stdin, output: stdout })
  const login = (await rl.question('Login (gerente/admin): ')).trim().toLowerCase()
  const senha = await perguntarSenha(rl, 'Senha: ')
  rl.close()

  const sb = createClient(url, chave, { auth: { persistSession: false } })
  const { error: el } = await sb.auth.signInWithPassword({
    email: login.includes('@') ? login : `${login}@${dominio}`,
    password: senha
  })
  if (el) throw new Error(`Falha no login: ${el.message}`)

  // categorias
  const { data: existentes, error: ec } = await sb.from('categorias').select('id, nome')
  if (ec) throw ec
  const mapaCat = new Map()
  for (const c of categorias) {
    if (!incluirDemo && c.demo) continue
    const nome = c.nome.replace(/^\[DEMO\]\s*/, '')
    let alvo = existentes.find((x) => x.nome.toLowerCase() === nome.toLowerCase())
    if (!alvo) {
      const { data, error } = await sb.from('categorias').insert({ nome, ativo: !!c.ativo }).select().single()
      if (error) throw error
      alvo = data
      console.log(`+ categoria ${nome}`)
    }
    mapaCat.set(c.id, alvo.id)
  }

  // produtos
  const { data: atuais, error: ep } = await sb.from('produtos').select('id, nome, codigo_barras')
  if (ep) throw ep
  let criados = 0
  let ignorados = 0
  for (const p of produtos) {
    const codigo = p.sku?.trim() || null
    const duplicado = atuais.find(
      (x) => (codigo && x.codigo_barras === codigo) || x.nome.toLowerCase() === p.nome.toLowerCase()
    )
    if (duplicado) {
      ignorados++
      continue
    }
    const { data: novo, error } = await sb
      .from('produtos')
      .insert({
        nome: p.nome,
        codigo_barras: codigo,
        categoria_id: mapaCat.get(p.categoria_id) ?? null,
        preco_centavos: p.preco,
        custo_centavos: p.custo ?? 0,
        estoque_minimo: p.estoque_minimo ?? 0,
        ativo: !!p.ativo
      })
      .select()
      .single()
    if (error) throw new Error(`Produto "${p.nome}": ${error.message}`)
    if (p.estoque > 0) {
      const { error: em } = await sb.rpc('movimentar_estoque', {
        p_produto_id: novo.id,
        p_tipo: 'entrada',
        p_quantidade: p.estoque,
        p_motivo: 'Importação do sistema anterior',
        p_custo_unitario_centavos: p.custo ?? null,
        p_fornecedor_id: null
      })
      if (em) throw new Error(`Estoque de "${p.nome}": ${em.message}`)
    }
    criados++
    console.log(`+ ${p.nome} (estoque ${p.estoque})`)
  }
  await sb.auth.signOut()
  console.log(`Concluído: ${criados} produtos importados, ${ignorados} já existiam.`)
}

main().catch((e) => {
  console.error('Erro:', e.message ?? e)
  exit(1)
})
