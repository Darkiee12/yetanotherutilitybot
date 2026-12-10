import { Command, CommandOption, InitialResponder } from "conducord";
import { Effect } from "effect";
import { ConvertMessage } from "@/components/convert/ConvertMessage";
import { ConvertConstants } from "@/features/convert/constants";
import { ConvertResult } from "@/features/convert/dispatch";
import { ConvertHelp } from "@/features/convert/help";

export default Command.make({
  name: ConvertConstants.SUBCOMMAND_HELP,
  description: "List all supported units, currencies, bases, timezones, and colors (ephemeral)",
  ackPolicy: "Immediate",
  options: {
    category: CommandOption.string({
      description: "Optional category to inspect (e.g. data_storage, color, currency, timezone)",
      required: false,
      autocomplete: true,
    }),
  },
  autocomplete: {
    category: ({ focused }) => Effect.succeed(ConvertHelp.suggestCategories(focused)),
  },
  handler: ({ options }) =>
    Effect.gen(function* () {
      const help = ConvertHelp.render(options.category);

      const result = help.isError
        ? ConvertResult.Error({ title: help.title, description: help.description })
        : ConvertResult.Success({
            title: help.title,
            description: help.description,
            isEphemeral: true,
          });

      yield* InitialResponder.replyUi(<ConvertMessage result={result} />);
    }),
});
