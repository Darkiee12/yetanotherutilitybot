import { describe, expect, test } from "bun:test";
import { Effect, Match, Schema } from "effect";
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
import { ConvertConstants } from "@/commands/convert/constants";
import { ConversionOutcome, ConvertEngine } from "@/commands/convert/engine";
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

describe("ConvertEngine conversions", () => {
  test("converts across the full SI distance ladder and Imperial/astronomical units", () => {
    expect(expectSuccess(1, "Qm -> qm").output).toBeCloseTo(1e60, -50);
    expect(expectSuccess(5, "km -> mi").output).toBeCloseTo(3.106855961, 6);
    expect(expectSuccess(1, "in -> cm").output).toBeCloseTo(2.54, 10);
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

  test("supports flexible pair separators and rejects cross-dimension pairs", () => {
    expect(expectSuccess(10, "km to m").output).toBeCloseTo(10_000, 10);
    expect(expectSuccess(10, "km m").output).toBeCloseTo(10_000, 10);

    const incompatible = ConvertEngine.convert(10, "kg -> km");

    expect(ConversionOutcome.$is("IncompatibleDimensions")(incompatible)).toBe(true);
  });
});

describe("ConvertEngine autocomplete", () => {
  test("returns 25 default pairs on empty input", () => {
    const choices = ConvertEngine.suggest("");

    expect(choices.length).toBe(25);
    expect(choices[0]?.value).toBe("km -> mi");
  });

  test("suggests compatible targets for single-unit and two-sided queries", () => {
    const single = ConvertEngine.suggest("angstrom");

    expect(single.length).toBeGreaterThan(0);
    expect(single.every((c) => c.value.startsWith("A -> "))).toBe(true);

    const twoSided = ConvertEngine.suggest("kcal -> j");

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

  test("respects ephemeral default false and explicit true", async () => {
    const publicResp = await Effect.runPromise(
      ConvertFeature.handle({
        env: FAKE_ENV,
        interaction: makeSlashInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.Number, value: 10 },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "km -> mi" },
        ]),
      }),
    );

    const ephemeralResp = await Effect.runPromise(
      ConvertFeature.handle({
        env: FAKE_ENV,
        interaction: makeSlashInteraction([
          { name: "value", type: ApplicationCommandOptionType.enums.Number, value: 10 },
          { name: "unit", type: ApplicationCommandOptionType.enums.String, value: "km -> mi" },
          { name: "ephemeral", type: ApplicationCommandOptionType.enums.Boolean, value: true },
        ]),
      }),
    );

    const extractFlags = (resp: FeatureResponse) =>
      FeatureResponse.$match(resp, {
        Json: ({ body }) =>
          Match.value(body).pipe(
            Match.when(
              { type: InteractionCallbackType.enums.ChannelMessageWithSource },
              (msg) => msg.data.flags,
            ),
            Match.orElse(() => undefined),
          ),
        Multipart: () => undefined,
        Deferred: () => undefined,
      });

    const publicFlags = extractFlags(publicResp);
    const ephemeralFlags = extractFlags(ephemeralResp);

    expect(publicFlags?.has("Ephemeral") ?? false).toBe(false);
    expect(ephemeralFlags?.has("Ephemeral") ?? false).toBe(true);
  });
});
