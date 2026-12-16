import { getMe, meAction } from "@/lib/groups";
import { body, handle } from "@/lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };
export const GET = (_: Request, { params }: Ctx) => handle(async () => getMe((await params).token));
export const POST = (req: Request, { params }: Ctx) => handle(async () => meAction((await params).token, await body(req)));
