# CS2 Alert Bot V8 CLEAN - Sem profit fake

Essa versão mantém o alerta imediato, mas adiciona validação anti falso-positivo antes de avisar.

## O que mudou na V8 CLEAN

- Valida o anúncio real ativo no endpoint de listings da Steam antes de alertar.
- Compara o preço do scan, o preço overview e o menor listing real.
- Ignora preço fantasma quando o preço não bate com o anúncio real.
- Bloqueia descontos absurdos, tipo 70% abaixo da média, que geralmente são bug/outlier.
- Usa o preço real ativo como preço de compra quando confirmado.
- Mantém Telegram/Discord enviando na hora, sem esperar terminar o scan.
- Evita lista duplicada no final.

## Instalar

```bash
npm install
npm start
```

## Configuração

Copie `.env.example` para `.env`:

```bash
copy .env.example .env
```

Depois edite o `.env` com seus tokens.

## Filtros importantes

```env
VALIDATE_REAL_LISTING=true
PRICE_MISMATCH_TOLERANCE_PERCENT=3
MAX_BELOW_AVERAGE_PERCENT=35
MAX_MEDIAN_TO_LOWEST_RATIO=1.60
MIN_ACTIVE_LISTINGS=2
MIN_STEAM_VOLUME=10
```

Se aparecer no console `V8 ignorou falso positivo`, significa que o bot encontrou algo suspeito, mas não enviou alerta porque o preço não era confiável.
