import { Action } from "conducord";
import { GistActionCodecs } from "@/features/gist/custom-id";
import { EditHandlers } from "@/features/gist/handlers/edit";

export default Action.button({
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "Immediate",
  handler: ({ interaction, params: [originMsgId, baseHash, draftHash] }) =>
    EditHandlers.handleEditAgainButton(interaction, originMsgId, baseHash, draftHash),
});
