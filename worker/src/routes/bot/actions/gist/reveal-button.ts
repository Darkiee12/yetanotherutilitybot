import { Action } from "conducord";
import { GistActionIds } from "@/commands/gist/custom-id";
import { ForkHandlers } from "@/commands/gist/handlers/fork";

export default Action.button({
  id: GistActionIds.RevealButton,
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => ForkHandlers.handleRevealButton(interaction),
});
