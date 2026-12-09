import { Action } from "conducord";
import { GistActionIds } from "@/commands/gist/custom-id";
import { ForkHandlers } from "@/commands/gist/handlers/fork";

export default Action.button({
  id: GistActionIds.RepostButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => ForkHandlers.handleRepostButton(interaction),
});
