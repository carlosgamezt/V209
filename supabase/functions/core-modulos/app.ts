import { type Db, manejar } from "./handler.ts";
export const crearManejadorHttp = (db: Db) => async (req: Request): Promise<Response> => {
  const j = (status: number, json: unknown) => new Response(JSON.stringify(json), { status, headers: { "content-type": "application/json", "cache-control": "no-store" } });
  if (req.method !== "POST") return j(405, { error: "metodo" });
  const r = await manejar({ headers: (k) => req.headers.get(k), cuerpo: await req.text() }, db);
  return j(r.status, r.json);
};
