import { Hono } from "hono";
import { z } from "zod";

const app = new Hono<{ Bindings: Env }>();

// Schema for URL shortening request
const shortenSchema = z.object({
  url: z.string().url("Please enter a valid URL"),
});

// Generate a random short code
function generateShortCode(): string {
  const chars = "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789";
  let code = "";
  for (let i = 0; i < 6; i++) {
    code += chars.charAt(Math.floor(Math.random() * chars.length));
  }
  return code;
}

// API endpoint to shorten URLs
app.post("/api/shorten", async (c) => {
  try {
    const body = await c.req.json();
    const { url } = shortenSchema.parse(body);

    // Generate a unique short code
    let shortCode = generateShortCode();
    let attempts = 0;
    const maxAttempts = 10;

    while (attempts < maxAttempts) {
      const existing = await c.env.DB.prepare(
        "SELECT id FROM urls WHERE short_code = ?"
      )
        .bind(shortCode)
        .first();

      if (!existing) break;
      shortCode = generateShortCode();
      attempts++;
    }

    if (attempts >= maxAttempts) {
      return c.json({ error: "Unable to generate unique code" }, 500);
    }

    // Insert the URL mapping
    await c.env.DB.prepare(
      "INSERT INTO urls (original_url, short_code) VALUES (?, ?)"
    )
      .bind(url, shortCode)
      .run();

    return c.json({
      success: true,
      shortCode,
      shortUrl: `${new URL(c.req.url).origin}/${shortCode}`,
    });
  } catch (error) {
    if (error instanceof z.ZodError) {
      return c.json({ error: error.errors[0].message }, 400);
    }
    return c.json({ error: "Failed to shorten URL" }, 500);
  }
});

// API endpoint to get URL stats
app.get("/api/stats/:code", async (c) => {
  const code = c.req.param("code");

  const url = await c.env.DB.prepare(
    "SELECT original_url, clicks, created_at FROM urls WHERE short_code = ?"
  )
    .bind(code)
    .first();

  if (!url) {
    return c.json({ error: "URL not found" }, 404);
  }

  return c.json(url);
});

// Redirect endpoint - handle short codes
app.get("/:code", async (c) => {
  const code = c.req.param("code");

  // Skip if it's a known frontend path or asset
  if (code.includes(".") || code === "src" || code === "assets") {
    return c.notFound();
  }

  const result = await c.env.DB.prepare(
    "SELECT original_url FROM urls WHERE short_code = ?"
  )
    .bind(code)
    .first<{ original_url: string }>();

  if (!result) {
    return c.notFound();
  }

  // Increment click counter
  await c.env.DB.prepare(
    "UPDATE urls SET clicks = clicks + 1, updated_at = CURRENT_TIMESTAMP WHERE short_code = ?"
  )
    .bind(code)
    .run();

  return c.redirect(result.original_url, 302);
});

export default app;
