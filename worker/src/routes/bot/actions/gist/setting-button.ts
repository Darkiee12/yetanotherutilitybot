import { Action } from "conducord";
import { GistActionIds } from "@/features/gist/custom-id";
import { SettingsHandlers } from "@/features/gist/handlers/settings";

export default Action.button({
  id: GistActionIds.SettingButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => SettingsHandlers.handleSettingButton(interaction),
});
