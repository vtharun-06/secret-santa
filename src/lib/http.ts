import { NextResponse } from "next/server";
import { AppError } from "./groups";

export async function handle(fn: () => Promise<unknown>): Promise<NextResponse> {
  try {
    const data = await fn();
    return NextResponse.json(data ?? { ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (e) {
    if (e instanceof AppError) return NextResponse.json({ error: e.code, message: e.message }, { status: e.status });
    console.error(e);
    return NextResponse.json({ error: "server_error", message: "Something went wrong. Please try again." }, { status: 500 });
  }
}

export async function body(req: Request): Promise<any> {
  const text = await req.text();
  if (text.length > 100_000) throw new AppError(413, "too_large", "That request is too large.");
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    throw new AppError(400, "invalid_json", "Invalid request.");
  }
}
