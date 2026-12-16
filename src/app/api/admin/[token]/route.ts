import { adminAction, deleteGroup, getAdmin } from "@/lib/groups";
import { body, handle } from "@/lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };
export const GET = (_: Request, { params }: Ctx) => handle(async () => getAdmin((await params).token));
export const POST = (req: Request, { params }: Ctx) => handle(async () => adminAction((await params).token, await body(req)));
export const DELETE = (_: Request, { params }: Ctx) => handle(async () => deleteGroup((await params).token));
