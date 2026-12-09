import { Command } from "conducord";
import { GistConstants } from "@/features/gist/constants";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Command.make({
  name: GistConstants.SUBCOMMAND_NEW,
  description: "Initialize a new collaborative version-controlled gist",
  ackPolicy: "Immediate",
  handler: ({ invocation }) => CreateHandlers.handleNewCommand(invocation.interaction),
});
