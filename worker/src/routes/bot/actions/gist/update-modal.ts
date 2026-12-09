import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/commands/gist/custom-id";
import { EditHandlers } from "@/commands/gist/handlers/edit";
import { resolveTransportAckPolicy } from "./_ack-policy";

export default Action.modal({
  id: GistActionIds.UpdateModal,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash],
  ackPolicy: resolveTransportAckPolicy,
  handler: ({ interaction, params: [originMsgId, baseHash] }) =>
    EditHandlers.handleUpdateModalSubmit(interaction, originMsgId, baseHash),
});
