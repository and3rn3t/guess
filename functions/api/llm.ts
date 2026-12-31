import { JsonTaskSchema, promptFor } from "../../src/lib/llm-tasks";
import { refuseAiCall } from "./_ai_limits";
import { type Env, parseJsonBodyWithSchema } from "./_helpers";
import { completeLlm } from "./_llm_call";

/** Does one of the AI tasks in src/lib/llm-tasks.ts for a visitor. The prompt is written here. */
export const onRequestPost: PagesFunction<Env> = async (context) => {
  const body = await parseJsonBodyWithSchema(context.request, JsonTaskSchema);
  if (!body.success) return body.response;

  const refusal = await refuseAiCall(context);
  if (refusal) return refusal;

  const { system, user, maxTokens } = promptFor(body.data);
  return completeLlm(context, {
    endpoint: "llm",
    model: "gpt-4o-mini",
    system,
    user,
    jsonMode: true,
    maxTokens,
  });
};
