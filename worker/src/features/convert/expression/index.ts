import { Effect, Option } from "effect";
import type { CurrencyRateFetcher } from "@/features/convert/currency";
import { ConvertResult } from "@/features/convert/dispatch";
import { ExpressionError, ExpressionOutcome } from "./ast";
import { ExpressionEvaluator } from "./evaluator";

const mapExpressionError = (error: ExpressionError): ConvertResult =>
  ExpressionError.$match(error, {
    EmptyInput: () =>
      ConvertResult.Error({
        title: "Empty Expression",
        description:
          "Enter a conversion expression such as `5'10\" -> cm`, `178 cm -> ft in`, or `$100 -> VND`.",
      }),
    InputTooLong: ({ length, maxLength }) =>
      ConvertResult.Error({
        title: "Expression Too Long",
        description: `Expression is ${length} characters (maximum ${maxLength}).`,
      }),
    TooManyTokens: ({ maxTokens }) =>
      ConvertResult.Error({
        title: "Expression Too Complex",
        description: `Expression exceeds the maximum of ${maxTokens} tokens.`,
      }),
    TooManyTerms: ({ maxTerms }) =>
      ConvertResult.Error({
        title: "Too Many Compound Terms",
        description: `Compound expressions support at most ${maxTerms} terms.`,
      }),
    InvalidSyntax: ({ detail }) =>
      ConvertResult.Error({
        title: "Invalid Expression",
        description: detail,
      }),
    UnknownUnit: ({ token }) =>
      ConvertResult.Error({
        title: "Unknown Unit",
        description: `Unrecognized unit \`${token.slice(0, 40)}\`. Pick a suggestion from autocomplete or run \`/convert help\`.`,
      }),
    IncompatibleDimensions: ({ fromLabel, toLabel }) =>
      ConvertResult.Error({
        title: "Incompatible Units",
        description: `Cannot convert **${fromLabel}** to **${toLabel}**.`,
      }),
    NonLinearCompound: ({ unitName }) =>
      ConvertResult.Error({
        title: "Unsupported Compound Unit",
        description: `Cannot combine non-linear unit **${unitName}** in a compound sum.`,
      }),
    InvalidValue: ({ detail }) =>
      ConvertResult.Error({
        title: "Invalid Value",
        description: detail,
      }),
    CurrencyRateUnavailable: ({ reason }) =>
      ConvertResult.Error({
        title: "Currency Rate Unavailable",
        description: `Could not fetch live exchange rate: ${reason}.`,
      }),
    FeatureDisabled: () =>
      ConvertResult.Error({
        title: "Expression Mode Disabled",
        description: "`/convert expression` is currently disabled. Use `/convert unit` instead.",
      }),
  });

const mapOutcomeToConvertResult = (
  outcome: ExpressionOutcome,
  isEphemeral: boolean,
): ConvertResult =>
  ExpressionOutcome.$match(outcome, {
    Failure: ({ error }) => mapExpressionError(error),
    Success: ({ data }) => {
      const lines: Array<string> = [];

      if (Option.isSome(data.rateLine)) {
        lines.push(data.rateLine.value);
      }

      lines.push(data.legendLine);

      if (Option.isSome(data.alternateLine)) {
        lines.push(data.alternateLine.value);
      }

      return ConvertResult.Success({
        title: data.equation,
        description: lines.join("\n"),
        isEphemeral,
      });
    },
  });

const dispatchExpression = (
  rawQuery: string,
  isEphemeral: boolean,
  rateFetcher: CurrencyRateFetcher,
  enabled: boolean,
): Effect.Effect<ConvertResult> => {
  if (!enabled) {
    return Effect.succeed(mapExpressionError(ExpressionError.FeatureDisabled()));
  }

  return ExpressionEvaluator.evaluate(rawQuery, rateFetcher).pipe(
    Effect.map((outcome) => mapOutcomeToConvertResult(outcome, isEphemeral)),
  );
};

export { ExpressionAutocomplete } from "./autocomplete";

export { ExpressionBinder, BindOutcome } from "./binder";

export { ExpressionEvaluator } from "./evaluator";

export { ExpressionLexer, LexOutcome } from "./lexer";

export { BoundExpression, BoundTarget, ExprToken, ExpressionError, ExpressionOutcome } from "./ast";

export type { BoundUnitTerm, ExpressionSuccess } from "./ast";

export const ConvertExpressionDispatch = {
  dispatchExpression,
  mapOutcomeToConvertResult,
} as const;
