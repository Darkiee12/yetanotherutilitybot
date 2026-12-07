import { describe, expect, test } from "bun:test";
import { Effect, Match, Option, Schema } from "effect";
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
} from "effecord/model/interaction";
import { ConvertFeature } from "@/commands/convert";
import { ConvertAutocomplete } from "@/commands/convert/autocomplete";
import { ConvertConstants } from "@/commands/convert/constants";
import { ConversionOutcome, ConvertEngine } from "@/commands/convert/engine";
import { NumberFormatter } from "@/commands/convert/format";
import { PairParser, PairQuery } from "@/commands/convert/parser";
import type { WorkerEnv } from "@/env";
import { botRegistry } from "@/index";
import { FeatureResponse } from "@/registry";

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

const makeSlashInteraction = (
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
    options,
  },
});

const makeAutocompleteInteraction = (query: string): ApplicationCommandAutocompleteInteraction => ({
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
        name: ConvertConstants.OPTION_UNIT,
        type: ApplicationCommandOptionType.enums.String,
        value: query,
        focused: true,
      },
    ],
  },
});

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

  test("rejects meaningless cross-dimension pairs like angstrom to celsius", () => {
    const incompatible = ConvertEngine.convert(10, "A -> C");

    expect(ConversionOutcome.$is("IncompatibleDimensions")(incompatible)).toBe(true);
    expect(Option.isSome(expectSuccess(1, "in -> km").linearFactor)).toBe(true);
    expect(Option.isNone(expectSuccess(0, "C -> F").linearFactor)).toBe(true);
  });
});

describe("ConvertAutocomplete", () => {
  test("returns 25 default pairs on empty input", () => {
    const choices = ConvertAutocomplete.suggest("");

    expect(choices.length).toBe(25);
    expect(choices[0]?.value).toBe("km -> mi");
  });

  test("suggests only compatible targets for single-unit and two-sided queries", () => {
    const single = ConvertAutocomplete.suggest("angstrom");

    expect(single.length).toBeGreaterThan(0);
    expect(single.every((c) => c.value.startsWith("A -> "))).toBe(true);
    expect(single.some((c) => c.value.endsWith("-> C"))).toBe(false);

    const twoSided = ConvertAutocomplete.suggest("kcal -> j");

    expect(twoSided.length).toBeGreaterThan(0);
    expect(twoSided.some((c) => c.value === "kcal -> J")).toBe(true);
    expect(twoSided.some((c) => c.value === "kcal -> kJ")).toBe(true);
    expect(twoSided.every((c) => !c.value.endsWith("-> kcal"))).toBe(true);
  });
});

describe("ConvertFeature router integration", () => {
  test("registers /convert alongside /gist in botRegistry", () => {
    const names = botRegistry.allCommandDefinitions.map((cmd) => cmd.name);

    expect(names).toContain("gist");
    expect(names).toContain("convert");
  });

  test("handles autocomplete interactions", async () => {
    const response = await Effect.runPromise(
      ConvertFeature.handle({
        env: FAKE_ENV,
        interaction: makeAutocompleteInteraction("km -> mi"),
      }),
    );

    const body = FeatureResponse.$match(response, {
      Json: (j) => j.body,
      Multipart: () => {
        throw new Error("Unexpected Multipart response");
      },
      Deferred: () => {
        throw new Error("Unexpected Deferred response");
      },
    });

    expect(body.type).toBe(InteractionCallbackType.enums.ApplicationCommandAutocompleteResult);
  });

  test("formats 7 cm = 70 mm and respects ephemeral default false vs explicit true", async () => {
    const publicResp = await Effect.runPromise(
      ConvertFeature.handle({
        env: FAKE_ENV,
        interaction: makeSlashInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.Number, value: 7 },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "cm -> mm" },
        ]),
      }),
    );

    const ephemeralResp = await Effect.runPromise(
      ConvertFeature.handle({
        env: FAKE_ENV,
        interaction: makeSlashInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.Number, value: 7 },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "cm -> mm" },
          { name: "ephemeral", type: ApplicationCommandOptionType.enums.Boolean, value: true },
        ]),
      }),
    );

    const extractMessage = (resp: FeatureResponse) =>
      FeatureResponse.$match(resp, {
        Json: ({ body }) =>
          Match.value(body).pipe(
            Match.when({ type: InteractionCallbackType.enums.ChannelMessageWithSource }, (msg) =>
              Option.some(msg.data),
            ),
            Match.orElse(() => Option.none()),
          ),
        Multipart: () => Option.none(),
        Deferred: () => Option.none(),
      });

    const publicData = Option.getOrThrow(extractMessage(publicResp));
    const ephemeralData = Option.getOrThrow(extractMessage(ephemeralResp));

    expect(publicData.embeds?.[0]?.title).toBe("7 cm = 70 mm");
    expect(publicData.embeds?.[0]?.description).toBe(
      "1 cm = 10 mm\n-# cm: Centimeter (SI) · mm: Millimeter (SI)",
    );
    expect(publicData.flags?.has("Ephemeral") ?? false).toBe(false);
    expect(ephemeralData.flags?.has("Ephemeral") ?? false).toBe(true);
  });
});
