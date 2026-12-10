import { Action } from "conducord";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.modal({
  ackPolicy: "DeferUpdate",
  handler: ({ interaction }) => CreateHandlers.handleInitSettingModalSubmit(interaction),
});
