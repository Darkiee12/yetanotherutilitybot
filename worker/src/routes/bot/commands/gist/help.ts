import { Command } from "conducord";
import { GistConstants } from "@/features/gist/constants";
import { HelpHandlers } from "@/features/gist/handlers/help";

export default Command.make({
  name: GistConstants.SUBCOMMAND_HELP,
  description: "Learn how /gist works, policies, controls, and zero-storage privacy",
  ackPolicy: "Immediate",
  handler: () => HelpHandlers.handleHelpCommand(),
});
