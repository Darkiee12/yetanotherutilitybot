import { Command, CommandOption, InitialResponder } from "conducord";
import { Effect } from "effect";
import { ConvertConstants } from "@/features/convert/constants";
import { ConvertDispatch } from "@/features/convert/dispatch";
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
      const responder = yield* InitialResponder;
      const help = ConvertHelp.render(options.category);

      const payload = help.isError
        ? ConvertDispatch.buildErrorPayload(help.title, help.description)
        : ConvertDispatch.buildSuccessPayload(help.title, help.description, true);

      yield* responder.reply(payload);
    }),
});
