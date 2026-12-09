import { Action } from "conducord";
import { GistActionIds } from "@/commands/gist/custom-id";
import { CreateHandlers } from "@/commands/gist/handlers/create";

export default Action.button({
  id: GistActionIds.InitSettingButton,
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleInitSettingButton(interaction),
});
