import { handleApi } from "../../worker/api";
import type { Env } from "../../worker/env";

export const onRequest: PagesFunction<Env> = (context) => handleApi(context.request, context.env);
