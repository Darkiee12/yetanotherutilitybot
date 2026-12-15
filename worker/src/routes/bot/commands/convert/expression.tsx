import { Command, CommandOption, InitialResponder } from "conducord";
import { Effect, Option } from "effect";
import { ConvertMessage } from "@/components/convert/ConvertMessage";
import { ConvertConstants } from "@/features/convert/constants";
import { CurrencyConverter } from "@/features/convert/currency";
import { ConvertExpressionDispatch, ExpressionAutocomplete } from "@/features/convert/expression";
import { ConvertDeps, YaubEnv } from "@/services";

export default Command.make({
  name: ConvertConstants.SUBCOMMAND_EXPRESSION,
  description:
    "Convert natural expressions and compound units (e.g. 5'10\" -> cm, 178 cm -> ft in)",
  ackPolicy: "Immediate",
  options: {
    query: CommandOption.string({
      description: "Expression to convert (e.g. 5'10\" -> cm, 178 cm -> ft in, $100 -> VND)",
      required: true,
      autocomplete: true,
    }),
    ephemeral: CommandOption.boolean({
      description: "Only show the result to you (default: false)",
      required: false,
    }),
  },
  autocomplete: {
    query: ({ focused }) =>
      Effect.gen(function* () {
        const envOpt = yield* Effect.serviceOption(YaubEnv);

        const disabled = Option.exists(
          envOpt,
          ({ env }) => env.CONVERT_EXPRESSION_ENABLED === "false",
        );

        if (disabled) {
          return [];
        }

        return ExpressionAutocomplete.suggest(focused);
      }),
  },
  handler: ({ options }) =>
    Effect.gen(function* () {
      const depsOpt = yield* Effect.serviceOption(ConvertDeps);
      const envOpt = yield* Effect.serviceOption(YaubEnv);

      const rateFetcher = Option.flatMap(depsOpt, (d) =>
        Option.fromUndefinedOr(d.rateFetcher),
      ).pipe(Option.getOrElse(() => CurrencyConverter.fetchFromFrankfurter));

      const enabled = !Option.exists(
        envOpt,
        ({ env }) => env.CONVERT_EXPRESSION_ENABLED === "false",
      );

      const isEphemeral = Option.getOrElse(options.ephemeral, () => false);

      const result = yield* ConvertExpressionDispatch.dispatchExpression(
        options.query,
        isEphemeral,
        rateFetcher,
        enabled,
      );

      yield* InitialResponder.replyUi(<ConvertMessage result={result} />);
    }),
});
