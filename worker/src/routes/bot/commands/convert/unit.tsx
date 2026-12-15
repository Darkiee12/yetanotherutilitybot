import { Command, CommandOption, InitialResponder } from "conducord";
import { DateTime, Effect, Option } from "effect";
import { ConvertMessage } from "@/components/convert/ConvertMessage";
import { ConvertAutocomplete } from "@/features/convert/autocomplete";
import { ConvertConstants } from "@/features/convert/constants";
import { CurrencyConverter } from "@/features/convert/currency";
import { ConvertDispatch } from "@/features/convert/dispatch";
import { ConvertDeps } from "@/services";

export const runUnitConversion = (
  rawValue: string,
  rawPair: string,
  ephemeralOpt: Option.Option<boolean>,
) =>
  Effect.gen(function* () {
    const depsOpt = yield* Effect.serviceOption(ConvertDeps);

    const rateFetcher = Option.flatMap(depsOpt, (d) => Option.fromUndefinedOr(d.rateFetcher)).pipe(
      Option.getOrElse(() => CurrencyConverter.fetchFromFrankfurter),
    );

    const referenceUtcOpt = Option.flatMap(depsOpt, (d) => Option.fromUndefinedOr(d.referenceUtc));

    const referenceUtc = Option.isSome(referenceUtcOpt)
      ? referenceUtcOpt.value
      : yield* DateTime.now;

    const isEphemeral = Option.getOrElse(ephemeralOpt, () => false);

    return yield* ConvertDispatch.dispatchConversion(
      rawValue,
      rawPair,
      isEphemeral,
      rateFetcher,
      referenceUtc,
    );
  });

export default Command.make({
  name: ConvertConstants.SUBCOMMAND_UNIT,
  description: "Convert a value between compatible units, currencies, bases, timezones, or colors",
  ackPolicy: "Immediate",
  options: {
    value: CommandOption.string({
      description: "Value to convert (number, base digits, time/timestamp, or color)",
      required: true,
    }),
    unit: CommandOption.string({
      description: "Conversion pair (e.g. MiB -> MB, USD -> VND, hex -> int, ICT -> EST)",
      required: true,
      autocomplete: true,
    }),
    ephemeral: CommandOption.boolean({
      description: "Only show the result to you (default: false)",
      required: false,
    }),
  },
  autocomplete: {
    unit: ({ focused }) => Effect.succeed(ConvertAutocomplete.suggest(focused)),
  },
  handler: ({ options }) =>
    Effect.gen(function* () {
      const result = yield* runUnitConversion(options.value, options.unit, options.ephemeral);

      yield* InitialResponder.replyUi(<ConvertMessage result={result} />);
    }),
});
