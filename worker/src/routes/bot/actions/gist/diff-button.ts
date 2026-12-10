import { Action } from "conducord";
import { GistActionCodecs } from "@/features/gist/custom-id";
import { EditHandlers } from "@/features/gist/handlers/edit";

export default Action.button({
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash, GistActionCodecs.DraftHash],
  ackPolicy: "DeferEphemeral",
  handler: ({ interaction, params: [originMsgId] }) =>
    EditHandlers.handleDiffButton(interaction, originMsgId),
});
