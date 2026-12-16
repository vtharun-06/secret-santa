import { getJoin, join } from "@/lib/groups";
import { body, handle } from "@/lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ code: string }> };
export const GET = (_: Request, { params }: Ctx) => handle(async () => getJoin((await params).code));
export const POST = (req: Request, { params }: Ctx) => handle(async () => join((await params).code, await body(req)));
