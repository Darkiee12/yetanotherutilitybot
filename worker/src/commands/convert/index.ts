import { Effect, Match, Option } from "effect";
import { EmbedBuilder } from "effecord/builders";
import {
  getBoolOption,
  getFocusedOption,
  getNumberOption,
  getStringOption,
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
import { ConvertConstants } from "./constants";
import { CurrencyCatalog, CurrencyConverter } from "./currency";
import type { CurrencyRateFetcher } from "./currency";
import { ConversionOutcome, ConvertEngine } from "./engine";
import { NumberFormatter } from "./format";
import { PairParser, PairQuery } from "./parser";
import { Units } from "./units";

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
  description: "Convert between SI, Imperial, scientific, computing, and currency units",
  integrationTypes: CONVERT_COMMAND_SCOPE.integrationTypes,
  contexts: CONVERT_COMMAND_SCOPE.contexts,
  options: [
    {
      name: ConvertConstants.OPTION_VALUE,
      type: ApplicationCommandOptionType.enums.Number,
      description: "Numeric value to convert",
      required: true,
    },
    {
      name: ConvertConstants.OPTION_UNIT,
      type: ApplicationCommandOptionType.enums.String,
      description: "Conversion pair (e.g. km -> mi, GB -> GiB, USD -> VND)",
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
): FeatureResponse => {
  const embed = EmbedBuilder.make({
    title,
    description,
    color: ConvertConstants.EMBED_COLOR_SUCCESS,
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
  const query = getFocusedOption(interaction.data).pipe(
    Option.filter((opt) => opt.name === ConvertConstants.OPTION_UNIT),
    Option.map((opt) => String(opt.value)),
    Option.getOrElse(() => ""),
  );

  const choices = ConvertAutocomplete.suggest(query);

  return Effect.succeed(
    FeatureResponse.Json({
      body: InteractionResponse.autocomplete(choices),
    }),
  );
};

const dispatchCurrencyOrUnit = (
  value: number,
  rawPair: string,
  isEphemeral: boolean,
  rateFetcher: CurrencyRateFetcher,
): Effect.Effect<FeatureResponse> => {
  const parsed = PairParser.parse(rawPair);

  if (PairQuery.$is("Pair")(parsed)) {
    const leftCurrency = CurrencyCatalog.lookup(parsed.left);
    const rightCurrency = CurrencyCatalog.lookup(parsed.right);

    if (Option.isSome(leftCurrency) && Option.isSome(rightCurrency)) {
      return CurrencyConverter.convert(
        value,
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

    if (Option.isSome(leftCurrency)) {
      const rightUnit = Units.lookup(parsed.right);

      if (Option.isSome(rightUnit)) {
        return Effect.succeed(
          buildErrorResponse(
            "Incompatible Units",
            `Cannot convert **${leftCurrency.value.name}** (currency) to **${rightUnit.value.name}** (${rightUnit.value.dimension}).`,
          ),
        );
      }
    }

    if (Option.isSome(rightCurrency)) {
      const leftUnit = Units.lookup(parsed.left);

      if (Option.isSome(leftUnit)) {
        return Effect.succeed(
          buildErrorResponse(
            "Incompatible Units",
            `Cannot convert **${leftUnit.value.name}** (${leftUnit.value.dimension}) to **${rightCurrency.value.name}** (currency).`,
          ),
        );
      }
    }
  }

  const outcome = ConvertEngine.convert(value, rawPair);

  return Effect.succeed(
    ConversionOutcome.$match(outcome, {
      InvalidSyntax: ({ raw }) =>
        buildErrorResponse(
          "Invalid Conversion Format",
          `Could not parse \`${raw.slice(0, 80)}\`. Use \`from -> to\` (for example \`km -> mi\` or \`USD -> VND\`).`,
        ),
      UnknownUnit: ({ token }) =>
        buildErrorResponse(
          "Unknown Unit",
          `Unrecognized unit \`${token.slice(0, 40)}\`. Pick a unit pair from the autocomplete list.`,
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
    }),
  );
};

const dispatchSlashCommand = (
  interaction: ApplicationCommandInteraction,
  rateFetcher: CurrencyRateFetcher,
): Effect.Effect<FeatureResponse> => {
  if (interaction.data.type !== ApplicationCommandType.enums.ChatInput) {
    return Effect.succeed(
      buildErrorResponse("Unsupported Command", "Use `/convert <value> <unit>`."),
    );
  }

  const valueOpt = getNumberOption(interaction.data, ConvertConstants.OPTION_VALUE);
  const unitOpt = getStringOption(interaction.data, ConvertConstants.OPTION_UNIT);

  const isEphemeral = Option.getOrElse(
    getBoolOption(interaction.data, ConvertConstants.OPTION_EPHEMERAL),
    () => false,
  );

  if (Option.isNone(valueOpt) || Option.isNone(unitOpt)) {
    return Effect.succeed(
      buildErrorResponse("Missing Arguments", "Provide both `value` and `unit` (e.g. `km -> mi`)."),
    );
  }

  return dispatchCurrencyOrUnit(valueOpt.value, unitOpt.value, isEphemeral, rateFetcher);
};

export const handleConvertWithFetcher = (
  ctx: FeatureDispatchContext,
  rateFetcher: CurrencyRateFetcher,
): Effect.Effect<FeatureResponse> =>
  Match.value(ctx.interaction).pipe(
    Match.when({ type: InteractionType.enums.ApplicationCommand }, (cmd) =>
      dispatchSlashCommand(cmd, rateFetcher),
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
  handleConvertWithFetcher(ctx, CurrencyConverter.fetchFromFrankfurter);

export const ConvertFeature: FeatureModule = {
  name: ConvertConstants.COMMAND_NAME,
  customIdPrefix: ConvertConstants.CUSTOM_ID_PREFIX,
  scope: CONVERT_COMMAND_SCOPE,
  commands: [CONVERT_COMMAND_DEFINITION],
  handle,
};
