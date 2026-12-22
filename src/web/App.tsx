import { useDados } from './kit/api.ts'
import { useRota } from './kit/rota.ts'
import { Casca } from './kit/ui.tsx'
import { Avisos } from './telas/Avisos.tsx'
import { Cupons, type Resumo } from './telas/Cupons.tsx'
import { Fontes } from './telas/Fontes.tsx'
import { Preco } from './telas/Preco.tsx'
import { Produtos } from './telas/Produtos.tsx'

export function App() {
  const { partes } = useRota()
  const resumo = useDados<Resumo>('/api/resumo')
  const aoMudar = () => void resumo.recarregar()
  const [tela, id] = partes
  return (
    <Casca nome="Radar de Cupons" itens={[
      { para: '/', rotulo: 'Cupons' }, { para: '/preco', rotulo: 'Melhor preço' }, { para: '/produtos', rotulo: 'Produtos' },
      { para: '/avisos', rotulo: 'Avisos', conta: resumo.dados?.fila }, { para: '/fontes', rotulo: 'Fontes', conta: resumo.dados?.fontesRuins },
    ]}>
      {tela === 'preco' ? <Preco /> : tela === 'produtos' ? <Produtos aoMudar={aoMudar} /> : tela === 'avisos' ? <Avisos aoMudar={aoMudar} /> : tela === 'fontes' ? <Fontes aoMudar={aoMudar} />
        : <Cupons aberto={tela === 'cupom' && Number(id) > 0 ? Number(id) : undefined} resumo={resumo.dados} aoMudar={aoMudar} />}
    </Casca>
  )
}
