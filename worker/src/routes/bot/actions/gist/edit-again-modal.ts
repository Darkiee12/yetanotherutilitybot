import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/features/gist/custom-id";
import { EditHandlers } from "@/features/gist/handlers/edit";

export default Action.modal({
  id: GistActionIds.EditAgainModal,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash],
  ackPolicy: "DeferUpdate",
  handler: ({ interaction, params: [originMsgId, baseHash] }) =>
    EditHandlers.handleEditAgainModalSubmit(interaction, originMsgId, baseHash),
});
