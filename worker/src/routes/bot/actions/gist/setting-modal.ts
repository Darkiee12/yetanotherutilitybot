import { Action } from "conducord";
import { GistActionCodecs, GistActionIds } from "@/features/gist/custom-id";
import { SettingsHandlers } from "@/features/gist/handlers/settings";
import { resolveTransportAckPolicy } from "./_ack-policy";

export default Action.modal({
  id: GistActionIds.SettingModal,
  params: [GistActionCodecs.Snowflake],
  ackPolicy: resolveTransportAckPolicy,
  handler: ({ interaction, params: [originMsgId] }) =>
    SettingsHandlers.handleSettingModalSubmit(interaction, originMsgId),
});
