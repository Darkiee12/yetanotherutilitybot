import { describe, expect, test } from "bun:test";
import { InteractionDispatcher } from "conducord";
import { Effect, Layer, Match, Option, Schema } from "effect";
import { ApplicationId } from "effecord/model/application";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  CommandId,
  InteractionCallbackType,
  InteractionId,
  InteractionToken,
  InteractionType,
} from "effecord/model/interaction";
import type {
  ApplicationCommandAutocompleteInteraction,
  ApplicationCommandInteraction,
  ApplicationCommandInteractionDataOption,
  Interaction,
} from "effecord/model/interaction";
import type { CreateInteractionResponseBody } from "effecord/rest";
import type { WorkerEnv } from "@/env";
import { ConvertConstants } from "@/features/convert/constants";
import { CurrencyConverter, CurrencyFetchError } from "@/features/convert/currency";
import type { CurrencyRateFetcher } from "@/features/convert/currency";
import { CompoundTargetCatalog, DisplayFormatter } from "@/features/convert/display-policy";
import {
  ExpressionAutocomplete,
  ExpressionEvaluator,
  ExpressionLexer,
  ExpressionOutcome,
  LexOutcome,
} from "@/features/convert/expression";
import { yaubApp } from "@/index";
import { ConvertDeps, YaubEnv } from "@/services";
import type { ConvertDepsService } from "@/services";

const FAKE_ENV: WorkerEnv = {
  DISCORD_PUBLIC_KEY: "00".repeat(32),
  DISCORD_BOT_TOKEN: "test-token",
  DISCORD_APPLICATION_ID: "100000000000000000",
  ANCHOR_TOKEN_SECRET: "test-secret",
  GIST_LOCK: {
    idFromName: () => ({ toString: () => "id" }),
    get: () => ({ fetch: () => Promise.resolve(new Response("ok")) }),
  },
};

const DISABLED_ENV: WorkerEnv = {
  ...FAKE_ENV,
  CONVERT_EXPRESSION_ENABLED: "false",
};

const makeSubcommandInteraction = (
  subcommand: string,
  options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
): ApplicationCommandInteraction => ({
  id: Schema.decodeSync(InteractionId)("1001"),
  applicationId: Schema.decodeSync(ApplicationId)("100000000000000000"),
  type: InteractionType.enums.ApplicationCommand,
  token: Schema.decodeSync(InteractionToken)("test-token"),
  version: 1,
  data: {
    id: Schema.decodeSync(CommandId)("2001"),
    name: ConvertConstants.COMMAND_NAME,
    type: ApplicationCommandType.enums.ChatInput,
    options: [
      {
        name: subcommand,
        type: ApplicationCommandOptionType.enums.SubCommand,
        options,
      },
    ],
  },
});

const makeAutocompleteInteraction = (
  subcommand: string,
  optionName: string,
  focusedValue: string,
): ApplicationCommandAutocompleteInteraction => ({
  id: Schema.decodeSync(InteractionId)("1002"),
  applicationId: Schema.decodeSync(ApplicationId)("100000000000000000"),
  type: InteractionType.enums.ApplicationCommandAutocomplete,
  token: Schema.decodeSync(InteractionToken)("test-token"),
  version: 1,
  data: {
    id: Schema.decodeSync(CommandId)("2002"),
    name: ConvertConstants.COMMAND_NAME,
    type: ApplicationCommandType.enums.ChatInput,
    options: [
      {
        name: subcommand,
        type: ApplicationCommandOptionType.enums.SubCommand,
        options: [
          {
            name: optionName,
            type: ApplicationCommandOptionType.enums.String,
            value: focusedValue,
            focused: true,
          },
        ],
      },
    ],
  },
});

const dispatcher = InteractionDispatcher.make(yaubApp.registry, {
  defaultAllowedMentions: yaubApp.defaultAllowedMentions,
});

const dispatchInteraction = (
  interaction: Interaction,
  env: WorkerEnv = FAKE_ENV,
  deps?: ConvertDepsService,
) => {
  const baseLayer = Layer.succeed(YaubEnv, { env });

  const layer =
    deps === undefined ? baseLayer : Layer.merge(baseLayer, Layer.succeed(ConvertDeps, deps));

  return dispatcher.dispatch(interaction).pipe(Effect.provide(layer));
};

const extractMessage = (body: CreateInteractionResponseBody) =>
  Match.value(body).pipe(
    Match.when({ type: InteractionCallbackType.enums.ChannelMessageWithSource }, (msg) =>
      Option.some(msg.data),
    ),
    Match.orElse(() => Option.none()),
  );

const extractChoices = (body: CreateInteractionResponseBody) =>
  Match.value(body).pipe(
    Match.when(
      { type: InteractionCallbackType.enums.ApplicationCommandAutocompleteResult },
      (res) => Option.some(res.data.choices),
    ),
    Match.orElse(() => Option.none()),
  );

const expectSuccess = async (query: string, rateFetcher?: CurrencyRateFetcher) => {
  const outcome = await Effect.runPromise(ExpressionEvaluator.evaluate(query, rateFetcher));

  return ExpressionOutcome.$match(outcome, {
    Failure: ({ error }) => {
      throw new Error(`Expected success for "${query}", got ${error._tag}`);
    },
    Success: ({ data }) => data,
  });
};

const expectFailureTag = async (query: string, rateFetcher?: CurrencyRateFetcher) => {
  const outcome = await Effect.runPromise(ExpressionEvaluator.evaluate(query, rateFetcher));

  return ExpressionOutcome.$match(outcome, {
    Success: ({ data }) => {
      throw new Error(`Expected failure for "${query}", got ${data.equation}`);
    },
    Failure: ({ error }) => error._tag,
  });
};

describe("ExpressionLexer", () => {
  test("distinguishes strict 3-digit thousands commas from 1-2 digit decimal commas", () => {
    expect(Option.getOrUndefined(ExpressionLexer.parseLexedNumber("1,000"))).toBe(1000);
    expect(Option.getOrUndefined(ExpressionLexer.parseLexedNumber("1,000,000.50"))).toBe(
      1_000_000.5,
    );
    expect(Option.getOrUndefined(ExpressionLexer.parseLexedNumber("12,5"))).toBe(12.5);
    expect(Option.getOrUndefined(ExpressionLexer.parseLexedNumber("12,55"))).toBe(12.55);
    expect(Option.isNone(ExpressionLexer.parseLexedNumber("1,23"))).toBe(false);
    expect(Option.isNone(ExpressionLexer.parseLexedNumber("1,2345"))).toBe(true);
  });

  test("enforces deterministic input length and token bounds", () => {
    const tooLong = "1 cm ".repeat(20);
    const longRes = ExpressionLexer.lex(tooLong);

    expect(
      LexOutcome.$match(longRes, {
        Ok: () => "Ok",
        Err: ({ error }) => error._tag,
      }),
    ).toBe("InputTooLong");

    const manyTokens = "1 m + 1 m + 1 m + 1 m + 1 m + 1 m";
    const tokRes = ExpressionLexer.lex(manyTokens);

    expect(
      LexOutcome.$match(tokRes, {
        Ok: () => "Ok",
        Err: ({ error }) => error._tag,
      }),
    ).toBe("TooManyTokens");
  });
});

describe("DisplayFormatter & DisplayPolicy", () => {
  test("formats mixed-radix ladders with carry-over clamping and signed zero normalization", () => {
    const ftIn = Option.getOrThrow(CompoundTargetCatalog.lookup("ft in"));

    expect(DisplayFormatter.formatMixedRadix(1.778, ftIn)).toBe("5 ft 10 in");
    expect(DisplayFormatter.formatMixedRadix(1.8287, ftIn)).toBe("6 ft 0 in");
    expect(DisplayFormatter.formatMixedRadix(-1.778, ftIn)).toBe("-5 ft 10 in");
    expect(DisplayFormatter.formatMixedRadix(-0, ftIn)).toBe("0 ft");

    const hms = Option.getOrThrow(CompoundTargetCatalog.lookup("h m s"));

    expect(DisplayFormatter.formatMixedRadix(5_430, hms)).toBe("1 h 30 m 30 s");
  });

  test("preserves tiny non-zero currency amounts via sig-fig fallback", () => {
    expect(DisplayFormatter.formatFixedMinorUnits(0.00042, 2)).toBe("0.00042");
    expect(DisplayFormatter.formatFixedMinorUnits(1234.5, 2)).toBe("1,234.50");
    expect(DisplayFormatter.formatFixedMinorUnits(2_540_000, 0)).toBe("2,540,000");
  });
});

describe("ExpressionEvaluator", () => {
  test("evaluates compound measurements, prime shorthand, subtraction, and in disambiguation", async () => {
    const height = await expectSuccess("5'10\" -> cm");

    expect(height.equation).toBe("5 ft 10 in = 177.8 cm");

    const negHeight = await expectSuccess("-5'10\" -> cm");

    expect(negHeight.equation).toBe("-5 ft 10 in = -177.8 cm");

    const inAsUnit = await expectSuccess("5 ft 10 in to cm");

    expect(inAsUnit.equation).toBe("5 ft 10 in = 177.8 cm");

    const inAsSep = await expectSuccess("100 cm in ft");

    expect(inAsSep.outputDisplay).toBe("3.28084 ft");

    const doubleIn = await expectSuccess("5 ft in in");

    expect(doubleIn.equation).toBe("5 ft = 60 in");

    const bareInch = await expectSuccess("10 in -> cm");

    expect(bareInch.equation).toBe("10 in = 25.4 cm");

    const inchPlusFoot = await expectSuccess("6 in + 1 ft -> in");

    expect(inchPlusFoot.equation).toBe("6 in 1 ft = 18 in");

    const tripleIn = await expectSuccess("5 ft 10 in in cm");

    expect(tripleIn.equation).toBe("5 ft 10 in = 177.8 cm");

    const diff = await expectSuccess("10 ft - 6 in -> ft");

    expect(diff.equation).toBe("10 ft - 6 in = 9.5 ft");

    const duration = await expectSuccess("2h 30m -> min");

    expect(duration.equation).toBe("2 h 30 min = 150 min");

    const weight = await expectSuccess("8 lb 4 oz -> kg");

    expect(weight.outputDisplay).toBe("3.74214 kg");

    const euroComma = await expectSuccess("12,5 km -> m");

    expect(euroComma.equation).toBe("12.5 km = 12,500 m");
  });

  test("evaluates mixed-radix compound targets and non-linear formula lines", async () => {
    const toFtIn = await expectSuccess("178 cm -> ft in");

    expect(toFtIn.equation).toBe("178 cm = 5 ft 10.1 in");

    const toHms = await expectSuccess("5430 s -> h m s");

    expect(toHms.equation).toBe("5,430 s = 1 h 30 m 30 s");

    const temp = await expectSuccess("100°F -> °C");

    expect(temp.outputDisplay).toBe("37.7778 °C");
    expect(Option.getOrUndefined(temp.rateLine)).toBe("Formula: °C = (°F − 32) × 5/9");

    const fuel = await expectSuccess("30 mpg -> L/100km");

    expect(Option.getOrUndefined(fuel.rateLine)).toBe("Formula: L/100km = 235.214583 ÷ mpg (US)");
    expect(Option.isSome(fuel.alternateLine)).toBe(true);
    expect(Option.getOrUndefined(fuel.alternateLine)).toContain("UK Imperial");
  });

  test("defaults bare imperial units to US Customary with side-aware UK alternates", async () => {
    const galToL = await expectSuccess("10 gal -> L");

    expect(galToL.equation).toBe("10 gal (US) = 37.8541 L");
    expect(Option.getOrUndefined(galToL.alternateLine)).toBe(
      "-# UK Imperial (Imperial Gallon): 45.4609 L",
    );

    const lToGal = await expectSuccess("10 L -> gal");

    expect(Option.getOrUndefined(lToGal.alternateLine)).toContain("UK Imperial (Imperial Gallon):");

    const explicitUk = await expectSuccess("10 gal_uk -> L");

    expect(Option.isNone(explicitUk.alternateLine)).toBe(true);
  });

  test("formats live currency with AutoInvertSubUnit and ISO 4217 minor units", async () => {
    const vndToUsdFetcher: CurrencyRateFetcher = (from, to) =>
      Effect.succeed({
        date: "2026-12-15",
        base: from,
        quote: to,
        rate: from === "VND" ? 1 / 25_400 : 25_400,
      });

    const vndToUsd = await expectSuccess("500,000 VND -> USD", vndToUsdFetcher);

    expect(vndToUsd.equation).toBe("500,000 VND = 19.69 USD");
    expect(Option.getOrUndefined(vndToUsd.rateLine)).toBe("1 USD = 25,400 VND");

    const usdToEurFetcher: CurrencyRateFetcher = (from, to) =>
      Effect.succeed({
        date: "2026-12-15",
        base: from,
        quote: to,
        rate: 0.92,
      });

    const usdToEur = await expectSuccess("$100 -> EUR", usdToEurFetcher);

    expect(usdToEur.equation).toBe("100.00 USD = 92.00 EUR");
    expect(Option.getOrUndefined(usdToEur.rateLine)).toBe("1 USD = 0.92 EUR");
  });

  test("rejects non-linear compounds, too many terms, and incompatible dimensions", async () => {
    expect(await expectFailureTag("20°C + 10°C -> °F")).toBe("NonLinearCompound");
    expect(await expectFailureTag("1 m 2 m 3 m 4 m 5 m -> km")).toBe("TooManyTerms");
    expect(await expectFailureTag("10 km -> kg")).toBe("IncompatibleDimensions");
    expect(await expectFailureTag("$100 -> km")).toBe("IncompatibleDimensions");
    expect(
      await expectFailureTag("$100 -> EUR", () =>
        Effect.fail(new CurrencyFetchError({ reason: "down" })),
      ),
    ).toBe("CurrencyRateUnavailable");
  });
});

describe("ExpressionAutocomplete", () => {
  test("returns live computed previews with zero network I/O and respects Discord limits", () => {
    const empty = ExpressionAutocomplete.suggest("");

    expect(empty.length).toBeGreaterThan(0);
    expect(empty.length).toBeLessThanOrEqual(25);

    const complete = ExpressionAutocomplete.suggest("5'10\" -> cm");

    expect(complete[0]?.name).toBe("5 ft 10 in = 177.8 cm");
    expect(complete[0]?.value).toBe("5 ft 10 in -> cm");

    const openQty = ExpressionAutocomplete.suggest("178 cm");

    expect(openQty.some((c) => c.name === "178 cm = 5 ft 10.1 in")).toBe(true);
    expect(openQty.every((c) => c.name.length <= 100 && c.value.length <= 100)).toBe(true);

    CurrencyConverter.clearCachedRates();

    const coldFx = ExpressionAutocomplete.suggest("$100 -> VND");

    expect(coldFx[0]?.name).toContain("fetch live rate");

    CurrencyConverter.seedCachedRate("USD", "VND", {
      date: "2026-12-15",
      base: "USD",
      quote: "VND",
      rate: 25_400,
    });

    const warmFx = ExpressionAutocomplete.suggest("$100 -> VND");

    expect(warmFx[0]?.name).toBe("100.00 USD = 2,540,000 VND");
    CurrencyConverter.clearCachedRates();
  });
});

describe("/convert unit & /convert expression router integration", () => {
  test("handles /convert unit, /convert expression, autocomplete, and feature kill-switch", async () => {
    const unitResp = await Effect.runPromise(
      dispatchInteraction(
        makeSubcommandInteraction(ConvertConstants.SUBCOMMAND_UNIT, [
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "7" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "cm -> mm" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(unitResp)).embeds?.[0]?.title).toBe("7 cm = 70 mm");

    const exprResp = await Effect.runPromise(
      dispatchInteraction(
        makeSubcommandInteraction(ConvertConstants.SUBCOMMAND_EXPRESSION, [
          {
            name: "query",
            type: ApplicationCommandOptionType.enums.String,
            value: "5'10\" -> cm",
          },
          { name: "ephemeral", type: ApplicationCommandOptionType.enums.Boolean, value: true },
        ]),
      ),
    );

    const exprMsg = Option.getOrThrow(extractMessage(exprResp));

    expect(exprMsg.flags?.has("Ephemeral") ?? false).toBe(true);
    expect(exprMsg.embeds?.[0]?.title).toBe("5 ft 10 in = 177.8 cm");

    const acResp = await Effect.runPromise(
      dispatchInteraction(
        makeAutocompleteInteraction(
          ConvertConstants.SUBCOMMAND_EXPRESSION,
          "query",
          "178 cm -> ft in",
        ),
      ),
    );

    const acChoices = Option.getOrThrow(extractChoices(acResp));

    expect(acChoices[0]?.name).toBe("178 cm = 5 ft 10.1 in");

    const disabledResp = await Effect.runPromise(
      dispatchInteraction(
        makeSubcommandInteraction(ConvertConstants.SUBCOMMAND_EXPRESSION, [
          {
            name: "query",
            type: ApplicationCommandOptionType.enums.String,
            value: "5'10\" -> cm",
          },
        ]),
        DISABLED_ENV,
      ),
    );

    const disabledMsg = Option.getOrThrow(extractMessage(disabledResp));

    expect(disabledMsg.flags?.has("Ephemeral") ?? false).toBe(true);
    expect(disabledMsg.embeds?.[0]?.title).toBe("Expression Mode Disabled");

    const disabledAc = await Effect.runPromise(
      dispatchInteraction(
        makeAutocompleteInteraction(ConvertConstants.SUBCOMMAND_EXPRESSION, "query", "178 cm"),
        DISABLED_ENV,
      ),
    );

    expect(Option.getOrThrow(extractChoices(disabledAc))).toEqual([]);
  });
});
