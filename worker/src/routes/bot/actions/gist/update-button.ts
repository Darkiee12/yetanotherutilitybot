import { Action, Invocation } from "conducord";
import { Effect, Option } from "effect";
import { GistActionIds } from "@/features/gist/custom-id";
import { HandlerContext } from "@/features/gist/handlers/context";
import { EditHandlers } from "@/features/gist/handlers/edit";
import { GistCore } from "@/features/gist/wasm";
import { YaubEnv } from "@/services";

export default Action.button({
  id: GistActionIds.UpdateButton,
  ackPolicy: (invocation) =>
    Effect.gen(function* () {
      if (!Invocation.$is("ComponentInvocation")(invocation)) {
        return "Immediate" as const;
      }

      const { fetcher } = yield* YaubEnv;
      const message = yield* HandlerContext.extractMessage(invocation.interaction);
      const { raw } = yield* HandlerContext.loadHistoryFromMessage(message, fetcher);
      const head = yield* GistCore.readHeadForModal(raw);
      const deadlineOpt = Option.fromNullishOr(head.deadline);

      if (head.editable && Option.exists(deadlineOpt, (d) => HandlerContext.nowUnixSec() > d)) {
        return "DeferUpdate" as const;
      }

      return "Immediate" as const;
    }).pipe(Effect.orElseSucceed(() => "Immediate" as const)),
  handler: ({ interaction }) => EditHandlers.handleUpdateButton(interaction),
});
