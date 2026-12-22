import type { Db } from './db.ts'

export { semear } from './semente.ts'

export function criarTabelas(db: Db) {
  db.exec(`
CREATE TABLE IF NOT EXISTS loja (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, slug TEXT NOT NULL UNIQUE,
  max_cupons INTEGER NOT NULL CHECK (max_cupons BETWEEN 1 AND 3),
  ordem TEXT NOT NULL CHECK (ordem IN ('percentual_antes','fixo_antes')),
  frete INTEGER NOT NULL CHECK (frete >= 0), frete_gratis_de INTEGER CHECK (frete_gratis_de > 0));

CREATE TABLE IF NOT EXISTS produto (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, familia TEXT NOT NULL, categoria TEXT NOT NULL,
  monitorado INTEGER NOT NULL DEFAULT 1 CHECK (monitorado IN (0,1)), alvo INTEGER CHECK (alvo > 0));
CREATE TABLE IF NOT EXISTS preco (
  produto_id INTEGER NOT NULL REFERENCES produto(id) ON DELETE CASCADE,
  loja_id INTEGER NOT NULL REFERENCES loja(id), preco INTEGER NOT NULL CHECK (preco > 0),
  PRIMARY KEY (produto_id, loja_id)) WITHOUT ROWID;

CREATE TABLE IF NOT EXISTS fonte (
  id INTEGER PRIMARY KEY, nome TEXT NOT NULL UNIQUE, slug TEXT NOT NULL UNIQUE,
  formato TEXT NOT NULL CHECK (formato IN ('json','csv','texto','manual')),
  loja_id INTEGER REFERENCES loja(id),
  ativa INTEGER NOT NULL DEFAULT 1 CHECK (ativa IN (0,1)),
  confianca INTEGER NOT NULL CHECK (confianca BETWEEN 0 AND 100),
  intervalo_min INTEGER NOT NULL CHECK (intervalo_min BETWEEN 5 AND 1440),
  ultima_em TEXT, ultimo_total INTEGER NOT NULL DEFAULT 0,
  disj_estado TEXT NOT NULL DEFAULT 'fechado' CHECK (disj_estado IN ('fechado','aberto','meia')),
  disj_falhas INTEGER NOT NULL DEFAULT 0, disj_aberturas INTEGER NOT NULL DEFAULT 0, disj_libera_em TEXT,
  simulacao TEXT NOT NULL DEFAULT 'normal' CHECK (simulacao IN ('normal','fora','vazia','quebrada')));

CREATE TABLE IF NOT EXISTS cupom (
  id INTEGER PRIMARY KEY, loja_id INTEGER NOT NULL REFERENCES loja(id), codigo TEXT NOT NULL,
  tipo TEXT NOT NULL CHECK (tipo IN ('percentual','fixo','frete')), valor INTEGER NOT NULL CHECK (valor > 0),
  minimo INTEGER NOT NULL CHECK (minimo >= 0), teto INTEGER, categoria TEXT,
  primeira INTEGER NOT NULL CHECK (primeira IN (0,1)), acumula INTEGER NOT NULL CHECK (acumula IN (0,1)),
  inicio TEXT, fim TEXT, uso INTEGER CHECK (uso BETWEEN 0 AND 100),
  primeiro_em TEXT NOT NULL, visto_em TEXT NOT NULL,
  sumiu INTEGER NOT NULL DEFAULT 0 CHECK (sumiu IN (0,1)), bloqueado INTEGER NOT NULL DEFAULT 0 CHECK (bloqueado IN (0,1)),
  estado TEXT NOT NULL DEFAULT 'novo', origem TEXT NOT NULL DEFAULT '{}', divergencias TEXT NOT NULL DEFAULT '[]',
  UNIQUE (loja_id, codigo));

-- O que cada fonte disse fica guardado; o cupom é a fusão disso e pode ser refeito.
CREATE TABLE IF NOT EXISTS avistamento (
  id INTEGER PRIMARY KEY, cupom_id INTEGER NOT NULL REFERENCES cupom(id) ON DELETE CASCADE,
  fonte_id INTEGER NOT NULL REFERENCES fonte(id), dados TEXT NOT NULL, bruto TEXT NOT NULL,
  visto_em TEXT NOT NULL, faltas INTEGER NOT NULL DEFAULT 0, UNIQUE (cupom_id, fonte_id));
CREATE INDEX IF NOT EXISTS avistamento_fonte ON avistamento(fonte_id);

CREATE TABLE IF NOT EXISTS evento (
  id INTEGER PRIMARY KEY, cupom_id INTEGER NOT NULL REFERENCES cupom(id) ON DELETE CASCADE,
  em TEXT NOT NULL, tipo TEXT NOT NULL CHECK (tipo IN ('descoberto','mudou','estado','bloqueio')), texto TEXT NOT NULL);
CREATE INDEX IF NOT EXISTS evento_cupom ON evento(cupom_id, em);

CREATE TABLE IF NOT EXISTS rodada (
  id INTEGER PRIMARY KEY, origem TEXT NOT NULL CHECK (origem IN ('agenda','manual')),
  estado TEXT NOT NULL CHECK (estado IN ('rodando','pronta','interrompida')),
  inicio TEXT NOT NULL, fim TEXT, novos INTEGER NOT NULL DEFAULT 0, mudaram INTEGER NOT NULL DEFAULT 0, expiraram INTEGER NOT NULL DEFAULT 0);
CREATE UNIQUE INDEX IF NOT EXISTS uma_rodada_por_vez ON rodada(estado) WHERE estado = 'rodando';
CREATE TABLE IF NOT EXISTS leitura (
  id INTEGER PRIMARY KEY, rodada_id INTEGER NOT NULL REFERENCES rodada(id) ON DELETE CASCADE,
  fonte_id INTEGER NOT NULL REFERENCES fonte(id), resultado TEXT NOT NULL CHECK (resultado IN ('ok','falha','pulada')),
  lidos INTEGER NOT NULL DEFAULT 0, erro TEXT, recusas TEXT NOT NULL DEFAULT '[]', UNIQUE (rodada_id, fonte_id));
CREATE INDEX IF NOT EXISTS leitura_fonte ON leitura(fonte_id, id);

CREATE TABLE IF NOT EXISTS config (
  id INTEGER PRIMARY KEY CHECK (id = 1),
  silencio_de INTEGER NOT NULL CHECK (silencio_de BETWEEN 0 AND 1439), silencio_ate INTEGER NOT NULL CHECK (silencio_ate BETWEEN 0 AND 1439),
  limite_hora INTEGER NOT NULL CHECK (limite_hora BETWEEN 1 AND 60), descanso_min INTEGER NOT NULL CHECK (descanso_min BETWEEN 0 AND 10080),
  desconto_minimo INTEGER NOT NULL CHECK (desconto_minimo BETWEEN 0 AND 10000), queda_minima INTEGER NOT NULL CHECK (queda_minima BETWEEN 1 AND 10000),
  repetir_dias INTEGER NOT NULL CHECK (repetir_dias BETWEEN 1 AND 90), modelo TEXT NOT NULL);

CREATE TABLE IF NOT EXISTS aviso (
  id INTEGER PRIMARY KEY, produto_id INTEGER NOT NULL REFERENCES produto(id), loja_id INTEGER NOT NULL REFERENCES loja(id),
  familia TEXT NOT NULL, cheio INTEGER NOT NULL, preco INTEGER NOT NULL CHECK (preco >= 0), codigos TEXT NOT NULL, texto TEXT NOT NULL,
  estado TEXT NOT NULL CHECK (estado IN ('fila','enviado','descartado')), motivo TEXT NOT NULL,
  fura_descanso INTEGER NOT NULL DEFAULT 0, travas TEXT NOT NULL DEFAULT '[]',
  libera_em TEXT, criado_em TEXT NOT NULL, enviado_em TEXT,
  CHECK ((estado = 'enviado') = (enviado_em IS NOT NULL)));
CREATE UNIQUE INDEX IF NOT EXISTS um_na_fila_por_produto ON aviso(produto_id) WHERE estado = 'fila';
CREATE INDEX IF NOT EXISTS aviso_estado ON aviso(estado, enviado_em);

-- O "mundo lá fora" que as fontes simuladas leem. As regras do app nunca consultam esta tabela.
CREATE TABLE IF NOT EXISTS mundo (
  id INTEGER PRIMARY KEY, loja TEXT NOT NULL, codigo TEXT NOT NULL, tipo TEXT NOT NULL, valor INTEGER NOT NULL,
  minimo INTEGER, teto INTEGER, categoria TEXT, primeira INTEGER NOT NULL DEFAULT 0, acumula INTEGER NOT NULL DEFAULT 0,
  entra TEXT NOT NULL, sai TEXT, fim TEXT, uso REAL, ritmo REAL NOT NULL DEFAULT 0,
  fontes TEXT NOT NULL, mural TEXT, UNIQUE (loja, codigo));
`)
}
