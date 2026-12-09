import { Action } from "conducord";
import { GistActionIds } from "@/features/gist/custom-id";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.modal({
  id: GistActionIds.InitSettingModal,
  ackPolicy: "DeferUpdate",
  handler: ({ interaction }) => CreateHandlers.handleInitSettingModalSubmit(interaction),
});
