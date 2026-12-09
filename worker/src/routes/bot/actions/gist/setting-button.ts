import { Action } from "conducord";
import { GistActionIds } from "@/commands/gist/custom-id";
import { SettingsHandlers } from "@/commands/gist/handlers/settings";

export default Action.button({
  id: GistActionIds.SettingButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => SettingsHandlers.handleSettingButton(interaction),
});
