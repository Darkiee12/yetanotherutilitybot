import { Action } from "conducord";
import { GistActionIds } from "@/features/gist/custom-id";
import { ForkHandlers } from "@/features/gist/handlers/fork";

export default Action.button({
  id: GistActionIds.RevealButton,
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction }) => ForkHandlers.handleRevealButton(interaction),
});
