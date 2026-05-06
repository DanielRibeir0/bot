require("dotenv").config();

const axios = require("axios");
const cron = require("node-cron");

const TELEGRAM_BOT_TOKEN = String(process.env.TELEGRAM_BOT_TOKEN || "").trim();
const TELEGRAM_CHAT_ID = String(process.env.TELEGRAM_CHAT_ID || "").trim();
const DISCORD_WEBHOOK_URL = String(process.env.DISCORD_WEBHOOK_URL || "").trim();

const SCAN_INTERVAL_MINUTES = Number(process.env.SCAN_INTERVAL_MINUTES || 5);
const RUN_SCAN_ON_START = String(process.env.RUN_SCAN_ON_START || "true").toLowerCase() === "true";

const STEAM_PAGES_TO_SCAN = Number(process.env.STEAM_PAGES_TO_SCAN || 10);
const STEAM_ITEMS_PER_PAGE = Number(process.env.STEAM_ITEMS_PER_PAGE || 100);
const PAGE_DELAY_JITTER_SECONDS = Number(process.env.PAGE_DELAY_JITTER_SECONDS || 8);
const ITEM_DELAY_MS = Number(process.env.ITEM_DELAY_MS || 900);
const ITEM_DELAY_JITTER_MS = Number(process.env.ITEM_DELAY_JITTER_MS || 350);

const STEAM_CURRENCY = Number(process.env.STEAM_CURRENCY || 7);
const STEAM_COUNTRY = String(process.env.STEAM_COUNTRY || "BR").trim();
const STEAM_QUERY = String(process.env.STEAM_QUERY || "").trim();

const WEAPON_FILTER = String(
  process.env.WEAPON_FILTER ||
  "AK-47,AWP,M4A1-S,M4A1,M4A4,Desert Eagle,USP-S,USP,Glock-18,Glock,Knife,Case,Gloves"
)
  .split(",")
  .map((x) => x.trim().toLowerCase())
  .filter(Boolean);

const MIN_BELOW_AVERAGE_PERCENT = Number(process.env.MIN_BELOW_AVERAGE_PERCENT || 3);
const MIN_PROFIT_AFTER_FEE_PERCENT = Number(process.env.MIN_PROFIT_AFTER_FEE_PERCENT || 1);
const STEAM_FEE_PERCENT = Number(process.env.STEAM_FEE_PERCENT || 15);
const MIN_STEAM_VOLUME = Number(process.env.MIN_STEAM_VOLUME || 5);
const MIN_BUY_PRICE = Number(process.env.MIN_BUY_PRICE || 0.03);
const MIN_MEDIAN_PRICE = Number(process.env.MIN_MEDIAN_PRICE || 0.10);
const MAX_BUY_PRICE = Number(process.env.MAX_BUY_PRICE || 0);
const MAX_ITEMS_PER_NOTIFICATION = Number(process.env.MAX_ITEMS_PER_NOTIFICATION || 20);
const SEND_EMPTY_REPORT = String(process.env.SEND_EMPTY_REPORT || "false").toLowerCase() === "true";

// V8 CLEAN: filtros anti falso-positivo / anti preço fantasma
const VALIDATE_REAL_LISTING = String(process.env.VALIDATE_REAL_LISTING || "true").toLowerCase() === "true";
const PRICE_MISMATCH_TOLERANCE_PERCENT = Number(process.env.PRICE_MISMATCH_TOLERANCE_PERCENT || 3);
const MAX_BELOW_AVERAGE_PERCENT = Number(process.env.MAX_BELOW_AVERAGE_PERCENT || 35);
const MAX_MEDIAN_TO_LOWEST_RATIO = Number(process.env.MAX_MEDIAN_TO_LOWEST_RATIO || 1.60);
const MIN_ACTIVE_LISTINGS = Number(process.env.MIN_ACTIVE_LISTINGS || 2);
const SKIP_SUSPICIOUS_PRICE_SPIKES = String(process.env.SKIP_SUSPICIOUS_PRICE_SPIKES || "true").toLowerCase() === "true";

const IGNORE_STICKERS = String(process.env.IGNORE_STICKERS || "true").toLowerCase() === "true";
const IGNORE_GRAFFITI = String(process.env.IGNORE_GRAFFITI || "true").toLowerCase() === "true";
const IGNORE_CASES = String(process.env.IGNORE_CASES || "false").toLowerCase() === "true";
const IGNORE_AGENTS = String(process.env.IGNORE_AGENTS || "true").toLowerCase() === "true";
const IGNORE_PATCHES = String(process.env.IGNORE_PATCHES || "true").toLowerCase() === "true";
const IGNORE_MUSIC_KITS = String(process.env.IGNORE_MUSIC_KITS || "true").toLowerCase() === "true";

let isScanning = false;
const alerted = new Map();
const pendingNotifications = new Set();

const http = axios.create({
  timeout: 20000,
  headers: {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124 Safari/537.36",
    "Accept": "application/json,text/plain,*/*",
    "Accept-Language": "pt-BR,pt;q=0.9,en-US;q=0.8,en;q=0.7"
  }
});

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function randomInt(min, max) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function nowBR() {
  return new Date().toLocaleString("pt-BR");
}

function formatSeconds(totalSeconds) {
  const min = Math.floor(totalSeconds / 60);
  const sec = Math.round(totalSeconds % 60);
  return `${min}m ${sec}s`;
}

function getSafePageDelayMs() {
  const totalWindowMs = SCAN_INTERVAL_MINUTES * 60 * 1000;
  const baseDelayMs = Math.floor(totalWindowMs / Math.max(STEAM_PAGES_TO_SCAN, 1));
  const jitterMs = randomInt(
    -PAGE_DELAY_JITTER_SECONDS * 1000,
    PAGE_DELAY_JITTER_SECONDS * 1000
  );

  // Mantém um piso seguro para não virar rajada.
  return Math.max(5000, baseDelayMs + jitterMs);
}

function getSafeItemDelayMs() {
  return Math.max(250, ITEM_DELAY_MS + randomInt(0, ITEM_DELAY_JITTER_MS));
}

function parseBRL(value) {
  if (!value) return null;
  const cleaned = String(value)
    .replace("R$", "")
    .replace(/\s/g, "")
    .replace(/\./g, "")
    .replace(",", ".")
    .replace(/[^\d.]/g, "");
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : null;
}

function parseVolume(value) {
  if (!value) return 0;
  const n = Number(String(value).replace(/\s/g, "").replace(/\./g, "").replace(",", "").replace(/[^\d]/g, ""));
  return Number.isFinite(n) ? n : 0;
}

function money(value) {
  return `R$ ${Number(value).toFixed(2)}`;
}

function marketLink(marketHashName) {
  return `https://steamcommunity.com/market/listings/730/${encodeURIComponent(marketHashName)}`;
}

function isKnife(name) {
  const lower = String(name).toLowerCase();
  return lower.includes("★") || lower.includes("knife") || lower.includes("bayonet") || lower.includes("karambit") || lower.includes("butterfly knife") || lower.includes("shadow daggers");
}

function isGloves(name) {
  const lower = String(name).toLowerCase();
  return lower.includes("glove") || lower.includes("gloves") || lower.includes("hand wraps");
}

function isCase(name) {
  const lower = String(name).toLowerCase();
  return lower.includes("case") || lower.includes("weapon case") || lower.includes("kilowatt case");
}

function isWeaponAllowed(name) {
  const lower = String(name).toLowerCase();
  if (WEAPON_FILTER.length === 0) return true;

  return WEAPON_FILTER.some((weapon) => {
    if (weapon === "knife" || weapon === "faca" || weapon === "facas") return isKnife(lower);
    if (weapon === "case" || weapon === "cases" || weapon === "caixa" || weapon === "caixas") return isCase(lower);
    if (weapon === "glove" || weapon === "gloves" || weapon === "luva" || weapon === "luvas") return isGloves(lower);
    return lower.includes(weapon);
  });
}

function getCategory(name) {
  if (isKnife(name)) return "🔪 Faca";
  if (isGloves(name)) return "🧤 Luva";
  if (isCase(name)) return "📦 Case";
  return "🔫 Arma";
}

function isIgnoredItem(name) {
  const lower = String(name).toLowerCase();
  if (IGNORE_STICKERS && lower.includes("sticker")) return true;
  if (IGNORE_GRAFFITI && lower.includes("graffiti")) return true;
  if (IGNORE_CASES && (lower.includes("case") || lower.includes("capsule") || lower.includes("souvenir package"))) return true;
  if (IGNORE_AGENTS && (lower.includes("agent") || lower.includes("operator"))) return true;
  if (IGNORE_PATCHES && lower.includes("patch")) return true;
  if (IGNORE_MUSIC_KITS && lower.includes("music kit")) return true;
  return false;
}

function wasRecentlyAlerted(key) {
  const last = alerted.get(key);
  if (!last) return false;
  return Date.now() - last < 60 * 60 * 1000;
}

function markAlerted(key) {
  alerted.set(key, Date.now());
}

async function telegramGetMe() {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return false;
  try {
    const { data } = await http.get(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/getMe`);
    if (data.ok) console.log(`✅ Telegram conectado: @${data.result.username}`);
    return !!data.ok;
  } catch (error) {
    console.log("❌ Erro Telegram:", error.response?.data || error.message);
    return false;
  }
}

async function sendTelegram(message, buttons = null) {
  if (!TELEGRAM_BOT_TOKEN || !TELEGRAM_CHAT_ID) return false;
  try {
    const payload = { chat_id: TELEGRAM_CHAT_ID, text: message, disable_web_page_preview: true };
    if (buttons) payload.reply_markup = { inline_keyboard: buttons };
    await http.post(`https://api.telegram.org/bot${TELEGRAM_BOT_TOKEN}/sendMessage`, payload);
    console.log("🚨 Alerta enviado no Telegram");
    return true;
  } catch (error) {
    console.log("❌ Erro Telegram:", error.response?.data || error.message);
    return false;
  }
}

async function sendDiscord(content, embeds = null) {
  if (!DISCORD_WEBHOOK_URL) return false;
  try {
    const payload = { username: "CS2 Alert Bot", content };
    if (embeds) payload.embeds = embeds;
    await http.post(DISCORD_WEBHOOK_URL, payload);
    console.log("🚨 Alerta enviado no Discord");
    return true;
  } catch (error) {
    console.log("❌ Erro Discord:", error.response?.data || error.message);
    return false;
  }
}

async function searchSteamMarketPage(start) {
  const { data } = await http.get("https://steamcommunity.com/market/search/render/", {
    params: {
      query: STEAM_QUERY,
      start,
      count: STEAM_ITEMS_PER_PAGE,
      search_descriptions: 0,
      sort_column: "price",
      sort_dir: "desc",
      appid: 730,
      norender: 1,
      currency: STEAM_CURRENCY,
      country: STEAM_COUNTRY
    }
  });

  if (!data || !Array.isArray(data.results)) return [];

  return data.results.map((item) => ({
    name: item.name,
    market_hash_name: item.hash_name || item.name,
    sell_price: item.sell_price ? item.sell_price / 100 : parseBRL(item.sell_price_text),
    listings: parseVolume(item.sell_listings),
    sell_listings: item.sell_listings || "0"
  }));
}

async function getSteamOverview(marketHashName) {
  try {
    const { data } = await http.get("https://steamcommunity.com/market/priceoverview/", {
      params: {
        appid: 730,
        currency: STEAM_CURRENCY,
        country: STEAM_COUNTRY,
        market_hash_name: marketHashName
      }
    });

    if (!data || !data.success) return null;

    return {
      lowest: parseBRL(data.lowest_price),
      median: parseBRL(data.median_price),
      volume: parseVolume(data.volume)
    };
  } catch {
    return null;
  }
}

function steamListingBuyerPrice(listing) {
  if (!listing) return null;

  // Steam geralmente retorna preço em centavos: converted_price + converted_fee.
  // Fallback para price + fee caso converted_* não exista.
  const price = Number.isFinite(Number(listing.converted_price)) ? Number(listing.converted_price) : Number(listing.price);
  const fee = Number.isFinite(Number(listing.converted_fee)) ? Number(listing.converted_fee) : Number(listing.fee || 0);
  const totalCents = price + fee;

  if (!Number.isFinite(totalCents) || totalCents <= 0) return null;
  return totalCents / 100;
}

async function getRealLowestListing(marketHashName) {
  try {
    const url = `https://steamcommunity.com/market/listings/730/${encodeURIComponent(marketHashName)}/render/`;
    const { data } = await http.get(url, {
      params: {
        query: "",
        start: 0,
        count: 10,
        country: STEAM_COUNTRY,
        language: "brazilian",
        currency: STEAM_CURRENCY
      },
      headers: {
        Referer: marketLink(marketHashName)
      }
    });

    if (!data || !data.success || !data.listinginfo) return null;

    const prices = Object.values(data.listinginfo)
      .map(steamListingBuyerPrice)
      .filter((n) => Number.isFinite(n) && n > 0)
      .sort((a, b) => a - b);

    if (prices.length === 0) return null;

    return {
      realLowest: prices[0],
      activeListings: Number(data.total_count || prices.length),
      checkedListings: prices.length
    };
  } catch (error) {
    console.log(`⚠️ Falha ao validar listing real de ${marketHashName}:`, error.response?.status || error.message);
    return null;
  }
}

function percentDiff(a, b) {
  if (!a || !b) return 100;
  return Math.abs(a - b) / Math.max(a, b) * 100;
}

function validateCleanOpportunity(item, overview, realListing, lowest, median, volume, calc) {
  const reasons = [];

  if (!lowest || !median) reasons.push("sem preço mínimo ou média");

  if (SKIP_SUSPICIOUS_PRICE_SPIKES) {
    if (calc.belowPercent > MAX_BELOW_AVERAGE_PERCENT) {
      reasons.push(`desconto suspeito: ${calc.belowPercent.toFixed(2)}% acima do limite ${MAX_BELOW_AVERAGE_PERCENT}%`);
    }

    if (median / lowest > MAX_MEDIAN_TO_LOWEST_RATIO) {
      reasons.push(`média muito distante do preço: ratio ${(median / lowest).toFixed(2)}x`);
    }
  }

  if (VALIDATE_REAL_LISTING) {
    if (!realListing || !realListing.realLowest) {
      reasons.push("não confirmou listing real ativo");
    } else {
      if (realListing.activeListings < MIN_ACTIVE_LISTINGS) {
        reasons.push(`poucos anúncios ativos: ${realListing.activeListings}`);
      }

      const diffSearch = percentDiff(lowest, realListing.realLowest);
      const diffOverview = overview.lowest ? percentDiff(overview.lowest, realListing.realLowest) : 0;

      if (diffSearch > PRICE_MISMATCH_TOLERANCE_PERCENT && diffOverview > PRICE_MISMATCH_TOLERANCE_PERCENT) {
        reasons.push(`preço não bate com listing real: bot ${money(lowest)} vs real ${money(realListing.realLowest)}`);
      }
    }
  }

  return { ok: reasons.length === 0, reasons };
}

function calculateBelowAverage(lowestPrice, medianPrice) {
  const fee = STEAM_FEE_PERCENT / 100;

  const estimatedFee = medianPrice * fee;
  const netSell = medianPrice * (1 - fee);
  const estimatedProfit = netSell - lowestPrice;
  const estimatedProfitPercent = (estimatedProfit / lowestPrice) * 100;
  const belowPercent = ((medianPrice - lowestPrice) / medianPrice) * 100;
  const targetRoiMultiplier = 1 + (MIN_PROFIT_AFTER_FEE_PERCENT / 100);
  const maxBuyPriceForMinProfit = netSell / targetRoiMultiplier;
  const breakEvenBuyPrice = netSell;
  const safetyMargin = maxBuyPriceForMinProfit - lowestPrice;
  const upsideBeforeFee = medianPrice - lowestPrice;

  return {
    belowPercent,
    estimatedFee,
    netSell,
    estimatedProfit,
    estimatedProfitPercent,
    maxBuyPriceForMinProfit,
    breakEvenBuyPrice,
    safetyMargin,
    upsideBeforeFee
  };
}

function isBelowAverageOpportunity(item, overview, calc) {
  const lowest = item.sell_price || overview.lowest;
  const median = overview.median;
  const volume = overview.volume || item.listings || 0;

  if (!lowest || !median) return false;

  // REGRA 1: precisa estar abaixo da media
  if (lowest >= median) return false;

  if (isIgnoredItem(item.market_hash_name)) return false;
  if (!isWeaponAllowed(item.market_hash_name)) return false;

  if (lowest < MIN_BUY_PRICE) return false;
  if (median < MIN_MEDIAN_PRICE) return false;
  if (MAX_BUY_PRICE > 0 && lowest > MAX_BUY_PRICE) return false;
  if (volume < MIN_STEAM_VOLUME) return false;

  // REGRA 2: precisa estar pelo menos X% abaixo da media
  if (calc.belowPercent < MIN_BELOW_AVERAGE_PERCENT) return false;

  // REGRA 3: lucro real apos taxa da Valve precisa ser maior ou igual ao minimo
  if (calc.estimatedProfitPercent < MIN_PROFIT_AFTER_FEE_PERCENT) return false;

  return true;
}


function buildTelegramList(opportunities, startedAt, finishedAt) {
  const lines = [];
  lines.push("LISTA DE PRODUTOS ABAIXO DA MEDIA");
  lines.push("");
  lines.push(`Encontrados: ${opportunities.length}`);
  lines.push(`Inicio: ${startedAt}`);
  lines.push(`Fim: ${finishedAt}`);
  lines.push(`Regra: ${STEAM_PAGES_TO_SCAN} paginas distribuidas em ${SCAN_INTERVAL_MINUTES} minutos`);
  lines.push("");

  opportunities.slice(0, MAX_ITEMS_PER_NOTIFICATION).forEach((op, index) => {
    lines.push(`${index + 1}. ${op.category} - ${op.name}`);
    lines.push(`Compra: ${money(op.lowest)} | Saida media: ${money(op.median)} | Desconto: ${op.belowPercent.toFixed(2)}%`);
    lines.push(`Lucro liquido: ${money(op.estimatedProfit)} | ROI: ${op.estimatedProfitPercent.toFixed(2)}%`);
    lines.push(`Liquido na venda: ${money(op.netSell)} | Taxa steam: ${money(op.estimatedFee)}`);
    lines.push(`Compra maxima p/ ${MIN_PROFIT_AFTER_FEE_PERCENT}%: ${money(op.maxBuyPriceForMinProfit)} | Folga: ${money(op.safetyMargin)}`);
    lines.push(`Break-even: ${money(op.breakEvenBuyPrice)} | Volume: ${op.volume}`);
    lines.push(`Comprar: ${op.linkCompra}`);
    lines.push("");
  });

  return lines.join("\n");
}

function buildTelegramButtons(opportunities) {
  return opportunities.slice(0, Math.min(10, MAX_ITEMS_PER_NOTIFICATION)).map((op, index) => [
    { text: `🛒 Comprar #${index + 1}`, url: op.linkCompra }
  ]);
}

function buildDiscordEmbeds(opportunities) {
  const description = opportunities.slice(0, MAX_ITEMS_PER_NOTIFICATION).map((op, index) => {
    return `**${index + 1}. ${op.category} - ${op.name}**\n` +
      `Compra: ${money(op.lowest)} | Saida media: ${money(op.median)} | Desconto: ${op.belowPercent.toFixed(2)}%\n` +
      `Liquido: ${money(op.netSell)} | Taxa: ${money(op.estimatedFee)}\n` +
      `Compra maxima: ${money(op.maxBuyPriceForMinProfit)} | Folga: ${money(op.safetyMargin)}\n` +
      `[Comprar agora](${op.linkCompra})`;
  }).join("\n\n");

  return [{ title: "Lista de produtos abaixo da media", description, color: 5763719, timestamp: new Date().toISOString() }];
}

function buildSingleTelegramMessage(op, startedAt) {
  return `OPORTUNIDADE ENCONTRADA AGORA

${op.category} - ${op.name}

Preco de compra: ${money(op.lowest)}
Saida media estimada: ${money(op.median)}
Abaixo da media: ${op.belowPercent.toFixed(2)}%

Lucro liquido apos taxa: ${money(op.estimatedProfit)}
ROI liquido: ${op.estimatedProfitPercent.toFixed(2)}%
Recebimento liquido estimado: ${money(op.netSell)}
Taxa Steam estimada: ${money(op.estimatedFee)}

Compra maxima p/ ${MIN_PROFIT_AFTER_FEE_PERCENT}%: ${money(op.maxBuyPriceForMinProfit)}
Break-even: ${money(op.breakEvenBuyPrice)}
Folga de entrada agora: ${money(op.safetyMargin)}
Upside bruto ate a media: ${money(op.upsideBeforeFee)}

Volume: ${op.volume}

LINK DIRETO PARA COMPRAR:
${op.linkCompra}

Detectado em: ${nowBR()}
Scan iniciado em: ${startedAt}

Confirme manualmente antes de comprar. O preco pode mudar rapido.`;
}

function buildSingleTelegramButtons(op) {
  return [
    [{ text: "🛒 COMPRAR AGORA", url: op.linkCompra }]
  ];
}

function buildSingleDiscordEmbed(op) {
  return [
    {
      title: "Oportunidade encontrada agora",
      url: op.linkCompra,
      description: `**${op.category} - ${op.name}**`,
      color: 16753920,
      fields: [
        { name: "Preco de compra", value: money(op.lowest), inline: true },
        { name: "Saida media", value: money(op.median), inline: true },
        { name: "Abaixo da media", value: `${op.belowPercent.toFixed(2)}%`, inline: true },
        { name: "Lucro liquido", value: money(op.estimatedProfit), inline: true },
        { name: "ROI liquido", value: `${op.estimatedProfitPercent.toFixed(2)}%`, inline: true },
        { name: "Liquido na venda", value: money(op.netSell), inline: true },
        { name: "Taxa Steam", value: money(op.estimatedFee), inline: true },
        { name: "Compra maxima", value: money(op.maxBuyPriceForMinProfit), inline: true },
        { name: "Break-even", value: money(op.breakEvenBuyPrice), inline: true },
        { name: "Folga atual", value: money(op.safetyMargin), inline: true },
        { name: "Volume", value: String(op.volume), inline: true },
        { name: "Comprar agora", value: `[CLIQUE AQUI PARA ABRIR O PRODUTO](${op.linkCompra})`, inline: false }
      ],
      footer: {
        text: "Alerta enviado imediatamente ao encontrar o item."
      },
      timestamp: new Date().toISOString()
    }
  ];
}

async function sendImmediateOpportunity(op, startedAt) {
  // Envia na hora, em paralelo, para não esperar terminar página/ciclo inteiro.
  // Promise.allSettled evita que erro em Telegram ou Discord pare o scanner.
  const results = await Promise.allSettled([
    sendTelegram(buildSingleTelegramMessage(op, startedAt), buildSingleTelegramButtons(op)),
    sendDiscord(
      `🚨 **Oportunidade encontrada agora:** ${op.name}\n🛒 ${op.linkCompra}`,
      buildSingleDiscordEmbed(op)
    )
  ]);

  const failed = results.filter((r) => r.status === "rejected");
  if (failed.length > 0) {
    console.log(`⚠️ ${failed.length} canal(is) falharam ao enviar alerta imediato.`);
  }
}

async function scan() {
  if (isScanning) {
    console.log(`⏳ Scan ignorado em ${nowBR()} porque o anterior ainda está rodando.`);
    return;
  }

  isScanning = true;
  const startedAt = nowBR();

  console.log("--------------------------------------------------");
  console.log(`🔎 Scan V8 CLEAN iniciado em: ${startedAt}`);
  console.log(`📄 Páginas por ciclo: ${STEAM_PAGES_TO_SCAN}`);
  console.log("💰 Ordenação: preço do MAIOR para o MENOR (sort_dir=desc)");
  console.log(`⏱️ Janela: ${SCAN_INTERVAL_MINUTES} minutos`);
  console.log(`⏳ Delay médio por página: ${formatSeconds((SCAN_INTERVAL_MINUTES * 60) / STEAM_PAGES_TO_SCAN)}`);

  let totalChecked = 0;
  let totalIgnored = 0;
  const opportunities = [];

  try {
    for (let page = 0; page < STEAM_PAGES_TO_SCAN; page++) {
      const start = page * STEAM_ITEMS_PER_PAGE;
      const pageDelayMs = getSafePageDelayMs();

      let items = [];
      try {
        items = await searchSteamMarketPage(start);
      } catch (error) {
        console.log("❌ Erro Steam search/render:", error.response?.status || error.message);
        await sleep(pageDelayMs);
        continue;
      }

      console.log(`📦 Página ${page + 1}/${STEAM_PAGES_TO_SCAN}: ${items.length} itens | próximo delay: ${formatSeconds(pageDelayMs / 1000)}`);

      for (const item of items) {
        totalChecked++;

        if (!item.market_hash_name || !item.sell_price) {
          totalIgnored++;
          continue;
        }

        if (isIgnoredItem(item.market_hash_name) || !isWeaponAllowed(item.market_hash_name)) {
          totalIgnored++;
          continue;
        }

        const overview = await getSteamOverview(item.market_hash_name);
        await sleep(getSafeItemDelayMs());

        if (!overview || !overview.median || !overview.lowest) {
          totalIgnored++;
          continue;
        }

        const baseLowest = item.sell_price || overview.lowest;
        const median = overview.median;
        const volume = overview.volume || item.listings || 0;

        let realListing = null;
        if (VALIDATE_REAL_LISTING) {
          realListing = await getRealLowestListing(item.market_hash_name);
          await sleep(getSafeItemDelayMs());
        }

        // V8: se o listing real foi confirmado, usa o preço real ativo como preço de compra.
        const lowest = realListing?.realLowest || baseLowest;
        const calc = calculateBelowAverage(lowest, median);

        if (!isBelowAverageOpportunity({ ...item, sell_price: lowest }, overview, calc)) {
          totalIgnored++;
          continue;
        }

        const cleanValidation = validateCleanOpportunity(item, overview, realListing, lowest, median, volume, calc);
        if (!cleanValidation.ok) {
          totalIgnored++;
          console.log(`🧹 V8 ignorou falso positivo: ${item.market_hash_name} | ${cleanValidation.reasons.join("; ")}`);
          continue;
        }

        const key = `${item.market_hash_name}-${lowest}-${median}`;
        if (wasRecentlyAlerted(key)) continue;

        markAlerted(key);

        const opportunity = {
          category: getCategory(item.market_hash_name),
          name: item.market_hash_name,
          lowest,
          median,
          belowPercent: calc.belowPercent,
          estimatedFee: calc.estimatedFee,
          netSell: calc.netSell,
          estimatedProfit: calc.estimatedProfit,
          estimatedProfitPercent: calc.estimatedProfitPercent,
          maxBuyPriceForMinProfit: calc.maxBuyPriceForMinProfit,
          breakEvenBuyPrice: calc.breakEvenBuyPrice,
          safetyMargin: calc.safetyMargin,
          upsideBeforeFee: calc.upsideBeforeFee,
          volume,
          linkCompra: marketLink(item.market_hash_name)
        };

        opportunities.push(opportunity);

        // REGRA V8: achou oportunidade válida, dispara na mesma hora.
        // Não espera terminar todas as páginas nem montar lista final.
        console.log(`🚨 OPORTUNIDADE IMEDIATA: ${opportunity.name} | ${money(opportunity.lowest)} | Profit ${opportunity.estimatedProfitPercent.toFixed(2)}%`);
        const notificationTask = sendImmediateOpportunity(opportunity, startedAt)
          .catch((error) => {
            console.log("Falha no alerta imediato:", error.response?.data || error.message);
          })
          .finally(() => {
            pendingNotifications.delete(notificationTask);
          });

        pendingNotifications.add(notificationTask);
      }

      if (page < STEAM_PAGES_TO_SCAN - 1) {
        await sleep(pageDelayMs);
      }
    }

    opportunities.sort((a, b) => b.belowPercent - a.belowPercent);
    const finishedAt = nowBR();

    console.log(`✅ Scan finalizado. Analisados: ${totalChecked}. Ignorados: ${totalIgnored}. Oportunidades: ${opportunities.length}`);

    if (opportunities.length > 0) {
      console.log(`📨 ${opportunities.length} oportunidade(s) ja foram enviadas imediatamente durante o scan.`);
      console.log(`📡 Alertas ainda em envio: ${pendingNotifications.size}`);
    } else if (SEND_EMPTY_REPORT) {
      const msg = `⚪ Nenhuma oportunidade abaixo da média encontrada.\\nInício: ${startedAt}\\nFim: ${finishedAt}`;
      await sendTelegram(msg);
      await sendDiscord(msg);
    }
  } finally {
    isScanning = false;
    console.log("--------------------------------------------------");
  }
}

async function start() {
  console.log("🤖 Bot CS2 V8 CLEAN Caro Para Barato iniciado");

  if (!TELEGRAM_BOT_TOKEN && !DISCORD_WEBHOOK_URL) {
    console.log("❌ Configure pelo menos Telegram ou Discord no .env");
    return;
  }

  if (TELEGRAM_BOT_TOKEN) {
    console.log("🔐 Token Telegram carregado:", TELEGRAM_BOT_TOKEN.slice(0, 12) + "...");
    console.log("💬 Chat ID carregado:", TELEGRAM_CHAT_ID);
    await telegramGetMe();
  }

  if (DISCORD_WEBHOOK_URL) {
    console.log("🔗 Discord webhook carregado:", DISCORD_WEBHOOK_URL.slice(0, 45) + "...");
    // await sendDiscord("✅ Bot CS2 V8 CLEAN conectado. Busca do mais caro para o mais barato ativada.");
  }

  await sendTelegram(
    `✅ Bot CS2 V8 CLEAN conectado.\\nPaginação: ${STEAM_PAGES_TO_SCAN} páginas distribuídas em ${SCAN_INTERVAL_MINUTES} minutos.`,
    [[{ text: "🛒 Abrir Mercado CS2", url: "https://steamcommunity.com/market/search?appid=730" }]]
  );

  cron.schedule(`*/${SCAN_INTERVAL_MINUTES} * * * *`, async () => {
    console.log(`⏰ Agendamento disparado em ${nowBR()}`);
    await scan();
  });

  console.log(`⏰ Agendado para rodar a cada ${SCAN_INTERVAL_MINUTES} minutos`);

  if (RUN_SCAN_ON_START) await scan();
  else console.log("⏳ RUN_SCAN_ON_START=false: aguardando próximo agendamento.");
}

start();
