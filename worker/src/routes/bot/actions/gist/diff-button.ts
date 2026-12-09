import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/features/gist/custom-id";
import { EditHandlers } from "@/features/gist/handlers/edit";

export default Action.button({
  id: GistActionIds.Diff,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, params: [originMsgId] }) =>
    EditHandlers.handleDiffButton(interaction, originMsgId),
});
