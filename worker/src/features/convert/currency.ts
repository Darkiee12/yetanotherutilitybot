import { Array as Arr, Data, Effect, HashMap, Option, Order, Schema, String as Str } from "effect";

export const CurrencyCodeSchema = Schema.Literals([
  "USD",
  "EUR",
  "GBP",
  "JPY",
  "VND",
  "CNY",
  "KRW",
  "AUD",
  "CAD",
  "CHF",
  "HKD",
  "SGD",
  "NZD",
  "INR",
  "THB",
  "MYR",
  "IDR",
  "PHP",
  "TWD",
  "SEK",
  "NOK",
  "DKK",
  "PLN",
  "CZK",
  "HUF",
  "BRL",
  "MXN",
  "ZAR",
  "TRY",
  "AED",
  "SAR",
  "ILS",
  "RUB",
  "UAH",
  "RON",
  "ISK",
  "ARS",
  "CLP",
  "COP",
  "PEN",
  "EGP",
  "NGN",
  "KES",
  "PKR",
  "BDT",
  "LKR",
  "NPR",
  "KHR",
  "LAK",
  "KWD",
  "QAR",
  "BHD",
  "OMR",
  "JOD",
]);

export type CurrencyCode = typeof CurrencyCodeSchema.Type;

export interface CurrencyDefinition {
  readonly code: CurrencyCode;
  readonly symbol: string;
  readonly name: string;
  readonly minorUnits: number;
  readonly priority: number;
  readonly aliases: ReadonlyArray<string>;
}

const ZERO_MINOR_UNIT_CODES = new Set<CurrencyCode>([
  "JPY",
  "VND",
  "KRW",
  "IDR",
  "HUF",
  "ISK",
  "CLP",
  "KHR",
  "LAK",
]);

const THREE_MINOR_UNIT_CODES = new Set<CurrencyCode>(["KWD", "BHD", "OMR", "JOD"]);

const resolveMinorUnits = (code: CurrencyCode): number => {
  if (ZERO_MINOR_UNIT_CODES.has(code)) {
    return 0;
  }

  if (THREE_MINOR_UNIT_CODES.has(code)) {
    return 3;
  }

  return 2;
};

const currency = (spec: {
  readonly code: CurrencyCode;
  readonly symbol: string;
  readonly name: string;
  readonly priority: number;
  readonly aliases?: ReadonlyArray<string>;
}): CurrencyDefinition => ({
  code: spec.code,
  symbol: spec.symbol,
  name: spec.name,
  minorUnits: resolveMinorUnits(spec.code),
  priority: spec.priority,
  aliases: spec.aliases ?? [],
});

const CURRENCY_LIST: ReadonlyArray<CurrencyDefinition> = [
  currency({
    code: "USD",
    symbol: "$",
    name: "US Dollar",
    priority: 1,
    aliases: ["dollar", "dollars", "us dollar"],
  }),
  currency({
    code: "EUR",
    symbol: "€",
    name: "Euro",
    priority: 2,
    aliases: ["euro", "euros"],
  }),
  currency({
    code: "GBP",
    symbol: "£",
    name: "British Pound",
    priority: 3,
    aliases: ["pound", "sterling", "british pound"],
  }),
  currency({
    code: "JPY",
    symbol: "¥",
    name: "Japanese Yen",
    priority: 4,
    aliases: ["yen", "japanese yen"],
  }),
  currency({
    code: "VND",
    symbol: "₫",
    name: "Vietnamese Dong",
    priority: 5,
    aliases: ["dong", "vietnamese dong"],
  }),
  currency({
    code: "CNY",
    symbol: "¥",
    name: "Chinese Yuan",
    priority: 6,
    aliases: ["yuan", "rmb", "renminbi"],
  }),
  currency({
    code: "KRW",
    symbol: "₩",
    name: "South Korean Won",
    priority: 7,
    aliases: ["won", "korean won"],
  }),
  currency({
    code: "AUD",
    symbol: "A$",
    name: "Australian Dollar",
    priority: 8,
    aliases: ["aussie"],
  }),
  currency({
    code: "CAD",
    symbol: "C$",
    name: "Canadian Dollar",
    priority: 9,
    aliases: ["loonie"],
  }),
  currency({
    code: "CHF",
    symbol: "CHF",
    name: "Swiss Franc",
    priority: 10,
    aliases: ["franc", "swiss franc"],
  }),
  currency({ code: "SGD", symbol: "S$", name: "Singapore Dollar", priority: 11 }),
  currency({ code: "HKD", symbol: "HK$", name: "Hong Kong Dollar", priority: 12 }),
  currency({ code: "NZD", symbol: "NZ$", name: "New Zealand Dollar", priority: 13 }),
  currency({
    code: "INR",
    symbol: "₹",
    name: "Indian Rupee",
    priority: 14,
    aliases: ["rupee", "rupees"],
  }),
  currency({ code: "THB", symbol: "฿", name: "Thai Baht", priority: 15, aliases: ["baht"] }),
  currency({
    code: "MYR",
    symbol: "RM",
    name: "Malaysian Ringgit",
    priority: 16,
    aliases: ["ringgit"],
  }),
  currency({
    code: "IDR",
    symbol: "Rp",
    name: "Indonesian Rupiah",
    priority: 17,
    aliases: ["rupiah"],
  }),
  currency({
    code: "PHP",
    symbol: "₱",
    name: "Philippine Peso",
    priority: 18,
    aliases: ["peso"],
  }),
  currency({ code: "TWD", symbol: "NT$", name: "New Taiwan Dollar", priority: 19 }),
  currency({ code: "SEK", symbol: "kr", name: "Swedish Krona", priority: 20 }),
  currency({ code: "NOK", symbol: "kr", name: "Norwegian Krone", priority: 21 }),
  currency({ code: "DKK", symbol: "kr", name: "Danish Krone", priority: 22 }),
  currency({ code: "PLN", symbol: "zł", name: "Polish Zloty", priority: 23, aliases: ["zloty"] }),
  currency({ code: "CZK", symbol: "Kč", name: "Czech Koruna", priority: 24 }),
  currency({ code: "HUF", symbol: "Ft", name: "Hungarian Forint", priority: 25 }),
  currency({ code: "BRL", symbol: "R$", name: "Brazilian Real", priority: 26 }),
  currency({ code: "MXN", symbol: "Mex$", name: "Mexican Peso", priority: 27 }),
  currency({ code: "ZAR", symbol: "R", name: "South African Rand", priority: 28 }),
  currency({ code: "TRY", symbol: "₺", name: "Turkish Lira", priority: 29, aliases: ["lira"] }),
  currency({ code: "AED", symbol: "د.إ", name: "UAE Dirham", priority: 30, aliases: ["dirham"] }),
  currency({ code: "SAR", symbol: "﷼", name: "Saudi Riyal", priority: 31, aliases: ["riyal"] }),
  currency({ code: "ILS", symbol: "₪", name: "Israeli New Shekel", priority: 32 }),
  currency({ code: "RUB", symbol: "₽", name: "Russian Ruble", priority: 33, aliases: ["ruble"] }),
  currency({ code: "UAH", symbol: "₴", name: "Ukrainian Hryvnia", priority: 34 }),
  currency({ code: "RON", symbol: "lei", name: "Romanian Leu", priority: 35 }),
  currency({ code: "ISK", symbol: "kr", name: "Icelandic Krona", priority: 36 }),
  currency({ code: "ARS", symbol: "$", name: "Argentine Peso", priority: 37 }),
  currency({ code: "CLP", symbol: "$", name: "Chilean Peso", priority: 38 }),
  currency({ code: "COP", symbol: "$", name: "Colombian Peso", priority: 39 }),
  currency({ code: "PEN", symbol: "S/", name: "Peruvian Sol", priority: 40 }),
  currency({ code: "EGP", symbol: "E£", name: "Egyptian Pound", priority: 41 }),
  currency({ code: "NGN", symbol: "₦", name: "Nigerian Naira", priority: 42 }),
  currency({ code: "KES", symbol: "KSh", name: "Kenyan Shilling", priority: 43 }),
  currency({ code: "PKR", symbol: "₨", name: "Pakistani Rupee", priority: 44 }),
  currency({ code: "BDT", symbol: "৳", name: "Bangladeshi Taka", priority: 45 }),
  currency({ code: "LKR", symbol: "Rs", name: "Sri Lankan Rupee", priority: 46 }),
  currency({ code: "NPR", symbol: "Rs", name: "Nepalese Rupee", priority: 47 }),
  currency({ code: "KHR", symbol: "៛", name: "Cambodian Riel", priority: 48 }),
  currency({ code: "LAK", symbol: "₭", name: "Lao Kip", priority: 49 }),
  currency({ code: "KWD", symbol: "KD", name: "Kuwaiti Dinar", priority: 50 }),
  currency({ code: "QAR", symbol: "QR", name: "Qatari Riyal", priority: 51 }),
  currency({ code: "BHD", symbol: "BD", name: "Bahraini Dinar", priority: 52 }),
  currency({ code: "OMR", symbol: "OMR", name: "Omani Rial", priority: 53 }),
  currency({ code: "JOD", symbol: "JD", name: "Jordanian Dinar", priority: 54 }),
];

const BY_EXACT_CODE = HashMap.fromIterable<string, CurrencyDefinition>(
  Arr.map(CURRENCY_LIST, (c) => [c.code, c] as const),
);

const BY_LOWER_TOKEN = HashMap.fromIterable<string, CurrencyDefinition>(
  Arr.flatMap(CURRENCY_LIST, (c) => [
    [c.code.toLowerCase(), c] as const,
    [c.name.toLowerCase(), c] as const,
    ...Arr.map(c.aliases, (alias) => [alias.toLowerCase(), c] as const),
  ]),
);

const lookup = (token: string): Option.Option<CurrencyDefinition> => {
  const trimmed = Str.trim(token);

  if (trimmed.length === 0) {
    return Option.none();
  }

  return HashMap.get(BY_EXACT_CODE, trimmed.toUpperCase()).pipe(
    Option.orElse(() => HashMap.get(BY_LOWER_TOKEN, trimmed.toLowerCase())),
  );
};

const compatibleTargets = (from: CurrencyDefinition): ReadonlyArray<CurrencyDefinition> =>
  Arr.filter(CURRENCY_LIST, (candidate) => candidate.code !== from.code);

const matchesQuery = (item: CurrencyDefinition, queryLower: string): boolean => {
  if (queryLower.length === 0) {
    return true;
  }

  return (
    item.code.toLowerCase().includes(queryLower) ||
    item.name.toLowerCase().includes(queryLower) ||
    "currency".includes(queryLower) ||
    Arr.some(item.aliases, (alias) => alias.toLowerCase().includes(queryLower))
  );
};

const scoreCurrency = (item: CurrencyDefinition, queryLower: string): number => {
  const codeLower = item.code.toLowerCase();

  if (codeLower === queryLower) {
    return item.priority;
  }

  if (codeLower.startsWith(queryLower)) {
    return 1_000 + item.priority;
  }

  if (item.name.toLowerCase().startsWith(queryLower)) {
    return 2_000 + item.priority;
  }

  return 3_000 + item.priority;
};

const orderByScore = (queryLower: string): Order.Order<CurrencyDefinition> =>
  Order.mapInput(Order.Number, (item: CurrencyDefinition) => scoreCurrency(item, queryLower));

const search = (query: string): ReadonlyArray<CurrencyDefinition> => {
  const queryLower = Str.trim(query).toLowerCase();
  const matched = Arr.filter(CURRENCY_LIST, (item) => matchesQuery(item, queryLower));

  return Arr.sort(matched, orderByScore(queryLower));
};

const FrankfurterRateSchema = Schema.Struct({
  date: Schema.String,
  base: Schema.String,
  quote: Schema.String,
  rate: Schema.Finite,
});

export type FrankfurterRate = typeof FrankfurterRateSchema.Type;

export class CurrencyFetchError extends Data.TaggedError("CurrencyFetchError")<{
  readonly reason: string;
}> {}

export interface CurrencyConversionResult {
  readonly input: number;
  readonly output: number;
  readonly rate: number;
  readonly date: string;
  readonly from: CurrencyDefinition;
  readonly to: CurrencyDefinition;
}

export type CurrencyRateFetcher = (
  from: CurrencyCode,
  to: CurrencyCode,
) => Effect.Effect<FrankfurterRate, CurrencyFetchError>;

const FRANKFURTER_BASE_URL = "https://api.frankfurter.dev/v2/rate";
const CURRENCY_CACHE_NAME = "yaub-convert-currency-v2";
const CACHE_TTL_SECONDS = 3600;
const ISOLATE_CACHE_TTL_MS = 3_600_000;

interface IsolateRateEntry {
  readonly rate: FrankfurterRate;
  readonly expiresAtMs: number;
}

const ISOLATE_RATE_CACHE = new Map<string, IsolateRateEntry>();

const rateCacheKey = (from: CurrencyCode, to: CurrencyCode): string => `${from}->${to}`;

const seedCachedRate = (from: CurrencyCode, to: CurrencyCode, rate: FrankfurterRate): void => {
  const expiresAtMs = Date.now() + ISOLATE_CACHE_TTL_MS;

  ISOLATE_RATE_CACHE.set(rateCacheKey(from, to), { rate, expiresAtMs });

  if (rate.rate > 0 && Number.isFinite(rate.rate)) {
    ISOLATE_RATE_CACHE.set(rateCacheKey(to, from), {
      rate: {
        date: rate.date,
        base: to,
        quote: from,
        rate: 1 / rate.rate,
      },
      expiresAtMs,
    });
  }
};

const getCachedRate = (from: CurrencyCode, to: CurrencyCode): Option.Option<FrankfurterRate> => {
  if (from === to) {
    return Option.some({
      date: new Date().toISOString().slice(0, 10),
      base: from,
      quote: to,
      rate: 1,
    });
  }

  const entry = ISOLATE_RATE_CACHE.get(rateCacheKey(from, to));

  if (entry === undefined || entry.expiresAtMs <= Date.now()) {
    return Option.none();
  }

  return Option.some(entry.rate);
};

const clearCachedRates = (): void => {
  ISOLATE_RATE_CACHE.clear();
};

const openRateCache = (): Effect.Effect<Option.Option<Cache>> =>
  Effect.tryPromise({
    try: async () => {
      if ("caches" in globalThis) {
        return Option.some(await globalThis.caches.open(CURRENCY_CACHE_NAME));
      }

      return Option.none<Cache>();
    },
    catch: () => new CurrencyFetchError({ reason: "Cache unavailable" }),
  }).pipe(Effect.orElseSucceed(() => Option.none<Cache>()));

const fetchFromFrankfurter: CurrencyRateFetcher = (from, to) =>
  Effect.gen(function* () {
    const url = `${FRANKFURTER_BASE_URL}/${from.toLowerCase()}/${to.toLowerCase()}`;
    const cacheKey = new Request(url, { method: "GET" });
    const cacheOpt = yield* openRateCache();

    const cachedOpt = yield* Option.match(cacheOpt, {
      onNone: () => Effect.succeed(Option.none<Response>()),
      onSome: (cache) =>
        Effect.tryPromise({
          try: async () => Option.fromNullishOr(await cache.match(cacheKey)),
          catch: () => new CurrencyFetchError({ reason: "Cache lookup failed" }),
        }).pipe(Effect.orElseSucceed(() => Option.none<Response>())),
    });

    const response = yield* Option.match(cachedOpt, {
      onSome: (hit) => Effect.succeed(hit),
      onNone: () =>
        Effect.tryPromise({
          try: () =>
            fetch(url, {
              headers: {
                Accept: "application/json",
                "User-Agent": "yetanotherutilitybot/1.0",
              },
            }),
          catch: (cause) =>
            new CurrencyFetchError({
              reason: cause instanceof Error ? cause.message : "Network request failed",
            }),
        }),
    });

    if (!response.ok) {
      return yield* new CurrencyFetchError({
        reason: `Frankfurter API returned HTTP ${response.status}`,
      });
    }

    const body: unknown = yield* Effect.tryPromise({
      try: () => response.clone().json(),
      catch: () => new CurrencyFetchError({ reason: "Invalid JSON from Frankfurter API" }),
    });

    const parsed = yield* Schema.decodeUnknownEffect(FrankfurterRateSchema)(body).pipe(
      Effect.mapError(
        () => new CurrencyFetchError({ reason: "Unexpected Frankfurter response schema" }),
      ),
    );

    if (Option.isNone(cachedOpt) && Option.isSome(cacheOpt)) {
      const toCache = new Response(JSON.stringify(parsed), {
        headers: {
          "Content-Type": "application/json",
          "Cache-Control": `public, max-age=${CACHE_TTL_SECONDS}`,
        },
      });

      yield* Effect.tryPromise({
        try: () => cacheOpt.value.put(cacheKey, toCache),
        catch: () => new CurrencyFetchError({ reason: "Cache write failed" }),
      }).pipe(Effect.ignore);
    }

    seedCachedRate(from, to, parsed);

    return parsed;
  });

const convert = (
  value: number,
  from: CurrencyDefinition,
  to: CurrencyDefinition,
  rateFetcher: CurrencyRateFetcher = fetchFromFrankfurter,
): Effect.Effect<CurrencyConversionResult, CurrencyFetchError> => {
  if (from.code === to.code) {
    return Effect.succeed({
      input: value,
      output: value,
      rate: 1,
      date: new Date().toISOString().slice(0, 10),
      from,
      to,
    });
  }

  return rateFetcher(from.code, to.code).pipe(
    Effect.map((rateData) => ({
      input: value,
      output: value * rateData.rate,
      rate: rateData.rate,
      date: rateData.date,
      from,
      to,
    })),
  );
};

export const CurrencyCatalog = {
  all: CURRENCY_LIST,
  lookup,
  compatibleTargets,
  matchesQuery,
  scoreCurrency,
  orderByScore,
  search,
} as const;

export const CurrencyConverter = {
  convert,
  fetchFromFrankfurter,
  getCachedRate,
  seedCachedRate,
  clearCachedRates,
} as const;
