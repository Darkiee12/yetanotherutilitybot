import { Action } from "conducord";
import { CreateHandlers } from "@/features/gist/handlers/create";

export default Action.button({
  ackPolicy: "Immediate",
  handler: ({ interaction }) => CreateHandlers.handleInitSettingButton(interaction),
});
