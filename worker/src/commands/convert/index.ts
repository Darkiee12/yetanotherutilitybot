import { DateTime, Effect, Match, Option, String as Str } from "effect";
import { EmbedBuilder } from "effecord/builders";
import {
  getBoolOption,
  getFocusedOption,
  getStringOption,
  getSubcommand,
  InteractionResponse,
} from "effecord/interactions";
import { ApplicationIntegrationType } from "effecord/model/application";
import {
  ApplicationCommandOptionType,
  ApplicationCommandType,
  InteractionContextType,
  InteractionType,
} from "effecord/model/interaction";
import type {
  ApplicationCommandAutocompleteInteraction,
  ApplicationCommandInteraction,
} from "effecord/model/interaction";
import type { CreateApplicationCommandBody } from "effecord/rest";
import { FeatureResponse } from "@/registry";
import type { CommandScope, FeatureDispatchContext, FeatureModule } from "@/registry";
import { ConvertAutocomplete } from "./autocomplete";
import { BaseCatalog, BaseConversionOutcome, BaseConverter } from "./base";
import { ColorCatalog, ColorConversionOutcome, ColorConverter } from "./color";
import { ComplexCatalog, ComplexConversionOutcome, ComplexConverter } from "./complex";
import { ConvertConstants } from "./constants";
import { CurrencyCatalog, CurrencyConverter } from "./currency";
import type { CurrencyRateFetcher } from "./currency";
import { ConversionOutcome, ConvertEngine } from "./engine";
import { NumberFormatter } from "./format";
import { ConvertHelp } from "./help";
import { PairParser, PairQuery } from "./parser";
import { TimeZoneCatalog, TimeZoneConversionOutcome, TimeZoneConverter } from "./timezone";
import { Units } from "./units";

export interface ConvertDeps {
  readonly rateFetcher?: CurrencyRateFetcher;
  readonly referenceUtc?: DateTime.Utc;
}

const CONVERT_COMMAND_SCOPE: CommandScope = {
  integrationTypes: [
    ApplicationIntegrationType.enums.GuildInstall,
    ApplicationIntegrationType.enums.UserInstall,
  ],
  contexts: [
    InteractionContextType.enums.Guild,
    InteractionContextType.enums.BotDm,
    InteractionContextType.enums.PrivateChannel,
  ],
};

const CONVERT_COMMAND_DEFINITION: CreateApplicationCommandBody = {
  name: ConvertConstants.COMMAND_NAME,
  type: ApplicationCommandType.enums.ChatInput,
  description: "Convert units, currencies, number bases (2-36), timezones, and colors",
  integrationTypes: CONVERT_COMMAND_SCOPE.integrationTypes,
  contexts: CONVERT_COMMAND_SCOPE.contexts,
  options: [
    {
      name: ConvertConstants.SUBCOMMAND_INDEX,
      type: ApplicationCommandOptionType.enums.SubCommand,
      description:
        "Convert a value between compatible units, currencies, bases, timezones, or colors",
      options: [
        {
          name: ConvertConstants.OPTION_VALUE,
          type: ApplicationCommandOptionType.enums.String,
          description: "Value to convert (number, base digits, time/timestamp, or color)",
          required: true,
        },
        {
          name: ConvertConstants.OPTION_UNIT,
          type: ApplicationCommandOptionType.enums.String,
          description: "Conversion pair (e.g. MiB -> MB, USD -> VND, hex -> int, ICT -> EST)",
          required: true,
          autocomplete: true,
        },
        {
          name: ConvertConstants.OPTION_EPHEMERAL,
          type: ApplicationCommandOptionType.enums.Boolean,
          description: "Only show the result to you (default: false)",
          required: false,
        },
      ],
    },
    {
      name: ConvertConstants.SUBCOMMAND_HELP,
      type: ApplicationCommandOptionType.enums.SubCommand,
      description: "List all supported units, currencies, bases, timezones, and colors (ephemeral)",
      options: [
        {
          name: ConvertConstants.OPTION_CATEGORY,
          type: ApplicationCommandOptionType.enums.String,
          description:
            "Optional category to inspect (e.g. data_storage, color, currency, timezone)",
          required: false,
          autocomplete: true,
        },
      ],
    },
  ],
};

const buildErrorResponse = (title: string, description: string): FeatureResponse =>
  FeatureResponse.Json({
    body: InteractionResponse.ephemeral({
      embeds: [
        EmbedBuilder.make({
          title,
          description,
          color: ConvertConstants.EMBED_COLOR_ERROR,
        }),
      ],
      allowedMentions: { parse: [] },
    }),
  });

const buildSuccessResponse = (
  title: string,
  description: string,
  isEphemeral: boolean,
  embedColor: number = ConvertConstants.EMBED_COLOR_SUCCESS,
): FeatureResponse => {
  const embed = EmbedBuilder.make({
    title,
    description,
    color: embedColor,
  });

  return FeatureResponse.Json({
    body: isEphemeral
      ? InteractionResponse.ephemeral({ embeds: [embed], allowedMentions: { parse: [] } })
      : InteractionResponse.reply({ embeds: [embed], allowedMentions: { parse: [] } }),
  });
};

const dispatchAutocomplete = (
  interaction: ApplicationCommandAutocompleteInteraction,
): Effect.Effect<FeatureResponse> => {
  const focusedOpt = getFocusedOption(interaction.data);

  const choices = Option.match(focusedOpt, {
    onNone: () => ConvertAutocomplete.defaultChoices(),
    onSome: (opt) => {
      const query = String(opt.value);

      if (opt.name === ConvertConstants.OPTION_CATEGORY) {
        return ConvertHelp.suggestCategories(query);
      }

      if (opt.name === ConvertConstants.OPTION_UNIT) {
        return ConvertAutocomplete.suggest(query);
      }

      return [];
    },
  });

  return Effect.succeed(
    FeatureResponse.Json({
      body: InteractionResponse.autocomplete(choices),
    }),
  );
};

interface TokenDescriptor {
  readonly name: string;
  readonly domain: string;
}

const describeToken = (token: string): Option.Option<TokenDescriptor> =>
  CurrencyCatalog.lookup(token).pipe(
    Option.map((c) => ({ name: c.name, domain: "currency" })),
    Option.orElse(() =>
      ColorCatalog.lookup(token).pipe(Option.map((c) => ({ name: c.name, domain: "color" }))),
    ),
    Option.orElse(() =>
      ComplexCatalog.lookup(token).pipe(
        Option.map((c) => ({ name: c.name, domain: "complex number" })),
      ),
    ),
    Option.orElse(() =>
      BaseCatalog.lookup(token).pipe(Option.map((b) => ({ name: b.name, domain: "number base" }))),
    ),
    Option.orElse(() =>
      Units.lookup(token).pipe(Option.map((u) => ({ name: u.name, domain: u.dimension }))),
    ),
    Option.orElse(() =>
      TimeZoneCatalog.lookup(token).pipe(Option.map((z) => ({ name: z.name, domain: "timezone" }))),
    ),
  );

const renderUnitOutcome = (outcome: ConversionOutcome, isEphemeral: boolean): FeatureResponse =>
  ConversionOutcome.$match(outcome, {
    InvalidSyntax: ({ raw }) =>
      buildErrorResponse(
        "Invalid Conversion Format",
        `Could not parse \`${raw.slice(0, 80)}\`. Use \`from -> to\` (for example \`km -> mi\`, \`USD -> VND\`, \`hex -> int\`, \`hex -> dec\`, or \`ICT -> EST\`).`,
      ),
    UnknownUnit: ({ token }) =>
      buildErrorResponse(
        "Unknown Unit",
        `Unrecognized unit \`${token.slice(0, 40)}\`. Pick a pair from autocomplete or run \`/convert help\`.`,
      ),
    IncompatibleDimensions: ({ from, to }) =>
      buildErrorResponse(
        "Incompatible Units",
        `Cannot convert **${from.name}** (${from.dimension}) to **${to.name}** (${to.dimension}).`,
      ),
    InvalidValue: ({ input, from, to }) =>
      buildErrorResponse(
        "Invalid Input Value",
        `Cannot convert \`${NumberFormatter.format(input)}\` from **${from.name}** to **${to.name}** (division by zero or non-finite result).`,
      ),
    InvalidValueType: ({ raw, expected }) =>
      buildErrorResponse(
        "Invalid Value Type",
        `\`${raw.slice(0, 60)}\` is not a valid value. Expected ${expected}.`,
      ),
    Success: ({ input, output, from, to, linearFactor }) => {
      const equation = NumberFormatter.formatEquation(input, output, from, to);
      const legend = NumberFormatter.formatUnitLegend(from, to);

      const description = Option.match(linearFactor, {
        onNone: () => legend,
        onSome: (factor) =>
          `1 ${from.symbol} = ${NumberFormatter.format(factor)} ${to.symbol}\n${legend}`,
      });

      return buildSuccessResponse(equation, description, isEphemeral);
    },
  });

const dispatchPair = (
  rawValue: string,
  left: string,
  right: string,
  isEphemeral: boolean,
  rateFetcher: CurrencyRateFetcher,
  referenceUtc: DateTime.Utc,
): Effect.Effect<FeatureResponse> => {
  const leftCurrency = CurrencyCatalog.lookup(left);
  const rightCurrency = CurrencyCatalog.lookup(right);

  if (Option.isSome(leftCurrency) && Option.isSome(rightCurrency)) {
    const parsedNumber = ConvertEngine.parseFiniteNumber(rawValue);

    if (Option.isNone(parsedNumber)) {
      return Effect.succeed(
        buildErrorResponse(
          "Invalid Value Type",
          `\`${rawValue.slice(0, 60)}\` is not a valid number for **${leftCurrency.value.name} -> ${rightCurrency.value.name}**. Expected a finite decimal number (e.g. \`100\`, \`19.99\`).`,
        ),
      );
    }

    return CurrencyConverter.convert(
      parsedNumber.value,
      leftCurrency.value,
      rightCurrency.value,
      rateFetcher,
    ).pipe(
      Effect.map((result) => {
        const title = NumberFormatter.formatCurrencyEquation(
          result.input,
          result.output,
          result.from,
          result.to,
        );

        const legend = NumberFormatter.formatCurrencyLegend(result.from, result.to, result.date);

        const factorLine = `1 ${result.from.code} = ${NumberFormatter.format(result.rate)} ${result.to.code}`;

        return buildSuccessResponse(title, `${factorLine}\n${legend}`, isEphemeral);
      }),
      Effect.catchTag("CurrencyFetchError", ({ reason }) =>
        Effect.succeed(
          buildErrorResponse(
            "Currency Rate Unavailable",
            `Could not fetch live exchange rate: ${reason}.`,
          ),
        ),
      ),
    );
  }

  const leftColor = ColorCatalog.lookup(left);
  const rightColor = ColorCatalog.lookup(right);

  if (Option.isSome(leftColor) && Option.isSome(rightColor)) {
    const outcome = ColorConverter.convert(rawValue, leftColor.value, rightColor.value);

    return Effect.succeed(
      ColorConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw, from }) =>
          buildErrorResponse(
            "Invalid Value Type",
            `\`${raw.slice(0, 60)}\` is not a valid **${from.name}** value. Examples: \`#5865F2\`, \`5793266\`, \`rgb(88, 101, 242)\`, \`hsl(235, 86%, 65%)\`, \`cmyk(64%, 58%, 0%, 5%)\`, \`oklch(0.585 0.204 273.5)\`.`,
          ),
        Success: ({ inputFormatted, outputFormatted, rgbInt, from, to }) =>
          buildSuccessResponse(
            ColorConverter.formatEquation(inputFormatted, outputFormatted),
            ColorConverter.formatLegend(from, to),
            isEphemeral,
            rgbInt,
          ),
      }),
    );
  }

  const leftComplex = ComplexCatalog.lookup(left);
  const rightComplex = ComplexCatalog.lookup(right);

  if (Option.isSome(leftComplex) && Option.isSome(rightComplex)) {
    const outcome = ComplexConverter.convert(rawValue, leftComplex.value, rightComplex.value);

    return Effect.succeed(
      ComplexConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw, from }) =>
          buildErrorResponse(
            "Invalid Value Type",
            `\`${raw.slice(0, 60)}\` is not a valid **${from.name}** value. Use \`3+4i\` / \`3+4j\`, \`5 @ 45\`, \`5 < 45\`, \`5∠45°\`, \`5(cos 45° + i sin 45°)\`, or \`5e^(0.785i)\`.`,
          ),
        Success: ({ inputFormatted, outputFormatted, from, to }) =>
          buildSuccessResponse(
            ComplexConverter.formatEquation(inputFormatted, outputFormatted),
            ComplexConverter.formatLegend(from, to),
            isEphemeral,
          ),
      }),
    );
  }

  const leftBase = BaseCatalog.lookup(left);
  const rightBase = BaseCatalog.lookup(right);

  if (Option.isSome(leftBase) && Option.isSome(rightBase)) {
    const outcome = BaseConverter.convert(rawValue, leftBase.value, rightBase.value);

    return Effect.succeed(
      BaseConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw, from, to }) =>
          buildErrorResponse(
            "Invalid Value Type",
            `\`${raw.slice(0, 60)}\` is not valid for **${from.name} -> ${to.name}**. Use valid digits for ${from.name} (Roman numerals support 1-3999).`,
          ),
        Success: ({ inputFormatted, outputFormatted, from, to }) =>
          buildSuccessResponse(
            BaseConverter.formatEquation(inputFormatted, outputFormatted, from, to),
            BaseConverter.formatLegend(from, to),
            isEphemeral,
          ),
      }),
    );
  }

  const leftUnit = Units.lookup(left);
  const rightUnit = Units.lookup(right);
  const leftTz = TimeZoneCatalog.lookup(left);
  const rightTz = TimeZoneCatalog.lookup(right);

  const bothUnits = Option.isSome(leftUnit) && Option.isSome(rightUnit);
  const bothTz = Option.isSome(leftTz) && Option.isSome(rightTz);

  const preferTz =
    bothTz &&
    (!bothUnits || leftTz.value.code === Str.trim(left) || rightTz.value.code === Str.trim(right));

  if (preferTz) {
    const outcome = TimeZoneConverter.convert(rawValue, leftTz.value, rightTz.value, referenceUtc);

    return Effect.succeed(
      TimeZoneConversionOutcome.$match(outcome, {
        InvalidValueType: ({ raw }) =>
          buildErrorResponse(
            "Invalid Value Type",
            `\`${raw.slice(0, 60)}\` is not a valid time or timestamp. Use \`now\`, \`14:30\`, \`9:30pm\`, \`2026-12-08 14:30\`, Unix seconds/ms, or \`<t:unix>\`.`,
          ),
        Success: ({ fromZoned, toZoned, from, to }) =>
          buildSuccessResponse(
            TimeZoneConverter.formatEquation(fromZoned, toZoned, from, to),
            TimeZoneConverter.formatDescription(fromZoned, toZoned, from, to),
            isEphemeral,
          ),
      }),
    );
  }

  if (bothUnits) {
    const parsedNumber = ConvertEngine.parseFiniteNumber(rawValue);

    if (Option.isNone(parsedNumber)) {
      return Effect.succeed(
        buildErrorResponse(
          "Invalid Value Type",
          `\`${rawValue.slice(0, 60)}\` is not a valid number for **${leftUnit.value.name} -> ${rightUnit.value.name}**. Expected a finite decimal number (e.g. \`42\`, \`3.14\`, \`1.5e-3\`).`,
        ),
      );
    }

    const outcome = Option.match(Units.sameDimension(leftUnit.value, rightUnit.value), {
      onNone: () =>
        ConversionOutcome.IncompatibleDimensions({ from: leftUnit.value, to: rightUnit.value }),
      onSome: (pair) => ConvertEngine.convertPair(parsedNumber.value, pair),
    });

    return Effect.succeed(renderUnitOutcome(outcome, isEphemeral));
  }

  const leftDesc = describeToken(left);
  const rightDesc = describeToken(right);

  if (Option.isSome(leftDesc) && Option.isSome(rightDesc)) {
    return Effect.succeed(
      buildErrorResponse(
        "Incompatible Units",
        `Cannot convert **${leftDesc.value.name}** (${leftDesc.value.domain}) to **${rightDesc.value.name}** (${rightDesc.value.domain}).`,
      ),
    );
  }

  const missingToken = Option.isNone(leftDesc) ? left : right;

  return Effect.succeed(
    renderUnitOutcome(ConversionOutcome.UnknownUnit({ token: missingToken }), isEphemeral),
  );
};

const dispatchConversion = (
  rawValue: string,
  rawPair: string,
  isEphemeral: boolean,
  rateFetcher: CurrencyRateFetcher,
  referenceUtc: DateTime.Utc,
): Effect.Effect<FeatureResponse> =>
  PairQuery.$match(PairParser.parse(rawPair), {
    Empty: () =>
      Effect.succeed(
        renderUnitOutcome(ConversionOutcome.InvalidSyntax({ raw: rawPair }), isEphemeral),
      ),
    Single: () =>
      Effect.succeed(
        renderUnitOutcome(ConversionOutcome.InvalidSyntax({ raw: rawPair }), isEphemeral),
      ),
    Pair: ({ left, right }) => {
      if (left.length === 0 || right.length === 0) {
        return Effect.succeed(
          renderUnitOutcome(ConversionOutcome.InvalidSyntax({ raw: rawPair }), isEphemeral),
        );
      }

      return dispatchPair(rawValue, left, right, isEphemeral, rateFetcher, referenceUtc);
    },
  });

const dispatchSlashCommand = (
  interaction: ApplicationCommandInteraction,
  deps: ConvertDeps,
): Effect.Effect<FeatureResponse> => {
  if (interaction.data.type !== ApplicationCommandType.enums.ChatInput) {
    return Effect.succeed(
      buildErrorResponse("Unsupported Command", "Use `/convert index` or `/convert help`."),
    );
  }

  const subcommandOpt = getSubcommand(interaction.data);

  if (Option.isNone(subcommandOpt)) {
    return Effect.succeed(
      buildErrorResponse(
        "Missing Subcommand",
        "Use `/convert index <value> <unit>` or `/convert help`.",
      ),
    );
  }

  const subcommand = subcommandOpt.value;

  if (subcommand.name === ConvertConstants.SUBCOMMAND_HELP) {
    const categoryOpt = getStringOption(subcommand.options, ConvertConstants.OPTION_CATEGORY);
    const help = ConvertHelp.render(categoryOpt);

    return Effect.succeed(
      help.isError
        ? buildErrorResponse(help.title, help.description)
        : buildSuccessResponse(help.title, help.description, true),
    );
  }

  if (subcommand.name !== ConvertConstants.SUBCOMMAND_INDEX) {
    return Effect.succeed(
      buildErrorResponse(
        "Unknown Subcommand",
        `Unsupported subcommand \`${subcommand.name}\`. Use \`/convert index\` or \`/convert help\`.`,
      ),
    );
  }

  const valueOpt = getStringOption(subcommand.options, ConvertConstants.OPTION_VALUE);
  const unitOpt = getStringOption(subcommand.options, ConvertConstants.OPTION_UNIT);

  const isEphemeral = Option.getOrElse(
    getBoolOption(subcommand.options, ConvertConstants.OPTION_EPHEMERAL),
    () => false,
  );

  if (Option.isNone(valueOpt) || Option.isNone(unitOpt)) {
    return Effect.succeed(
      buildErrorResponse("Missing Arguments", "Provide both `value` and `unit` (e.g. `km -> mi`)."),
    );
  }

  const rateFetcher = deps.rateFetcher ?? CurrencyConverter.fetchFromFrankfurter;
  const referenceUtc = deps.referenceUtc ?? DateTime.nowUnsafe();

  return dispatchConversion(valueOpt.value, unitOpt.value, isEphemeral, rateFetcher, referenceUtc);
};

export const handleConvertWithDeps = (
  ctx: FeatureDispatchContext,
  deps: ConvertDeps,
): Effect.Effect<FeatureResponse> =>
  Match.value(ctx.interaction).pipe(
    Match.when({ type: InteractionType.enums.ApplicationCommand }, (cmd) =>
      dispatchSlashCommand(cmd, deps),
    ),
    Match.when({ type: InteractionType.enums.ApplicationCommandAutocomplete }, (auto) =>
      dispatchAutocomplete(auto),
    ),
    Match.orElse(() =>
      Effect.succeed(
        buildErrorResponse(
          "Unsupported Interaction",
          "This interaction type is not supported by /convert.",
        ),
      ),
    ),
  );

const handle = (ctx: FeatureDispatchContext): Effect.Effect<FeatureResponse> =>
  handleConvertWithDeps(ctx, {});

export const ConvertFeature: FeatureModule = {
  name: ConvertConstants.COMMAND_NAME,
  customIdPrefix: ConvertConstants.CUSTOM_ID_PREFIX,
  scope: CONVERT_COMMAND_SCOPE,
  commands: [CONVERT_COMMAND_DEFINITION],
  handle,
};
