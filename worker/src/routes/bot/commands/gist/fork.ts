import { Command, CommandOption } from "conducord";
import { GistConstants } from "@/commands/gist/constants";
import { ForkHandlers } from "@/commands/gist/handlers/fork";

export default Command.make({
  name: GistConstants.SUBCOMMAND_FORK,
  description: "Fork an existing gist from a Discord message URL",
  ackPolicy: "Immediate",
  options: {
    message_url: CommandOption.string({
      description: "Discord message URL of the gist to fork",
      required: true,
    }),
    depth: CommandOption.string({
      description: "History depth to copy (default: full)",
      required: false,
      choices: [
        { name: "Full History (all commits)", value: "full" },
        { name: "Latest Only (shallow, depth=1)", value: "shallow" },
      ],
    }),
  },
  handler: ({ invocation, options }) =>
    ForkHandlers.handleForkCommand(invocation.interaction, options.message_url, options.depth),
});
