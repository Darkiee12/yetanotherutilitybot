import { Action } from "conducord";
import { GistActionCodecs } from "@/features/gist/custom-id";
import { CommitHandlers } from "@/features/gist/handlers/commit";

export default Action.button({
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, params: [originMsgId, , draftHash] }) =>
    CommitHandlers.handleCommitButton(interaction, originMsgId, draftHash),
});
