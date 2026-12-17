import { adminAction, deleteGroup, getAdmin, getAdminGate, unlockAdmin } from "@/lib/groups";
import { body, handle } from "@/lib/http";

export const dynamic = "force-dynamic";
type Ctx = { params: Promise<{ token: string }> };
const sess = (req: Request) => req.headers.get("x-admin-session");
export const GET = (req: Request, { params }: Ctx) =>
  handle(async () => {
    const token = (await params).token;
    if (new URL(req.url).searchParams.has("gate")) return getAdminGate(token);
    return getAdmin(token, sess(req));
  });
export const POST = (req: Request, { params }: Ctx) =>
  handle(async () => {
    const token = (await params).token;
    const b = await body(req);
    if (b.action === "unlock") return unlockAdmin(token, { pin: String(b.pin ?? "") });
    return adminAction(token, sess(req), b);
  });
export const DELETE = (req: Request, { params }: Ctx) => handle(async () => deleteGroup((await params).token, sess(req)));
