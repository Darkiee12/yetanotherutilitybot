import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/features/gist/custom-id";
import { EditHandlers } from "@/features/gist/handlers/edit";
import { resolveTransportAckPolicy } from "./_ack-policy";

export default Action.modal({
  id: GistActionIds.UpdateModal,
  params: [GistActionCodecs.Snowflake, GistActionCodecs.CommitHash],
  ackPolicy: resolveTransportAckPolicy,
  handler: ({ interaction, params: [originMsgId, baseHash] }) =>
    EditHandlers.handleUpdateModalSubmit(interaction, originMsgId, baseHash),
});
