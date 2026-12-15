import { describe, expect, test } from "bun:test";
import { InteractionDispatcher, WorkerHandler } from "conducord";
import { Context, DateTime, Effect, Layer, Match, Option, Schema } from "effect";
import { fastInteractionCodec } from "effecord/interactions/fast";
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
import { ConvertAutocomplete } from "@/features/convert/autocomplete";
import { ConvertConstants } from "@/features/convert/constants";
import { CurrencyFetchError } from "@/features/convert/currency";
import type { CurrencyRateFetcher } from "@/features/convert/currency";
import { ConversionOutcome, ConvertEngine } from "@/features/convert/engine";
import { NumberFormatter } from "@/features/convert/format";
import { PairParser, PairQuery } from "@/features/convert/parser";
import type { WorkerEnv } from "@/env";
import { ConvertDeps, type ConvertDepsService, YaubEnv } from "@/services";
import { DiscordConstants } from "@/shared/constants";
import { yaubApp } from "@/index";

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

const makeIndexInteraction = (
  options: ReadonlyArray<ApplicationCommandInteractionDataOption>,
): ApplicationCommandInteraction => ({
  id: Schema.decodeSync(InteractionId)("1"),
  applicationId: Schema.decodeSync(ApplicationId)("2"),
  type: InteractionType.enums.ApplicationCommand,
  token: Schema.decodeSync(InteractionToken)("tok"),
  version: 1,
  data: {
    id: Schema.decodeSync(CommandId)("3"),
    name: ConvertConstants.COMMAND_NAME,
    type: ApplicationCommandType.enums.ChatInput,
    options: [
      {
        name: ConvertConstants.SUBCOMMAND_INDEX,
        type: ApplicationCommandOptionType.enums.SubCommand,
        options,
      },
    ],
  },
});

const makeHelpInteraction = (category?: string): ApplicationCommandInteraction => ({
  id: Schema.decodeSync(InteractionId)("1"),
  applicationId: Schema.decodeSync(ApplicationId)("2"),
  type: InteractionType.enums.ApplicationCommand,
  token: Schema.decodeSync(InteractionToken)("tok"),
  version: 1,
  data: {
    id: Schema.decodeSync(CommandId)("3"),
    name: ConvertConstants.COMMAND_NAME,
    type: ApplicationCommandType.enums.ChatInput,
    options: [
      {
        name: ConvertConstants.SUBCOMMAND_HELP,
        type: ApplicationCommandOptionType.enums.SubCommand,
        options:
          category === undefined
            ? []
            : [
                {
                  name: ConvertConstants.OPTION_CATEGORY,
                  type: ApplicationCommandOptionType.enums.String,
                  value: category,
                },
              ],
      },
    ],
  },
});

const makeAutocompleteInteraction = (
  subcommand: string,
  optionName: string,
  query: string,
): ApplicationCommandAutocompleteInteraction => ({
  id: Schema.decodeSync(InteractionId)("1"),
  applicationId: Schema.decodeSync(ApplicationId)("2"),
  type: InteractionType.enums.ApplicationCommandAutocomplete,
  token: Schema.decodeSync(InteractionToken)("tok"),
  version: 1,
  data: {
    id: Schema.decodeSync(CommandId)("3"),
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
            value: query,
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

const dispatchConvert = (interaction: Interaction, deps?: ConvertDepsService) => {
  const baseLayer = Layer.succeed(YaubEnv, { env: FAKE_ENV });
  const layer = deps ? Layer.merge(baseLayer, Layer.succeed(ConvertDeps, deps)) : baseLayer;

  return dispatcher.dispatch(interaction).pipe(Effect.provide(layer));
};

const extractMessage = (body: CreateInteractionResponseBody) =>
  Match.value(body).pipe(
    Match.when({ type: InteractionCallbackType.enums.ChannelMessageWithSource }, (msg) =>
      Option.some(msg.data),
    ),
    Match.orElse(() => Option.none()),
  );

const expectSuccess = (value: number, pair: string) =>
  ConversionOutcome.$match(ConvertEngine.convert(value, pair), {
    Success: (result) => result,
    InvalidSyntax: ({ raw }) => {
      throw new Error(`Unexpected InvalidSyntax: ${raw}`);
    },
    UnknownUnit: ({ token }) => {
      throw new Error(`Unexpected UnknownUnit: ${token}`);
    },
    IncompatibleDimensions: ({ from, to }) => {
      throw new Error(`Unexpected IncompatibleDimensions: ${from.code} -> ${to.code}`);
    },
    InvalidValue: ({ input, from, to }) => {
      throw new Error(`Unexpected InvalidValue: ${input} (${from.code} -> ${to.code})`);
    },
    InvalidValueType: ({ raw }) => {
      throw new Error(`Unexpected InvalidValueType: ${raw}`);
    },
  });

describe("PairParser", () => {
  test("parses empty, single, arrow, to-word, and space queries", () => {
    expect(PairQuery.$is("Empty")(PairParser.parse("   "))).toBe(true);
    expect(PairParser.parse("km")).toEqual(PairQuery.Single({ left: "km" }));
    expect(PairParser.parse("km -> mi")).toEqual(PairQuery.Pair({ left: "km", right: "mi" }));
    expect(PairParser.parse("km to mi")).toEqual(PairQuery.Pair({ left: "km", right: "mi" }));
    expect(PairParser.parse("km mi")).toEqual(PairQuery.Pair({ left: "km", right: "mi" }));
  });
});

describe("NumberFormatter", () => {
  test("formats scientific notation with middle dot and Unicode superscripts", () => {
    expect(NumberFormatter.format(0)).toBe("0");
    expect(NumberFormatter.format(70)).toBe("70");
    expect(NumberFormatter.format(1e60)).toBe("1 · 10⁶⁰");
    expect(NumberFormatter.format(2.54e-8)).toBe("2.54 · 10⁻⁸");
  });

  test("formats clean equations like 7 cm = 70 mm", () => {
    const result = expectSuccess(7, "cm -> mm");

    expect(
      NumberFormatter.formatEquation(result.input, result.output, result.from, result.to),
    ).toBe("7 cm = 70 mm");
    expect(NumberFormatter.formatUnitLegend(result.from, result.to)).toBe(
      "-# cm: Centimeter (SI) · mm: Millimeter (SI)",
    );

    const angstrom = expectSuccess(10, "A -> nm");

    expect(NumberFormatter.formatUnitLegend(angstrom.from, angstrom.to)).toBe(
      "-# Å: Angstrom (Scientific) · nm: Nanometer (SI)",
    );
  });
});

describe("ConvertEngine conversions", () => {
  test("converts across the full SI distance ladder and Imperial/astronomical units", () => {
    expect(expectSuccess(1, "Qm -> qm").output).toBeCloseTo(1e60, -50);
    expect(expectSuccess(5, "km -> mi").output).toBeCloseTo(3.106855961, 6);
    expect(expectSuccess(1, "in -> cm").output).toBeCloseTo(2.54, 10);
    expect(expectSuccess(1, "in -> km").output).toBeCloseTo(2.54e-5, 10);
    expect(expectSuccess(10, "A -> nm").output).toBeCloseTo(1, 10);
    expect(expectSuccess(1, "ly -> km").output).toBeCloseTo(9_460_730_472_580.8, 1);
  });

  test("converts speed, area, volume, mass, temperature, and energy accurately", () => {
    expect(expectSuccess(1, "kn -> km_h").output).toBeCloseTo(1.852, 6);
    expect(expectSuccess(1, "ac -> m2").output).toBeCloseTo(4_046.8564224, 5);
    expect(expectSuccess(1, "yd2 -> m2").output).toBeCloseTo(0.83612736, 8);
    expect(expectSuccess(1, "dm3 -> L").output).toBeCloseTo(1, 10);
    expect(expectSuccess(1, "m3 -> L").output).toBeCloseTo(1_000, 8);
    expect(expectSuccess(1, "L -> fl_oz_us").output).toBeCloseTo(33.8140227, 5);
    expect(expectSuccess(1, "kg -> lb").output).toBeCloseTo(2.2046226218, 6);
    expect(expectSuccess(0, "C -> F").output).toBeCloseTo(32, 10);
    expect(expectSuccess(-40, "C -> F").output).toBeCloseTo(-40, 10);
    expect(expectSuccess(100, "C -> K").output).toBeCloseTo(373.15, 10);
    expect(expectSuccess(1, "kcal -> J").output).toBeCloseTo(4_184, 10);
    expect(expectSuccess(1, "cal -> J").output).toBeCloseTo(4.184, 10);
    expect(expectSuccess(1, "kWh -> MJ").output).toBeCloseTo(3.6, 10);
  });

  test("converts data storage (bit, nibble, SI decimal, IEC binary) and bandwidth accurately", () => {
    expect(expectSuccess(1, "B -> bit").output).toBeCloseTo(8, 10);
    expect(expectSuccess(1, "B -> nibble").output).toBeCloseTo(2, 10);
    expect(expectSuccess(1, "nibble -> bit").output).toBeCloseTo(4, 10);
    expect(expectSuccess(1, "KiB -> B").output).toBeCloseTo(1024, 10);
    expect(expectSuccess(1, "MiB -> KiB").output).toBeCloseTo(1024, 10);
    expect(expectSuccess(1, "MiB -> MB").output).toBeCloseTo(1.048576, 10);
    expect(expectSuccess(1, "MB -> MiB").output).toBeCloseTo(1_000_000 / 1_048_576, 10);
    expect(expectSuccess(1, "GB -> GiB").output).toBeCloseTo(1e9 / 1024 ** 3, 8);
    expect(expectSuccess(1, "ZB -> GB").output).toBeCloseTo(1e12, 1);
    expect(expectSuccess(1, "ZiB -> GiB").output).toBeCloseTo(1024 ** 4, 1);
    expect(expectSuccess(1, "MBps -> Mbps").output).toBeCloseTo(8, 10);
    expect(expectSuccess(100, "Mbps -> MBps").output).toBeCloseTo(12.5, 10);
    expect(expectSuccess(1, "Gbps -> GBps").output).toBeCloseTo(0.125, 10);
    expect(expectSuccess(1, "MiBps -> Mbps").output).toBeCloseTo((1024 * 1024 * 8) / 1e6, 8);
  });

  test("converts time, angle, angular velocity, pressure, power, force, torque, sound, resolution, CSS, and electricity", () => {
    expect(expectSuccess(1, "h -> s").output).toBeCloseTo(3600, 10);
    expect(expectSuccess(1, "millennium -> yr").output).toBeCloseTo(1000, 10);
    expect(expectSuccess(1, "s -> ps").output).toBeCloseTo(1e12, 1);
    expect(expectSuccess(180, "deg -> rad").output).toBeCloseTo(Math.PI, 10);
    expect(expectSuccess(90, "deg -> grad").output).toBeCloseTo(100, 10);
    expect(expectSuccess(60, "rpm -> r_s").output).toBeCloseTo(1, 10);
    expect(expectSuccess(1, "r_s -> rad_s").output).toBeCloseTo(2 * Math.PI, 10);
    expect(expectSuccess(1, "atm -> Pa").output).toBeCloseTo(101_325, 10);
    expect(expectSuccess(1, "kW -> W").output).toBeCloseTo(1000, 10);
    expect(expectSuccess(1, "kgf -> N").output).toBeCloseTo(9.80665, 8);
    expect(expectSuccess(1, "Bel -> dB").output).toBeCloseTo(10, 10);
    expect(expectSuccess(1, "Np -> dB").output).toBeCloseTo(8.685889638, 6);
    expect(expectSuccess(96, "dpi -> dot_m").output).toBeCloseTo(96 / 0.0254, 4);
    expect(expectSuccess(2, "rem -> px").output).toBeCloseTo(32, 10);
    expect(expectSuccess(100, "vh -> px").output).toBeCloseTo(1080, 10);
    expect(expectSuccess(1, "Ah -> coul").output).toBeCloseTo(3600, 10);
    expect(expectSuccess(1, "kOhm -> Ohm").output).toBeCloseTo(1000, 10);
  });

  test("converts reciprocal frequency-wavelength and fuel pairs and rejects zero division", () => {
    expect(expectSuccess(100, "MHz -> wl_m").output).toBeCloseTo(2.99792458, 8);
    expect(expectSuccess(10, "L_100km -> km_L").output).toBeCloseTo(10, 10);
    expect(Option.isNone(expectSuccess(100, "MHz -> wl_m").linearFactor)).toBe(true);
    expect(Option.isSome(expectSuccess(1, "wl_m -> wl_cm").linearFactor)).toBe(true);
    expect(ConversionOutcome.$is("InvalidValue")(ConvertEngine.convert(0, "MHz -> wl_m"))).toBe(
      true,
    );
    expect(
      ConversionOutcome.$is("InvalidValue")(ConvertEngine.convert(0, "L_100km -> mpg_us")),
    ).toBe(true);
  });

  test("converts kitchen-sink engineering, fluids, magnetism, light, radiation, and thermal units", () => {
    expect(expectSuccess(1, "g0 -> m_s2").output).toBeCloseTo(9.80665, 8);
    expect(expectSuccess(1, "g_cm3 -> kg_m3").output).toBeCloseTo(1000, 10);
    expect(expectSuccess(1, "m3_s -> L_s").output).toBeCloseTo(1000, 10);
    expect(expectSuccess(1, "T -> G").output).toBeCloseTo(10_000, 10);
    expect(expectSuccess(1, "H -> mH").output).toBeCloseTo(1000, 10);
    expect(expectSuccess(1, "sb -> nit").output).toBeCloseTo(10_000, 10);
    expect(expectSuccess(1, "ph -> lx").output).toBeCloseTo(10_000, 10);
    expect(expectSuccess(1, "Sv -> rem_rad").output).toBeCloseTo(100, 10);
    expect(expectSuccess(1, "Ci -> Bq").output).toBeCloseTo(3.7e10, 1);
    expect(expectSuccess(1, "cal_scmC -> W_mK").output).toBeCloseTo(418.4, 8);
  });

  test("rejects meaningless cross-dimension pairs like angstrom to celsius", () => {
    const incompatible = ConvertEngine.convert(10, "A -> C");

    expect(ConversionOutcome.$is("IncompatibleDimensions")(incompatible)).toBe(true);
    expect(Option.isSome(expectSuccess(1, "in -> km").linearFactor)).toBe(true);
    expect(Option.isNone(expectSuccess(0, "C -> F").linearFactor)).toBe(true);
  });

  test("parses finite decimal numbers and rejects non-numeric strings", () => {
    expect(Option.getOrThrow(ConvertEngine.parseFiniteNumber("42"))).toBe(42);
    expect(Option.getOrThrow(ConvertEngine.parseFiniteNumber("1_000.5"))).toBe(1000.5);
    expect(Option.getOrThrow(ConvertEngine.parseFiniteNumber("2.5e-4"))).toBe(2.5e-4);
    expect(Option.isNone(ConvertEngine.parseFiniteNumber("0xFF"))).toBe(true);
    expect(Option.isNone(ConvertEngine.parseFiniteNumber("14:30"))).toBe(true);
    expect(Option.isNone(ConvertEngine.parseFiniteNumber("Infinity"))).toBe(true);
    expect(Option.isNone(ConvertEngine.parseFiniteNumber("abc"))).toBe(true);
  });
});

describe("ConvertAutocomplete", () => {
  test("returns 25 default pairs on empty input including all five domains", () => {
    const choices = ConvertAutocomplete.suggest("");

    expect(choices.length).toBe(25);
    expect(choices[0]?.value).toBe("km -> mi");
    expect(choices.some((c) => c.value === "USD -> VND")).toBe(true);
    expect(choices.some((c) => c.value === "hex -> dec")).toBe(true);
    expect(choices.some((c) => c.value === "ICT -> EST")).toBe(true);
    expect(choices.some((c) => c.value === "chex -> int")).toBe(true);
    expect(choices.some((c) => c.value === "alg -> trig_deg")).toBe(true);
  });

  test("suggests only compatible targets within each domain without cross-domain mixing", () => {
    const single = ConvertAutocomplete.suggest("angstrom");

    expect(single.length).toBeGreaterThan(0);
    expect(single.every((c) => c.value.startsWith("A -> "))).toBe(true);
    expect(single.some((c) => c.value.endsWith("-> C"))).toBe(false);

    const twoSided = ConvertAutocomplete.suggest("kcal -> j");

    expect(twoSided.length).toBeGreaterThan(0);
    expect(twoSided.some((c) => c.value === "kcal -> J")).toBe(true);
    expect(twoSided.some((c) => c.value === "kcal -> kJ")).toBe(true);
    expect(twoSided.every((c) => !c.value.endsWith("-> kcal"))).toBe(true);

    const currencySuggestions = ConvertAutocomplete.suggest("usd -> vn");

    expect(currencySuggestions.some((c) => c.value === "USD -> VND")).toBe(true);
    expect(currencySuggestions.every((c) => !c.value.endsWith("-> km"))).toBe(true);

    const baseSuggestions = ConvertAutocomplete.suggest("hex -> b");

    expect(baseSuggestions.some((c) => c.value === "hex -> bin")).toBe(true);
    expect(baseSuggestions.every((c) => !c.value.endsWith("-> km"))).toBe(true);

    const colorSuggestions = ConvertAutocomplete.suggest("hex -> i");

    expect(colorSuggestions.some((c) => c.value === "chex -> int")).toBe(true);

    const tzSuggestions = ConvertAutocomplete.suggest("ict -> es");

    expect(tzSuggestions.some((c) => c.value === "ICT -> EST")).toBe(true);
    expect(tzSuggestions.every((c) => !c.value.endsWith("-> USD"))).toBe(true);
  });
});

describe("ConvertFeature router integration", () => {
  test("registers /convert with index and help subcommands in botRegistry", () => {
    const names = yaubApp.registry.toApplicationCommands().map((cmd) => cmd.name);

    expect(names).toContain("gist");
    expect(names).toContain("convert");

    const convertDef = yaubApp.registry
      .toApplicationCommands()
      .find((cmd) => cmd.name === "convert");

    const subNames = convertDef?.options?.map((opt) => opt.name) ?? [];

    expect(subNames).toEqual(["expression", "help", "index", "unit"]);
  });

  test("handles autocomplete interactions for /convert index unit and /convert help category", async () => {
    const unitBody = await Effect.runPromise(
      dispatchConvert(makeAutocompleteInteraction("index", "unit", "km -> mi")),
    );

    expect(unitBody.type).toBe(InteractionCallbackType.enums.ApplicationCommandAutocompleteResult);

    const catBody = await Effect.runPromise(
      dispatchConvert(makeAutocompleteInteraction("help", "category", "col")),
    );

    expect(catBody.type).toBe(InteractionCallbackType.enums.ApplicationCommandAutocompleteResult);
  });

  test("formats 7 cm = 70 mm via /convert index and respects ephemeral default false vs explicit true", async () => {
    const publicResp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "7" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "cm -> mm" },
        ]),
      ),
    );

    const ephemeralResp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "7" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "cm -> mm" },
          { name: "ephemeral", type: ApplicationCommandOptionType.enums.Boolean, value: true },
        ]),
      ),
    );

    const publicData = Option.getOrThrow(extractMessage(publicResp));
    const ephemeralData = Option.getOrThrow(extractMessage(ephemeralResp));

    expect(publicData.embeds?.[0]?.title).toBe("7 cm = 70 mm");
    expect(publicData.embeds?.[0]?.description).toBe(
      "1 cm = 10 mm\n-# cm: Centimeter (SI) · mm: Millimeter (SI)",
    );
    expect(publicData.flags?.has("Ephemeral") ?? false).toBe(false);
    expect(ephemeralData.flags?.has("Ephemeral") ?? false).toBe(true);
  });

  test("converts colors across HEX, 24-bit INT, RGB, HSL, HSV, CMYK, and OKLCH with live swatch color", async () => {
    const hexToInt = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "#5865F2" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "hex -> int" },
        ]),
      ),
    );

    const hexToIntData = Option.getOrThrow(extractMessage(hexToInt));

    expect(hexToIntData.embeds?.[0]?.title).toBe("#5865F2 = 5793266");
    expect(hexToIntData.embeds?.[0]?.color).toBe(0x5865f2);
    expect(hexToIntData.embeds?.[0]?.description).toBe(
      "-# HEX: Hex Color (#RRGGBB) · INT: 24-bit Color Integer (Discord)",
    );

    const intToHex = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "5793266" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "int -> hex" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(intToHex)).embeds?.[0]?.title).toBe(
      "5793266 = #5865F2",
    );

    const hexToRgb = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "#5865F2" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "hex -> rgb" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(hexToRgb)).embeds?.[0]?.title).toBe(
      "#5865F2 = rgb(88, 101, 242)",
    );

    const rgbToHsl = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          {
            name: "value",
            type: ApplicationCommandOptionType.enums.String,
            value: "rgb(88, 101, 242)",
          },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "rgb -> hsl" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(rgbToHsl)).embeds?.[0]?.title).toBe(
      "rgb(88, 101, 242) = hsl(235, 86%, 65%)",
    );

    const rgbToCmyk = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "88, 101, 242" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "rgb -> cmyk" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(rgbToCmyk)).embeds?.[0]?.title).toBe(
      "rgb(88, 101, 242) = cmyk(64%, 58%, 0%, 5%)",
    );

    const oklchToHex = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          {
            name: "value",
            type: ApplicationCommandOptionType.enums.String,
            value: "oklch(0.585 0.204 273.5)",
          },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "oklch -> hex" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(oklchToHex)).embeds?.[0]?.title).toContain("= #");
  });

  test("serves /convert help overview and category views always as ephemeral", async () => {
    const overviewResp = await Effect.runPromise(dispatchConvert(makeHelpInteraction()));

    const overviewData = Option.getOrThrow(extractMessage(overviewResp));

    expect(overviewData.flags?.has("Ephemeral") ?? false).toBe(true);
    expect(overviewData.embeds?.[0]?.title).toBe("Supported /convert Categories");
    expect(overviewData.embeds?.[0]?.description).toContain("data_storage");
    expect(overviewData.embeds?.[0]?.description).toContain("oklch");

    const storageResp = await Effect.runPromise(
      dispatchConvert(makeHelpInteraction("data_storage")),
    );

    const storageData = Option.getOrThrow(extractMessage(storageResp));

    expect(storageData.flags?.has("Ephemeral") ?? false).toBe(true);
    expect(storageData.embeds?.[0]?.description).toContain("`nibble`");
    expect(storageData.embeds?.[0]?.description).toContain("`MiB`");
    expect(storageData.embeds?.[0]?.description).toContain("`MB`");

    const colorResp = await Effect.runPromise(dispatchConvert(makeHelpInteraction("colour")));

    const colorData = Option.getOrThrow(extractMessage(colorResp));

    expect(colorData.flags?.has("Ephemeral") ?? false).toBe(true);
    expect(colorData.embeds?.[0]?.title).toBe("Colors (7 formats)");
    expect(colorData.embeds?.[0]?.description).toContain("`oklch`");

    const unknownResp = await Effect.runPromise(
      dispatchConvert(makeHelpInteraction("nonexistent")),
    );

    const unknownData = Option.getOrThrow(extractMessage(unknownResp));

    expect(unknownData.flags?.has("Ephemeral") ?? false).toBe(true);
    expect(unknownData.embeds?.[0]?.title).toBe("Unknown Help Category");
  });

  test("converts live currency with dated -# legend and handles upstream errors", async () => {
    const stubFetcher: CurrencyRateFetcher = (from, to) =>
      Effect.succeed({
        date: "2026-12-08",
        base: from,
        quote: to,
        rate: 25_400,
      });

    const failingFetcher: CurrencyRateFetcher = () =>
      Effect.fail(new CurrencyFetchError({ reason: "upstream timeout" }));

    const okResp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "100" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "USD -> VND" },
        ]),
        { rateFetcher: stubFetcher },
      ),
    );

    const okData = Option.getOrThrow(extractMessage(okResp));

    expect(okData.embeds?.[0]?.title).toBe("100.00 USD = 2,540,000 VND");
    expect(okData.embeds?.[0]?.description).toBe(
      "1 USD = 25,400 VND\n-# USD: US Dollar ($) · VND: Vietnamese Dong (₫) · Rate as of 2026-12-08 (Frankfurter)",
    );

    const failResp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "10" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "USD -> EUR" },
        ]),
        { rateFetcher: failingFetcher },
      ),
    );

    const failData = Option.getOrThrow(extractMessage(failResp));

    expect(failData.embeds?.[0]?.title).toBe("Currency Rate Unavailable");
  });

  test("converts number bases (2-36) with BigInt precision and subscript equations", async () => {
    const hexResp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "0xFF" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "hex -> dec" },
        ]),
      ),
    );

    const hexData = Option.getOrThrow(extractMessage(hexResp));

    expect(hexData.embeds?.[0]?.title).toBe("FF₁₆ = 255₁₀");
    expect(hexData.embeds?.[0]?.description).toBe(
      "-# hex: Hexadecimal (base 16) · dec: Decimal (base 10)",
    );

    const bigResp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          {
            name: "value",
            type: ApplicationCommandOptionType.enums.String,
            value: "18446744073709551616",
          },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "dec -> hex" },
        ]),
      ),
    );

    const bigData = Option.getOrThrow(extractMessage(bigResp));

    expect(bigData.embeds?.[0]?.title).toBe("18446744073709551616₁₀ = 10000000000000000₁₆");

    const b36Resp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "Z" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "b36 -> dec" },
        ]),
      ),
    );

    const b36Data = Option.getOrThrow(extractMessage(b36Resp));

    expect(b36Data.embeds?.[0]?.title).toBe("Z₃₆ = 35₁₀");

    const romanToDec = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "MMXXVI" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "roman -> dec" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(romanToDec)).embeds?.[0]?.title).toBe(
      "MMXXVI = 2026₁₀",
    );

    const decToRoman = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "1994" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "dec -> roman" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(decToRoman)).embeds?.[0]?.title).toBe(
      "1994₁₀ = MCMXCIV",
    );

    const hexToRoman = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "0xFF" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "hex -> roman" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(hexToRoman)).embeds?.[0]?.title).toBe("FF₁₆ = CCLV");
  });

  test("converts timezones with DST, Unix timestamps, Discord timestamps, and PT vs pt disambiguation", async () => {
    const refWinter = Option.getOrThrow(DateTime.make("2026-12-08T07:00:00Z"));

    const ictToEst = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "14:30" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "ICT -> EST" },
        ]),
        { referenceUtc: refWinter },
      ),
    );

    const ictData = Option.getOrThrow(extractMessage(ictToEst));

    expect(ictData.embeds?.[0]?.title).toBe("14:30 ICT = 02:30 EST");
    expect(ictData.embeds?.[0]?.description).toContain("Your local time: <t:");
    expect(ictData.embeds?.[0]?.description).toContain("-# ICT: Indochina Time (UTC+07:00)");

    const summerDst = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          {
            name: "value",
            type: ApplicationCommandOptionType.enums.String,
            value: "2026-07-15 20:00",
          },
          {
            name: "unit",
            type: ApplicationCommandOptionType.enums.String,
            value: "Asia/Ho_Chi_Minh -> America/New_York",
          },
        ]),
        { referenceUtc: refWinter },
      ),
    );

    const summerData = Option.getOrThrow(extractMessage(summerDst));

    expect(summerData.embeds?.[0]?.title).toBe("20:00 Asia/Ho_Chi_Minh = 09:00 America/New_York");
    expect(summerData.embeds?.[0]?.description).toContain("UTC-04:00");

    const unixResp = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          {
            name: "value",
            type: ApplicationCommandOptionType.enums.String,
            value: "<t:1765170000:F>",
          },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "UTC -> ICT" },
        ]),
        { referenceUtc: refWinter },
      ),
    );

    const unixData = Option.getOrThrow(extractMessage(unixResp));

    expect(unixData.embeds?.[0]?.title).toBe("05:00 UTC = 12:00 ICT");

    const ptCss = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "12" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "pt -> px" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(ptCss)).embeds?.[0]?.title).toBe("12 pt = 16 px");

    const ptTz = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "09:00" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "PT -> UTC" },
        ]),
        { referenceUtc: refWinter },
      ),
    );

    expect(Option.getOrThrow(extractMessage(ptTz)).embeds?.[0]?.title).toBe("09:00 PT = 17:00 UTC");
  });

  test("converts complex numbers between algebraic (i/j), trigonometric, polar (@, <, ∠), and Euler forms", async () => {
    const algToTrig = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "1+j" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "alg -> trig" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(algToTrig)).embeds?.[0]?.title).toBe(
      "1 + i = 1.414214(cos 45° + i sin 45°)",
    );

    const algToPolar = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "3+4i" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "alg -> polar" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(algToPolar)).embeds?.[0]?.title).toBe(
      "3 + 4i = 5∠53.1301°",
    );

    const atToAlg = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "5 @ 90" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "polar -> alg" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(atToAlg)).embeds?.[0]?.title).toBe("5∠90° = 5i");

    const ltToAlg = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.String, value: "2 < 180" },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "polar -> alg" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(ltToAlg)).embeds?.[0]?.title).toBe("2∠180° = -2");

    const trigToAlg = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          {
            name: "value",
            type: ApplicationCommandOptionType.enums.String,
            value: "2(cos 60° + j sin 60°)",
          },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "trig -> alg" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(trigToAlg)).embeds?.[0]?.title).toBe(
      "2(cos 60° + i sin 60°) = 1 + 1.732051i",
    );

    const expToAlg = await Effect.runPromise(
      dispatchConvert(
        makeIndexInteraction([
          {
            name: "value",
            type: ApplicationCommandOptionType.enums.String,
            value: "1e^(1.5707963267948966i)",
          },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "exp -> alg" },
        ]),
      ),
    );

    expect(Option.getOrThrow(extractMessage(expToAlg)).embeds?.[0]?.title).toBe(
      "1·e^(1.570796i) = i",
    );

    const complexHelp = await Effect.runPromise(dispatchConvert(makeHelpInteraction("complex")));

    const complexHelpData = Option.getOrThrow(extractMessage(complexHelp));

    expect(complexHelpData.flags?.has("Ephemeral") ?? false).toBe(true);
    expect(complexHelpData.embeds?.[0]?.title).toBe("Complex Numbers (7 forms)");
  });

  test("returns Invalid Value Type when value does not match target domain type", async () => {
    const cases: ReadonlyArray<readonly [string, string]> = [
      ["not-a-number", "km -> mi"],
      ["0xFF", "km -> mi"],
      ["abc", "USD -> VND"],
      ["2", "bin -> dec"],
      ["G", "hex -> dec"],
      ["3.14", "dec -> hex"],
      ["not-a-time", "ICT -> EST"],
      ["25:99", "UTC -> JST"],
      ["#ZZZZZZ", "hex -> int"],
      ["99999999", "int -> hex"],
      ["rgb(300, 0, 0)", "rgb -> hex"],
      ["IIII", "roman -> dec"],
      ["4000", "dec -> roman"],
      ["hello", "alg -> trig"],
      ["5 @ nope", "polar -> alg"],
    ];

    for (const [value, pair] of cases) {
      const resp = await Effect.runPromise(
        dispatchConvert(
          makeIndexInteraction([
            { name: "value", type: ApplicationCommandOptionType.enums.String, value },
            { name: "unit", type: ApplicationCommandOptionType.enums.String, value: pair },
          ]),
        ),
      );

      const data = Option.getOrThrow(extractMessage(resp));

      expect(data.embeds?.[0]?.title).toBe("Invalid Value Type");
      expect(data.flags?.has("Ephemeral") ?? false).toBe(true);
    }
  });

  test("rejects cross-domain pairs with Incompatible Units", async () => {
    const crossDomainPairs: ReadonlyArray<readonly [string, string]> = [
      ["10", "USD -> km"],
      ["FF", "hex -> km"],
      ["14:30", "ICT -> USD"],
      ["1010", "bin -> UTC"],
      ["rgb(1, 2, 3)", "rgb -> USD"],
      ["3+4i", "alg -> km"],
    ];

    for (const [value, pair] of crossDomainPairs) {
      const resp = await Effect.runPromise(
        dispatchConvert(
          makeIndexInteraction([
            { name: "value", type: ApplicationCommandOptionType.enums.String, value },
            { name: "unit", type: ApplicationCommandOptionType.enums.String, value: pair },
          ]),
        ),
      );

      const data = Option.getOrThrow(extractMessage(resp));

      expect(data.embeds?.[0]?.title).toBe("Incompatible Units");
    }
  });
});

const WorkerConvertResponseSchema = Schema.Struct({
  type: Schema.Finite,
  data: Schema.Struct({
    embeds: Schema.optional(
      Schema.Array(
        Schema.Struct({
          title: Schema.optional(Schema.String),
          description: Schema.optional(Schema.String),
        }),
      ),
    ),
    choices: Schema.optional(
      Schema.Array(
        Schema.Struct({
          name: Schema.String,
          value: Schema.String,
        }),
      ),
    ),
  }),
});

const decodeWorkerConvertResponse = Schema.decodeUnknownSync(WorkerConvertResponseSchema);

const bytesToHex = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");

describe("/convert WorkerHandler + fastInteractionCodec integration", () => {
  test("handles signed /convert index slash command and autocomplete over WorkerHandler", async () => {
    const keypair = await crypto.subtle.generateKey({ name: "Ed25519" }, true, ["sign", "verify"]);

    const publicKeyHex = bytesToHex(
      new Uint8Array(await crypto.subtle.exportKey("raw", keypair.publicKey)),
    );

    const env: WorkerEnv = {
      ...FAKE_ENV,
      DISCORD_PUBLIC_KEY: publicKeyHex,
    };

    const worker = WorkerHandler.make(yaubApp, {
      publicKey: (e: WorkerEnv) => e.DISCORD_PUBLIC_KEY,
      codec: fastInteractionCodec,
      requestContext: (_req: Request, e: WorkerEnv) => Context.make(YaubEnv, { env: e }),
    });

    const sendSigned = async (payload: Readonly<Record<string, Schema.Json>>) => {
      const timestamp = "1700000000";
      const body = JSON.stringify(payload);

      const sig = new Uint8Array(
        await crypto.subtle.sign(
          { name: "Ed25519" },
          keypair.privateKey,
          new TextEncoder().encode(`${timestamp}${body}`),
        ),
      );

      const req = new Request("https://worker.test/interactions", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          [DiscordConstants.SIGNATURE_HEADER]: bytesToHex(sig),
          [DiscordConstants.TIMESTAMP_HEADER]: timestamp,
        },
        body,
      });

      const pending: Array<Promise<unknown>> = [];

      const res = await worker.fetch(req, env, {
        waitUntil: (p) => {
          pending.push(p);
        },
      });

      await Promise.all(pending);

      return res;
    };

    const cmdRes = await sendSigned({
      id: "1001",
      application_id: env.DISCORD_APPLICATION_ID,
      type: InteractionType.enums.ApplicationCommand,
      token: "tok-convert-cmd",
      version: 1,
      data: {
        id: "3001",
        name: ConvertConstants.COMMAND_NAME,
        type: ApplicationCommandType.enums.ChatInput,
        options: [
          {
            name: ConvertConstants.SUBCOMMAND_INDEX,
            type: ApplicationCommandOptionType.enums.SubCommand,
            options: [
              { name: "value", type: ApplicationCommandOptionType.enums.String, value: "7" },
              { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "cm -> mm" },
            ],
          },
        ],
      },
    });

    expect(cmdRes.status).toBe(200);
    const cmdJson = decodeWorkerConvertResponse(await cmdRes.json());
    expect(cmdJson.type).toBe(InteractionCallbackType.enums.ChannelMessageWithSource);
    expect(cmdJson.data.embeds?.[0]?.title).toBe("7 cm = 70 mm");
    expect(cmdJson.data.embeds?.[0]?.description).toContain("1 cm = 10 mm");

    const autoRes = await sendSigned({
      id: "1002",
      application_id: env.DISCORD_APPLICATION_ID,
      type: InteractionType.enums.ApplicationCommandAutocomplete,
      token: "tok-convert-auto",
      version: 1,
      data: {
        id: "3001",
        name: ConvertConstants.COMMAND_NAME,
        type: ApplicationCommandType.enums.ChatInput,
        options: [
          {
            name: ConvertConstants.SUBCOMMAND_INDEX,
            type: ApplicationCommandOptionType.enums.SubCommand,
            options: [
              {
                name: "unit",
                type: ApplicationCommandOptionType.enums.String,
                value: "km -> mi",
                focused: true,
              },
            ],
          },
        ],
      },
    });

    expect(autoRes.status).toBe(200);
    const autoJson = decodeWorkerConvertResponse(await autoRes.json());
    expect(autoJson.type).toBe(InteractionCallbackType.enums.ApplicationCommandAutocompleteResult);
    expect(autoJson.data.choices?.some((choice) => choice.value === "km -> mi")).toBe(true);
  });
});
