# Radar de Cupons

Lê cupons de várias fontes, junta os repetidos, calcula a melhor combinação permitida e avisa sobre as ofertas sem repetir.

![Parede de cupons em formato de tíquete, agrupados pela validade](docs/inicio.png)

Lojas, produtos, cupons e fontes são fictícios. As fontes são simuladores locais e nenhum aviso sai do computador.

## O que faz

- **Cupons**: parede de tíquetes por validade, com estado (novo, ativo, esgotando, expirado), uso e a barra que encurta até vencer. O detalhe mostra o que cada fonte disse, onde elas discordam e o histórico.
- **Adicionar colando a mensagem**: o texto é interpretado enquanto se digita, e a ficha aparece antes de salvar.
- **Melhor preço**: monta um carrinho e compara as lojas, com o desconto de cada cupom, o motivo dos que ficaram de fora e quanto falta para o mínimo.
- **Avisos**: fila com horário de silêncio, limite por hora e descanso por família de produto. O texto vem de um modelo com prévia ao vivo, que também diz quando o aviso sairia.
- **Produtos** monitorados, com preço alvo.
- **Fontes**: leituras recentes, linhas recusadas com o motivo, confiança, intervalo e disjuntor. Dá para simular fonte fora do ar, resposta vazia ou página quebrada.

![Comparação do mesmo carrinho em três lojas](docs/melhor-preco.png)

![Linha do dia com avisos enviados, marcados e o silêncio](docs/avisos.png)

## Como rodar

Precisa de Node 22.18 ou mais novo e pnpm.

```sh
pnpm install
pnpm build
pnpm start      # http://localhost:3000
```

Para desenvolver, `pnpm dev` abre a interface em http://localhost:5173 com a API na porta 3000. O banco é um arquivo SQLite (`app.db`), criado com dados de exemplo na primeira vez.

### Demo no navegador

`pnpm build:demo` gera `dist-demo/`, uma página estática em que a mesma API roda dentro do navegador, sobre SQLite em WebAssembly. Recarregar a página volta aos dados de exemplo.

## Decisões técnicas

**O cupom é derivado; o que se guarda é o que cada fonte disse.** O mesmo código na mesma loja é um cupom só. Cada campo vem da fonte mais confiável que o informou, e "não informado" é diferente de "não tem", então uma fonte fraca completa a forte sem contradizê-la. Tipo e valor do desconto andam juntos. Mudar a confiança de uma fonte refaz a fusão na hora.

**Falha não prova ausência.** Um cupom só sai do ar depois de duas leituras bem-sucedidas sem ele. Resposta que encolhe de repente (menos de 30% do que vinha) conta como falha, porque costuma ser página quebrada. Após três falhas seguidas o disjuntor abre; ao fim da espera passa uma única tentativa, e se ela falhar a espera dobra, até 8 horas.

**A combinação é achada por busca completa.** Escolher sempre o maior desconto erra: dois cupons menores que acumulam podem ganhar de um grande sozinho, e a ordem entre dois percentuais muda o total quando um deles tem teto. Com no máximo três cupons por pedido, testar todas as sequências permitidas é viável. Os testes comparam o resultado com uma força bruta independente em 300 carrinhos sorteados. O desconto percentual arredonda para baixo e é rateado entre os itens sem perder centavo.

**As travas dos avisos são resolvidas juntas.** O descanso de uma família pode acabar no meio do silêncio, e o fim do silêncio pode esbarrar no limite por hora. A regra avança o horário até nenhuma trava reclamar, e cada aviso marcado conta para os seguintes. Antes de sair, a oferta é conferida de novo: se mudou ou venceu, o aviso é descartado. Um produto já avisado só volta se cair mais um tanto ou depois de alguns dias.

**Os dados de exemplo passam pelo próprio coletor.** A semente cria um "mundo" de cupons e roda a coleta em horários passados. Eventos, divergências e avisos enviados são resultado das regras, não linhas escritas à mão.

O que ele não resolve:

- Não há fonte nem canal de envio reais. Uma fonte entra pela interface `Adaptador` e um canal pela interface `Canal`; a de canal é síncrona e precisaria de fila de saída com nova tentativa para um serviço de verdade.
- O leitor de texto livre usa expressões regulares e só foi testado com frases inventadas. Ele recusa o que não entende, mas pode ler errado uma frase ambígua.
- O horário é o de Brasília, com deslocamento fixo.
- O aviso considera uma unidade, sem frete. Preços dos produtos são fixos e não há login.

## Estrutura

```
src/core/     regras puras: interpretação, fusão, ciclo de vida, preço, avisos, disjuntor
src/server/   esquema, semente, simulador de fontes, coleta e rotas (Hono + SQLite)
src/web/      telas em React
src/demo/     adaptador de banco para o navegador
tests/        regras e API
```

## Testes

`pnpm check` roda tipos, testes e build. `CHROMIUM=/caminho/do/chromium pnpm captura` refaz as imagens de `docs/` e falha se houver erro no console ou rolagem lateral.

## Licença

MIT
