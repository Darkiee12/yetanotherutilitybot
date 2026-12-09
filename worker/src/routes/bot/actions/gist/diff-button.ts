import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/commands/gist/custom-id";
import { EditHandlers } from "@/commands/gist/handlers/edit";

export default Action.button({
  id: GistActionIds.Diff,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, params: [originMsgId] }) =>
    EditHandlers.handleDiffButton(interaction, originMsgId),
});
