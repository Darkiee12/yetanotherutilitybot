import { Command, InitialResponder } from "conducord";
import { GistHelpMessage } from "@/components/gist/GistCard";
import { GistConstants } from "@/features/gist/constants";

export default Command.make({
  name: GistConstants.SUBCOMMAND_HELP,
  description: "Learn how /gist works, policies, controls, and zero-storage privacy",
  ackPolicy: "Immediate",
  handler: () => InitialResponder.replyUi(<GistHelpMessage />),
});
