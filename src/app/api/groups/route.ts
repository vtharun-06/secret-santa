import { createGroup } from "@/lib/groups";
import { body, handle } from "@/lib/http";

export const dynamic = "force-dynamic";
export const POST = (req: Request) => handle(async () => createGroup(await body(req)));
