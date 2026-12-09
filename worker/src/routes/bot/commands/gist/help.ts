import { Command } from "conducord";
import { GistConstants } from "@/commands/gist/constants";
import { HelpHandlers } from "@/commands/gist/handlers/help";

export default Command.make({
  name: GistConstants.SUBCOMMAND_HELP,
  description: "Learn how /gist works, policies, controls, and zero-storage privacy",
  ackPolicy: "Immediate",
  handler: () => HelpHandlers.handleHelpCommand(),
});
