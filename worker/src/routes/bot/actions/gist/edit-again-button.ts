import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/commands/gist/custom-id";
import { EditHandlers } from "@/commands/gist/handlers/edit";

export default Action.button({
  id: GistActionIds.EditAgain,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "Immediate",
  handler: ({ interaction, params: [originMsgId, baseHash, draftHash] }) =>
    EditHandlers.handleEditAgainButton(interaction, originMsgId, baseHash, draftHash),
});
