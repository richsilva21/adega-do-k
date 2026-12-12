import { contextBridge, ipcRenderer } from 'electron'
import type { AdegaApi, EstadoAtualizacao } from '../shared/tipos-ipc'

const api: AdegaApi = {
  versao: () => ipcRenderer.invoke('app:versao'),
  sessao: {
    obter: (chave) => ipcRenderer.invoke('sessao:obter', chave),
    gravar: (chave, valor) => ipcRenderer.invoke('sessao:gravar', chave, valor),
    remover: (chave) => ipcRenderer.invoke('sessao:remover', chave),
    criptografiaDisponivel: () => ipcRenderer.invoke('sessao:cripto')
  },
  config: {
    obter: () => ipcRenderer.invoke('config:obter'),
    gravar: (cfg) => ipcRenderer.invoke('config:gravar', cfg)
  },
  fila: {
    disponivel: () => ipcRenderer.invoke('fila:disponivel'),
    listar: () => ipcRenderer.invoke('fila:listar'),
    adicionar: (op) => ipcRenderer.invoke('fila:adicionar', op),
    atualizar: (id, mudancas) => ipcRenderer.invoke('fila:atualizar', id, mudancas),
    remover: (id) => ipcRenderer.invoke('fila:remover', id)
  },
  cache: {
    obter: (chave) => ipcRenderer.invoke('cache:obter', chave),
    gravar: (chave, valor) => ipcRenderer.invoke('cache:gravar', chave, valor)
  },
  imprimir: (html) => ipcRenderer.invoke('imprimir', html),
  atualizacao: {
    verificar: () => ipcRenderer.invoke('atualizacao:verificar'),
    instalar: () => ipcRenderer.invoke('atualizacao:instalar'),
    estado: () => ipcRenderer.invoke('atualizacao:estado'),
    aoMudar: (cb) => {
      const ouvinte = (_: unknown, e: EstadoAtualizacao) => cb(e)
      ipcRenderer.on('atualizacao', ouvinte)
      return () => ipcRenderer.removeListener('atualizacao', ouvinte)
    }
  }
}

contextBridge.exposeInMainWorld('adega', api)
