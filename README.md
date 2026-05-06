# CS2 Alert Bot

Bot em Node.js para buscar oportunidades no mercado da Steam de CS2 e enviar alertas imediatos para Telegram e/ou Discord.

## O que o bot faz

- Escaneia o market da Steam em paginas configuraveis.
- Compara menor preco, mediana e volume do item.
- Pode validar o listing real para reduzir falso positivo.
- Envia alerta assim que encontra uma oportunidade, sem esperar o scan terminar.

## Requisitos

- Node.js 18+ recomendado
- Configuracao de Telegram e/ou Discord para receber alertas

## Instalacao

```bash
npm install
copy .env.example .env
```

Depois preencha o arquivo `.env` com seus dados.

## Uso

```bash
npm start
```

## Variaveis principais

```env
TELEGRAM_BOT_TOKEN=
TELEGRAM_CHAT_ID=
DISCORD_WEBHOOK_URL=
SCAN_INTERVAL_MINUTES=5
STEAM_PAGES_TO_SCAN=10
VALIDATE_REAL_LISTING=true
PRICE_MISMATCH_TOLERANCE_PERCENT=3
MAX_BELOW_AVERAGE_PERCENT=35
MIN_ACTIVE_LISTINGS=2
```

## Observacoes

- O arquivo `.env` nao deve ser publicado.
- O diretorio `node_modules/` nao precisa ser versionado.
- Se o repositorio ja foi publicado com credenciais reais, troque os tokens antes de reutilizar o projeto.
