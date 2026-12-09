import { Command, CommandOption, InitialResponder } from "conducord";
import { DateTime, Effect, Option } from "effect";
import { ConvertAutocomplete } from "@/commands/convert/autocomplete";
import { ConvertConstants } from "@/commands/convert/constants";
import { CurrencyConverter } from "@/commands/convert/currency";
import { ConvertDispatch } from "@/commands/convert/dispatch";
import { ConvertDeps } from "@/services";

export default Command.make({
  name: ConvertConstants.SUBCOMMAND_INDEX,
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
      const responder = yield* InitialResponder;
      const depsOpt = yield* Effect.serviceOption(ConvertDeps);

      const rateFetcher = Option.flatMap(depsOpt, (d) =>
        Option.fromUndefinedOr(d.rateFetcher),
      ).pipe(Option.getOrElse(() => CurrencyConverter.fetchFromFrankfurter));

      const referenceUtc = Option.flatMap(depsOpt, (d) =>
        Option.fromUndefinedOr(d.referenceUtc),
      ).pipe(Option.getOrElse(() => DateTime.nowUnsafe()));

      const isEphemeral = Option.getOrElse(options.ephemeral, () => false);

      const payload = yield* ConvertDispatch.dispatchConversion(
        options.value,
        options.unit,
        isEphemeral,
        rateFetcher,
        referenceUtc,
      );

      yield* responder.reply(payload);
    }),
});
