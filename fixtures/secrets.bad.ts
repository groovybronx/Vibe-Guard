// Cas 1 : Clé API codée en dur (format factice de test)
export const openaiKey = "sk-proj-TestFakeKey1234567890abcdefghijklmnop";

// Cas 2 : Clé Stripe live factice codée en dur
export const stripeKey = "sk_live_51TestFakeStripeKey000000000000000000";

// Cas 3 : Secret exposé dans une variable publique frontend (Next.js / Vite)
export const leakedClientSecret = process.env.NEXT_PUBLIC_STRIPE_SECRET_KEY;
export const leakedViteSecret = import.meta.env.VITE_OPENAI_API_KEY;
