# Inkline Mayato — Plano RTS: civilização rival em ilhas separadas

Data: 2026-12-04
Status: design aprovado em linhas gerais, ainda não implementado
Decisões do Mayato:
- Joga em 1x, no celular
- Tropas automáticas — o jogador só constrói (nada de selecionar unidade e mandar atacar)
- A civilização rival fica em ilhas separadas

## Visão

Inkline Town continua sendo um jogo de construir cidade, mas com uma
camada RTS leve por cima: você constrói a economia e a defesa, treina
tropas, e elas agem sozinhas. Do outro lado do mar, uma IA faz o mesmo
com a cidade dela. Quem destruir ou capturar a prefeitura do outro
vence o mandato. Quem perder a sua, perde.

Nada de microgerenciamento no celular: a decisão do jogador é *o que*
construir, *onde* e *quando* — não é clicar em cada soldado.

## O que já existe e pode ser reaproveitado

- Carregadores e patrulhas (`Walk`, `Wander`, `Dispatch`, `planPatrols`):
  já andam por rotas, servem alvos ao lado da estrada e voltam pra casa.
  Um soldado é um carregador com vida, dano e um alvo inimigo.
- Prédios de serviço (guarita, corpo de bombeiros, curandeiro): já têm
  alcance, tempo de serviço e patrulha. Uma torre é um serviço que
  ataca em vez de curar.
- Condição de prédios, incêndio e ruína: já existe vida implícita
  (`Condition`, `Burning`, `Ruin`). Um prédio atacado perde condição
  até virar ruína — o combate pode reutilizar isso.
- Mapa procedural e grid com água, estradas e portas: a base para um
  arquipélago.

## Mapa: arquipélago, não uma ilha só

Hoje o jogo gera uma ilha só. A versão RTS gera um arquipélago no
mesmo grid:

- Ilha do jogador, ilha da IA, e mar entre elas.
- Cada ilha tem sua própria praia de desembarque e um cais.
- As ilhas têm tamanhos e riquezas parecidos, para a disputa ser justa.
- O mar não é atravessado a pé: a travessia é de barco, automática.

### Como as tropas atravessam

- O jogador constrói um **cais** na praia.
- Quando uma expedição parte, os soldados vão até o cais, embarcam
  e o barco atravessa até a praia rival, sozinho.
- O barco é uma unidade lenta e visível — dá tempo de preparar a
  defesa quando ele aparece no horizonte.
- Sem cais, não há ataque nem invasão: o mar protege quem ainda não
  se preparou para a guerra.

Isso evita o problema de pathfinding por água para cada soldado e
mantém a travessia legível no celular: um barco, não 20 bonequinhos
nadando.

## Construções de batalha (novas)

| Construção | Custo (ideia inicial) | O que faz |
| --- | --- | --- |
| Quartel | moedas + pranchas + ferramentas | Treina soldados automaticamente, até o limite da guarnição |
| Campo de arqueiros | moedas + pranchas + pedra | Treina arqueiros (alcance maior, vida menor) |
| Muralha | pedra | Bloqueia passagem por terra; precisa ser destruída para passar |
| Torre | pedra + ferramentas | Atira automaticamente em inimigos no alcance |
| Portão | pedra + pranchas | Muralha com passagem para as suas tropas |
| Cais | pranchas + pedra | Permite enviar e receber expedições de barco |
| Prefeitura | (já existe) | Se cair, a cidade é conquistada — fim de jogo |

Custos exatos e números de vida/dano ficam para o balanceamento, em
`scripts/balance.ts`, depois do primeiro protótipo.

## Tropas automáticas

- **Soldado:** vida alta, dano corpo a corpo, ataca o prédio ou
  tropa inimiga mais próxima.
- **Arqueiro:** vida baixa, ataca à distância, bom contra soldados,
  ruim contra muralha e torre.
- O jogador não dá ordens. Ele decide:
  - quantos quartéis e campos construir (quantas tropas),
  - onde colocar muralhas e torres (onde defender),
  - quando construir o cais e liberar expedições (quando atacar).
- Comportamento padrão de uma tropa:
  1. Patrulha a própria ilha.
  2. Se um inimigo entrar no alcance, vai até ele e luta.
  3. Se não houver inimigo por perto e houver expedição pronta,
     embarca no barco.
  4. Na ilha rival, ataca o alvo mais próximo, priorizando torres
     e depois prédios.
- Limite de tropas por cidade (a definir, ex.: 24 no total), para
  o celular não travar. A otimização da Fase 1 vem antes disso.

## A IA rival (economia simplificada)

A IA **não** simula uma cidade completa igual à do jogador — isso
dobraria o custo da simulação no celular e é o que mais pesaria.

Em vez disso, ela roda uma economia por regras, no mesmo mundo:

- Ganha recursos por tempo, numa taxa que cresce conforme ela
  "constrói" (a cidade dela cresce visualmente, mas sem simular
  cada casa e cada entrega).
- Segue uma receita por fase: economia → quartel → torres → cais
  → primeira expedição.
- Dificuldade muda a receita: no fácil ela demora e ataca com
  poucas tropas; no difícil ela cresce mais rápido e ataca em
  ondas maiores.
- A cidade dela é desenhada com os mesmos modelos do jogo, então
  dá pra ver ela crescendo do outro lado do mar — mas os prédios
  dela só precisam de vida e posição, não da simulação completa
  de produção.

Vitória e derrota usam as regras de fim de mandato que já existem
(`Judge`): destruir a prefeitura rival vence; perder a sua perde.
Ficar sem tropas e sem defesa não é derrota imediata — dá pra
reconstruir, desde que a prefeitura esteja de pé.

## Ordem de implementação

1. **Fase 1 — Performance (antes do RTS).** Dirty-check no `Animate`,
   menos alocação por frame, simulação mais leve em 1x no celular.
   Sem isso, o RTS piora o travamento que já existe com 200+
   habitantes.
2. **Fase 2 — Combate local.** Vida em prédios, quartel, soldado,
   torre e muralha, só na ilha do jogador, contra ondas de invasores
   simples (sem IA completa). Valida se a batalha é legível e
   divertida no celular.
3. **Fase 3 — Arquipélago e cais.** Geração de duas ilhas, barco,
   desembarque.
4. **Fase 4 — IA rival.** Economia simplificada, receita por fase,
   expedições, dificuldade.
5. **Fase 5 — Conquista e balanceamento.** Captura de prefeitura,
   fim de jogo, custos e números finais.

## Riscos

- **Performance no celular:** é o maior risco. Cada tropa e cada
  torre é mais uma entidade por frame. Por isso há teto de tropas,
  IA simplificada e a Fase 1 antes de tudo.
- **Save:** o formato atual é a versão 12 (`SAVE_VERSION = 12` em
  `src/platform/save.ts`). O modo RTS precisa de uma versão nova
  do save, com migração, ou de um modo separado que não carrega
  saves antigos. A decidir na Fase 2 — saves atuais continuam
  abrindo no modo clássico.
- **Escopo:** RTS completo é um jogo dentro do jogo. O corte é
  deliberado: sem controle de unidade, sem diplomacia, sem
  múltiplos tipos de recurso militar no começo.

## Próximo passo

Confirmar o mecanismo de travessia (barco automático a partir do
cais, como descrito acima) e começar pela Fase 1 de performance,
medindo draw calls e ms por frame com uma cidade de 200+ habitantes
antes e depois.
