import { Command, CommandOption, InitialResponder } from "conducord";
import { Effect } from "effect";
import { ConvertMessage } from "@/components/convert/ConvertMessage";
import { ConvertAutocomplete } from "@/features/convert/autocomplete";
import { ConvertConstants } from "@/features/convert/constants";
import { runUnitConversion } from "./unit";

export default Command.make({
  name: ConvertConstants.SUBCOMMAND_INDEX,
  description: "Alias for /convert unit (temporary compatibility route)",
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
