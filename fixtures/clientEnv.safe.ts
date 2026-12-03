// Server-side secret reads (safe)
export const openaiKey = process.env.OPENAI_API_KEY;
export const stripeKey = process.env.STRIPE_SECRET_KEY;

// Legitimate non-sensitive public client env var
export const publicAppUrl = process.env.NEXT_PUBLIC_APP_URL;
export const viteAppName = import.meta.env.VITE_APP_NAME;
