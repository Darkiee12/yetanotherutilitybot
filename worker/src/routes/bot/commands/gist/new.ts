import { Command } from "conducord";
import { GistConstants } from "@/commands/gist/constants";
import { CreateHandlers } from "@/commands/gist/handlers/create";

export default Command.make({
  name: GistConstants.SUBCOMMAND_NEW,
  description: "Initialize a new collaborative version-controlled gist",
  ackPolicy: "Immediate",
  handler: ({ invocation }) => CreateHandlers.handleNewCommand(invocation.interaction),
});
