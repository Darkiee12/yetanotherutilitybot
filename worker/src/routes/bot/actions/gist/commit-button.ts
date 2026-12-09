import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/commands/gist/custom-id";
import { CommitHandlers } from "@/commands/gist/handlers/commit";

export default Action.button({
  id: GistActionIds.Commit,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, params: [originMsgId, , draftHash] }) =>
    CommitHandlers.handleCommitButton(interaction, originMsgId, draftHash),
});
