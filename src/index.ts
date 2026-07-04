import { Hono } from "hono";

type Bindings = {
  DB: D1Database;
  PIN: string;
  ASSETS: Fetcher;
};

type EpisodeRow = {
  id: number;
  date: string;
  start_time: string | null;
  end_time: string | null;
  intensity: number;
  symptoms: string;
  triggers: string;
  notes: string;
  created_at: string;
};

type Episode = Omit<EpisodeRow, "symptoms" | "triggers"> & {
  symptoms: string[];
  triggers: string[];
};

type Dose = {
  id: number;
  date: string;
  time: string;
  med: "migtan" | "flunarizina";
  notes: string;
  created_at: string;
};

type JsonObject = Record<string, unknown>;

const SESSION_SECONDS = 180 * 24 * 60 * 60;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const MONTH_PATTERN = /^\d{4}-\d{2}$/;
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/;

const app = new Hono<{ Bindings: Bindings }>();

function isObject(value: unknown): value is JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidDate(value: unknown): value is string {
  if (typeof value !== "string" || !DATE_PATTERN.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  return (
    date.getUTCFullYear() === year &&
    date.getUTCMonth() === month - 1 &&
    date.getUTCDate() === day
  );
}

function isValidMonth(value: unknown): value is string {
  if (typeof value !== "string" || !MONTH_PATTERN.test(value)) return false;
  const month = Number(value.slice(5));
  return month >= 1 && month <= 12;
}

function isValidTime(value: unknown): value is string {
  return typeof value === "string" && TIME_PATTERN.test(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function parseStoredArray(value: string): string[] {
  try {
    const parsed: unknown = JSON.parse(value);
    return isStringArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function serializeEpisode(row: EpisodeRow): Episode {
  return {
    ...row,
    symptoms: parseStoredArray(row.symptoms),
    triggers: parseStoredArray(row.triggers),
  };
}

async function readJson(request: Request): Promise<JsonObject | null> {
  try {
    const body: unknown = await request.json();
    return isObject(body) ? body : null;
  } catch {
    return null;
  }
}

function validateEpisodeFields(
  body: JsonObject,
  partial: boolean,
): { error?: string; values?: Record<string, string | number | null> } {
  if (!partial && !("date" in body)) return { error: "La fecha es obligatoria" };
  if ("date" in body && !isValidDate(body.date)) return { error: "Fecha inválida" };

  if (!partial && !("intensity" in body)) return { error: "La intensidad es obligatoria" };
  if (
    "intensity" in body &&
    (!Number.isInteger(body.intensity) ||
      (body.intensity as number) < 0 ||
      (body.intensity as number) > 10)
  ) {
    return { error: "La intensidad debe ser un número entero entre 0 y 10" };
  }

  for (const field of ["start_time", "end_time"] as const) {
    if (field in body && body[field] !== null && !isValidTime(body[field])) {
      return { error: `${field === "start_time" ? "Hora de inicio" : "Hora de fin"} inválida` };
    }
  }

  for (const field of ["symptoms", "triggers"] as const) {
    if (field in body && !isStringArray(body[field])) {
      return {
        error: field === "symptoms" ? "Los síntomas no son válidos" : "Los desencadenantes no son válidos",
      };
    }
  }

  if ("notes" in body && typeof body.notes !== "string") {
    return { error: "Las notas no son válidas" };
  }

  const values: Record<string, string | number | null> = {};
  if ("date" in body) values.date = body.date as string;
  if ("start_time" in body) values.start_time = body.start_time as string | null;
  if ("end_time" in body) values.end_time = body.end_time as string | null;
  if ("intensity" in body) values.intensity = body.intensity as number;
  if ("symptoms" in body) values.symptoms = JSON.stringify(body.symptoms);
  if ("triggers" in body) values.triggers = JSON.stringify(body.triggers);
  if ("notes" in body) values.notes = body.notes as string;

  return { values };
}

function validateDoseFields(
  body: JsonObject,
  partial: boolean,
): { error?: string; values?: Record<string, string> } {
  if (!partial && !("date" in body)) return { error: "La fecha es obligatoria" };
  if ("date" in body && !isValidDate(body.date)) return { error: "Fecha inválida" };

  if (!partial && !("time" in body)) return { error: "La hora es obligatoria" };
  if ("time" in body && !isValidTime(body.time)) return { error: "Hora inválida" };

  if (!partial && !("med" in body)) return { error: "El medicamento es obligatorio" };
  if (
    "med" in body &&
    body.med !== "migtan" &&
    body.med !== "flunarizina"
  ) {
    return { error: "Medicamento inválido" };
  }

  if ("notes" in body && typeof body.notes !== "string") {
    return { error: "Las notas no son válidas" };
  }

  const values: Record<string, string> = {};
  if ("date" in body) values.date = body.date as string;
  if ("time" in body) values.time = body.time as string;
  if ("med" in body) values.med = body.med as string;
  if ("notes" in body) values.notes = body.notes as string;
  return { values };
}

function parseId(value: string): number | null {
  if (!/^\d+$/.test(value)) return null;
  const id = Number(value);
  return Number.isSafeInteger(id) && id > 0 ? id : null;
}

function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function base64UrlToBytes(value: string): Uint8Array<ArrayBuffer> | null {
  if (!/^[A-Za-z0-9_-]+$/.test(value)) return null;
  try {
    const base64 = value.replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(Math.ceil(base64.length / 4) * 4, "=");
    const binary = atob(padded);
    const bytes = new Uint8Array(binary.length);
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index);
    }
    return bytes;
  } catch {
    return null;
  }
}

async function importSessionKey(pin: string): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "raw",
    new TextEncoder().encode(pin),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign", "verify"],
  );
}

async function createSessionToken(pin: string): Promise<string> {
  const expiresAt = Math.floor(Date.now() / 1000) + SESSION_SECONDS;
  const payload = String(expiresAt);
  const key = await importSessionKey(pin);
  const signature = await crypto.subtle.sign("HMAC", key, new TextEncoder().encode(payload));
  return `${payload}.${bytesToBase64Url(new Uint8Array(signature))}`;
}

async function isValidSession(token: string | undefined, pin: string): Promise<boolean> {
  if (!token) return false;
  const [payload, encodedSignature, extra] = token.split(".");
  if (extra !== undefined || !/^\d+$/.test(payload ?? "")) return false;
  const expiresAt = Number(payload);
  if (!Number.isSafeInteger(expiresAt) || expiresAt <= Math.floor(Date.now() / 1000)) return false;
  const signature = base64UrlToBytes(encodedSignature ?? "");
  if (!signature) return false;
  const key = await importSessionKey(pin);
  return crypto.subtle.verify("HMAC", key, signature, new TextEncoder().encode(payload));
}

function getCookie(request: Request, name: string): string | undefined {
  const cookieHeader = request.headers.get("Cookie");
  if (!cookieHeader) return undefined;
  for (const part of cookieHeader.split(";")) {
    const [cookieName, ...cookieValue] = part.trim().split("=");
    if (cookieName === name) {
      try {
        return decodeURIComponent(cookieValue.join("="));
      } catch {
        return undefined;
      }
    }
  }
  return undefined;
}

app.use("/api/*", async (c, next) => {
  if (c.req.path === "/api/login") {
    await next();
    return;
  }

  const token = getCookie(c.req.raw, "session");
  if (!(await isValidSession(token, c.env.PIN))) {
    return c.json({ error: "No autorizado" }, 401);
  }
  await next();
});

app.post("/api/login", async (c) => {
  const body = await readJson(c.req.raw);
  if (!body || typeof body.pin !== "string") {
    return c.json({ error: "PIN incorrecto" }, 401);
  }
  if (body.pin !== c.env.PIN) {
    return c.json({ error: "PIN incorrecto" }, 401);
  }

  const token = await createSessionToken(c.env.PIN);
  c.header(
    "Set-Cookie",
    `session=${token}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=${SESSION_SECONDS}`,
  );
  return c.json({ ok: true });
});

app.get("/api/day", async (c) => {
  const date = c.req.query("date");
  if (!isValidDate(date)) return c.json({ error: "Fecha inválida" }, 400);

  const [episodesResult, dosesResult] = await c.env.DB.batch([
    c.env.DB.prepare(
      "SELECT * FROM episodes WHERE date = ? ORDER BY COALESCE(start_time, ''), id",
    ).bind(date),
    c.env.DB.prepare("SELECT * FROM doses WHERE date = ? ORDER BY time, id").bind(date),
  ]);

  const episodes = (episodesResult.results as unknown as EpisodeRow[]).map(serializeEpisode);
  const doses = dosesResult.results as unknown as Dose[];
  return c.json({ episodes, doses });
});

app.post("/api/episodes", async (c) => {
  const body = await readJson(c.req.raw);
  if (!body) return c.json({ error: "Datos inválidos" }, 400);
  const validation = validateEpisodeFields(body, false);
  if (validation.error) return c.json({ error: validation.error }, 400);
  const values = validation.values!;

  const result = await c.env.DB.prepare(
    `INSERT INTO episodes
      (date, start_time, end_time, intensity, symptoms, triggers, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
  )
    .bind(
      values.date,
      values.start_time ?? null,
      values.end_time ?? null,
      values.intensity,
      values.symptoms ?? "[]",
      values.triggers ?? "[]",
      values.notes ?? "",
    )
    .run();

  const row = await c.env.DB.prepare("SELECT * FROM episodes WHERE id = ?")
    .bind(result.meta.last_row_id)
    .first<EpisodeRow>();
  return c.json(serializeEpisode(row!), 201);
});

app.put("/api/episodes/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (id === null) return c.json({ error: "Identificador inválido" }, 400);
  const body = await readJson(c.req.raw);
  if (!body) return c.json({ error: "Datos inválidos" }, 400);
  const validation = validateEpisodeFields(body, true);
  if (validation.error) return c.json({ error: validation.error }, 400);
  const values = validation.values!;

  const entries = Object.entries(values);
  if (entries.length > 0) {
    const assignments = entries.map(([field]) => `${field} = ?`).join(", ");
    const boundValues = entries.map(([, value]) => value);
    await c.env.DB.prepare(`UPDATE episodes SET ${assignments} WHERE id = ?`)
      .bind(...boundValues, id)
      .run();
  }

  const row = await c.env.DB.prepare("SELECT * FROM episodes WHERE id = ?")
    .bind(id)
    .first<EpisodeRow>();
  if (!row) return c.json({ error: "Episodio no encontrado" }, 404);
  return c.json(serializeEpisode(row));
});

app.delete("/api/episodes/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (id === null) return c.json({ error: "Identificador inválido" }, 400);
  const result = await c.env.DB.prepare("DELETE FROM episodes WHERE id = ?").bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: "Episodio no encontrado" }, 404);
  return c.json({ ok: true });
});

app.post("/api/doses", async (c) => {
  const body = await readJson(c.req.raw);
  if (!body) return c.json({ error: "Datos inválidos" }, 400);
  const validation = validateDoseFields(body, false);
  if (validation.error) return c.json({ error: validation.error }, 400);
  const values = validation.values!;

  const result = await c.env.DB.prepare(
    "INSERT INTO doses (date, time, med, notes) VALUES (?, ?, ?, ?)",
  )
    .bind(values.date, values.time, values.med, values.notes ?? "")
    .run();

  const row = await c.env.DB.prepare("SELECT * FROM doses WHERE id = ?")
    .bind(result.meta.last_row_id)
    .first<Dose>();
  return c.json(row!, 201);
});

app.put("/api/doses/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (id === null) return c.json({ error: "Identificador inválido" }, 400);
  const body = await readJson(c.req.raw);
  if (!body) return c.json({ error: "Datos inválidos" }, 400);
  if ("med" in body) return c.json({ error: "No se puede cambiar el medicamento" }, 400);
  const validation = validateDoseFields(body, true);
  if (validation.error) return c.json({ error: validation.error }, 400);
  const values = validation.values!;

  const entries = Object.entries(values);
  if (entries.length > 0) {
    const assignments = entries.map(([field]) => `${field} = ?`).join(", ");
    const boundValues = entries.map(([, value]) => value);
    await c.env.DB.prepare(`UPDATE doses SET ${assignments} WHERE id = ?`)
      .bind(...boundValues, id)
      .run();
  }

  const row = await c.env.DB.prepare("SELECT * FROM doses WHERE id = ?").bind(id).first<Dose>();
  if (!row) return c.json({ error: "Toma no encontrada" }, 404);
  return c.json(row);
});

app.delete("/api/doses/:id", async (c) => {
  const id = parseId(c.req.param("id"));
  if (id === null) return c.json({ error: "Identificador inválido" }, 400);
  const result = await c.env.DB.prepare("DELETE FROM doses WHERE id = ?").bind(id).run();
  if (result.meta.changes === 0) return c.json({ error: "Toma no encontrada" }, 404);
  return c.json({ ok: true });
});

app.get("/api/month", async (c) => {
  const month = c.req.query("m");
  if (!isValidMonth(month)) return c.json({ error: "Mes inválido" }, 400);

  const yearNumber = Number(month.slice(0, 4));
  const monthNumber = Number(month.slice(5, 7));
  const daysInMonth = new Date(Date.UTC(yearNumber, monthNumber, 0)).getUTCDate();
  const nextYear = monthNumber === 12 ? yearNumber + 1 : yearNumber;
  const nextMonthNumber = monthNumber === 12 ? 1 : monthNumber + 1;
  const nextMonth = `${String(nextYear).padStart(4, "0")}-${String(nextMonthNumber).padStart(2, "0")}`;

  const [episodesResult, dosesResult] = await c.env.DB.batch([
    c.env.DB.prepare(
      `SELECT date, MAX(intensity) AS max_intensity, COUNT(*) AS episode_count
       FROM episodes WHERE date >= ? AND date < ? GROUP BY date ORDER BY date`,
    ).bind(month, nextMonth),
    c.env.DB.prepare(
      `SELECT date,
        SUM(CASE WHEN med = 'migtan' THEN 1 ELSE 0 END) AS migtan_count,
        MAX(CASE WHEN med = 'flunarizina' THEN 1 ELSE 0 END) AS flunarizina
       FROM doses WHERE date >= ? AND date < ? GROUP BY date ORDER BY date`,
    ).bind(month, nextMonth),
  ]);

  type DayData = {
    max_intensity: number;
    episode_count: number;
    migtan_count: number;
    flunarizina: boolean;
  };
  const days: Record<string, DayData> = {};

  for (const row of episodesResult.results as unknown as Array<{
    date: string;
    max_intensity: number;
    episode_count: number;
  }>) {
    days[row.date] = {
      max_intensity: row.max_intensity,
      episode_count: row.episode_count,
      migtan_count: 0,
      flunarizina: false,
    };
  }

  let totalMigtan = 0;
  let flunarizinaNights = 0;
  for (const row of dosesResult.results as unknown as Array<{
    date: string;
    migtan_count: number;
    flunarizina: number;
  }>) {
    const day = days[row.date] ?? {
      max_intensity: 0,
      episode_count: 0,
      migtan_count: 0,
      flunarizina: false,
    };
    day.migtan_count = row.migtan_count;
    day.flunarizina = Boolean(row.flunarizina);
    days[row.date] = day;
    totalMigtan += row.migtan_count;
    if (row.flunarizina) flunarizinaNights += 1;
  }

  return c.json({
    days,
    summary: {
      days_with_pain: (episodesResult.results as unknown[]).length,
      total_migtan: totalMigtan,
      flunarizina_nights: flunarizinaNights,
      days_in_month: daysInMonth,
      migtan_overuse_warning: totalMigtan >= 10,
    },
  });
});

function csvCell(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

app.get("/api/export.csv", async (c) => {
  const [episodesResult, dosesResult] = await c.env.DB.batch([
    c.env.DB.prepare("SELECT * FROM episodes"),
    c.env.DB.prepare("SELECT * FROM doses"),
  ]);

  const records: Array<{ date: string; time: string; id: number; cells: unknown[] }> = [];
  for (const row of episodesResult.results as unknown as EpisodeRow[]) {
    records.push({
      date: row.date,
      time: row.start_time ?? "",
      id: row.id,
      cells: [
        "episodio",
        row.date,
        row.start_time,
        row.end_time,
        row.intensity,
        "",
        parseStoredArray(row.symptoms).join("; "),
        parseStoredArray(row.triggers).join("; "),
        row.notes,
      ],
    });
  }
  for (const row of dosesResult.results as unknown as Dose[]) {
    records.push({
      date: row.date,
      time: row.time,
      id: row.id,
      cells: ["toma", row.date, row.time, "", "", row.med, "", "", row.notes],
    });
  }
  records.sort(
    (a, b) =>
      a.date.localeCompare(b.date) ||
      a.time.localeCompare(b.time) ||
      a.id - b.id,
  );

  const header = [
    "tipo",
    "fecha",
    "hora_inicio",
    "hora_fin",
    "intensidad",
    "medicamento",
    "sintomas",
    "desencadenantes",
    "notas",
  ];
  const csv = `\uFEFF${[header, ...records.map((record) => record.cells)]
    .map((row) => row.map(csvCell).join(","))
    .join("\r\n")}\r\n`;

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": 'attachment; filename="dolores_de_cabeza.csv"',
    },
  });
});

app.notFound((c) => c.json({ error: "Ruta no encontrada" }, 404));

app.onError((error, c) => {
  console.error(error);
  return c.json({ error: "Error interno del servidor" }, 500);
});

export default app;
